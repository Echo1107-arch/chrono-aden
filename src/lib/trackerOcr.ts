import type {
  NormalizedRect,
  TrackerCaptureZones,
  TrackerScanField,
} from '../types';

type TesseractWorker = import('tesseract.js').Worker;

let cachedWorker: TesseractWorker | null = null;
let workerInitPromise: Promise<TesseractWorker> | null = null;
let workerEpoch = 0;
let workerCallCount = 0;
let lastWhitelist: string | null = null;
let lastPsm: string | null = null;
let ocrQueue: Promise<unknown> = Promise.resolve();
let localOcrAvailableCache: boolean | null = null;

const WORKER_MAX_CALLS_BEFORE_RECYCLE = 36;

const TEXT_ONLY_OUTPUT = {
  text: true,
  blocks: false,
  layoutBlocks: false,
  hocr: false,
  tsv: false,
  box: false,
  unlv: false,
  osd: false,
  pdf: false,
  imageColor: false,
  imageGrey: false,
  imageBinary: false,
  debug: false,
} as const;

function supportsWasmSimd(): boolean {
  try {
    const simdTest = new Uint8Array([
      0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10,
      1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
    ]);
    return WebAssembly.validate(simdTest);
  } catch {
    return false;
  }
}

async function hasLocalOcrAssets(): Promise<boolean> {
  if (localOcrAvailableCache !== null) return localOcrAvailableCache;
  try {
    const res = await fetch('/ocr/worker.min.js', { method: 'HEAD' });
    localOcrAvailableCache = res.ok;
  } catch {
    localOcrAvailableCache = false;
  }
  return localOcrAvailableCache;
}

async function createTrackerWorker(): Promise<TesseractWorker> {
  const { createWorker } = await import('tesseract.js');
  const useLocal = await hasLocalOcrAssets();

  let worker: TesseractWorker;
  if (useLocal) {
    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : '';
    const ocrBase = `${origin}/ocr`;
    const coreFile = supportsWasmSimd()
      ? 'tesseract-core-simd-lstm.wasm.js'
      : 'tesseract-core-lstm.wasm.js';
    worker = await createWorker('eng', 1, {
      workerPath: `${ocrBase}/worker.min.js`,
      corePath: `${ocrBase}/${coreFile}`,
      langPath: ocrBase,
      gzip: true,
      workerBlobURL: false,
      cacheMethod: 'none',
    });
  } else {
    worker = await createWorker('eng', 1);
  }

  await worker.setParameters({
    tessedit_pageseg_mode: '7' as never, // single line of text/digits
    preserve_interword_spaces: '0',
  });
  return worker;
}

async function getTrackerWorker(expectedEpoch: number): Promise<TesseractWorker> {
  if (expectedEpoch !== workerEpoch) {
    throw new Error('Tracker OCR terminated');
  }
  if (cachedWorker) return cachedWorker;
  if (workerInitPromise) return workerInitPromise;

  const initEpoch = expectedEpoch;
  const promise = createTrackerWorker();
  workerInitPromise = promise;

  try {
    const worker = await promise;
    if (initEpoch !== workerEpoch) {
      await worker.terminate().catch(() => undefined);
      throw new Error('Tracker OCR terminated');
    }
    cachedWorker = worker;
    workerCallCount = 0;
    lastWhitelist = null;
    lastPsm = null;
    return worker;
  } catch (err) {
    if (workerInitPromise === promise) {
      workerInitPromise = null;
      cachedWorker = null;
      lastWhitelist = null;
      lastPsm = null;
    }
    throw err;
  }
}

export async function terminateTrackerOcrWorker(): Promise<void> {
  workerEpoch += 1;
  const pending = workerInitPromise;
  const worker = cachedWorker;
  cachedWorker = null;
  workerInitPromise = null;
  workerCallCount = 0;
  lastWhitelist = null;
  lastPsm = null;
  ocrQueue = Promise.resolve();
  try {
    if (worker) {
      await worker.terminate();
    } else if (pending) {
      const resolved = await pending.catch(() => null);
      if (resolved) await resolved.terminate();
    }
  } catch {
    // ignore teardown errors
  }
}

function enqueue<T>(task: (epoch: number) => Promise<T>): Promise<T> {
  const epoch = workerEpoch;
  const run = async () => {
    if (epoch !== workerEpoch) {
      throw new Error('Tracker OCR terminated');
    }
    return task(epoch);
  };
  const next = ocrQueue.then(run, run);
  ocrQueue = next.catch(() => undefined);
  return next;
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'sync';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Не удалось декодировать кадр экрана.'));
    img.src = dataUrl;
  });
}

function estimateMedianLuminance(data: Uint8ClampedArray): number {
  const hist = new Uint32Array(256);
  const step = Math.max(4, Math.floor(data.length / 8000) * 4);
  let total = 0;
  for (let i = 0; i < data.length; i += step) {
    const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    hist[lum <= 0 ? 0 : lum >= 255 ? 255 : lum] += 1;
    total += 1;
  }
  if (total === 0) return 60;
  const half = total >> 1;
  let acc = 0;
  for (let v = 0; v < 256; v += 1) {
    acc += hist[v];
    if (acc >= half) return v;
  }
  return 60;
}

function preprocessNumericZone(
  source: CanvasImageSource,
  naturalW: number,
  naturalH: number,
  rect: NormalizedRect,
): string {
  const srcX = Math.max(0, Math.round(rect.x * naturalW));
  const srcY = Math.max(0, Math.round(rect.y * naturalH));
  const srcW = Math.max(6, Math.min(naturalW - srcX, Math.round(rect.w * naturalW)));
  const srcH = Math.max(6, Math.min(naturalH - srcY, Math.round(rect.h * naturalH)));

  // Upscale small HUD numbers aggressively so 8-12px bitmap fonts become crisp ~36-48px glyphs
  const targetH = Math.max(48, Math.min(96, srcH * 4));
  const scale = Math.max(1.5, Math.min(5, targetH / srcH));
  const dstW = Math.max(24, Math.min(1200, Math.round(srcW * scale)));
  const dstH = Math.max(24, Math.min(320, Math.round(srcH * scale)));
  const pad = 12;

  const canvas = document.createElement('canvas');
  canvas.width = dstW + pad * 2;
  canvas.height = dstH + pad * 2;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return '';

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, srcX, srcY, srcW, srcH, pad, pad, dstW, dstH);

    const imageData = ctx.getImageData(pad, pad, dstW, dstH);
    const data = imageData.data;
    const medianBg = estimateMedianLuminance(data);
    const shouldInvert = medianBg < 135;

    // Light/gold/cyan digits on dark L2 HUD -> crisp black text on white
    const pivot = shouldInvert ? Math.max(90, Math.min(195, 255 - medianBg - 48)) : 145;
    const contrast = 2.6;

    for (let i = 0; i < data.length; i += 4) {
      let lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      if (shouldInvert) lum = 255 - lum;
      lum = (lum - pivot) * contrast + pivot;
      const clamped = lum <= 0 ? 0 : lum >= 255 ? 255 : Math.round(lum);
      data[i] = clamped;
      data[i + 1] = clamped;
      data[i + 2] = clamped;
      data[i + 3] = 255;
    }

    ctx.putImageData(imageData, pad, pad);
    return canvas.toDataURL('image/png');
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Preprocessor tuned for Lineage 2 right-aligned HUD numeric bars (Adena, Einhasad Coins, EXP %).
 * Strips horizontal UI bevel/border rows (e.g. top grey line at y=7 and bottom green EXP bar),
 * strips vertical edge borders, crops tightly around the rightmost neutral-bright glyph cluster
 * (removing wide empty gaps and stray coin icon pixels), erases the 1px black drop shadow,
 * and upscales with an adaptive smooth linear ramp for crisp Tesseract LSTM segmentation.
 */
function preprocessHudCurrencyZone(
  source: CanvasImageSource,
  naturalW: number,
  naturalH: number,
  rect: NormalizedRect,
): string {
  const srcX = Math.max(0, Math.round(rect.x * naturalW));
  const srcY = Math.max(0, Math.round(rect.y * naturalH));
  const srcW = Math.max(6, Math.min(naturalW - srcX, Math.round(rect.w * naturalW)));
  const srcH = Math.max(6, Math.min(naturalH - srcY, Math.round(rect.h * naturalH)));

  const rawCanvas = document.createElement('canvas');
  rawCanvas.width = srcW;
  rawCanvas.height = srcH;
  try {
    const rawCtx = rawCanvas.getContext('2d', { willReadFrequently: true });
    if (!rawCtx) return '';
    rawCtx.drawImage(source, srcX, srcY, srcW, srcH, 0, 0, srcW, srcH);
    const { data } = rawCtx.getImageData(0, 0, srcW, srcH);

    const medianBg = estimateMedianLuminance(data);
    const pxLum = (x: number, y: number): number => {
      const i = (y * srcW + x) * 4;
      return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    };
    const pxChroma = (x: number, y: number): number => {
      const i = (y * srcW + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const mx = r >= g ? (r >= b ? r : b) : (g >= b ? g : b);
      const mn = r <= g ? (r <= b ? r : b) : (g <= b ? g : b);
      return mx - mn;
    };

    // 1. Mark horizontal UI border rows in top/bottom 32% and any bright green EXP bar rows
    const rowExcluded = new Uint8Array(srcH);
    const edgeBandY = Math.max(2, Math.floor(srcH * 0.34));
    for (let y = 0; y < srcH; y += 1) {
      let brightNeutral = 0;
      let greenBar = 0;
      let lumSum = 0;
      for (let x = 0; x < srcW; x += 1) {
        const i = (y * srcW + x) * 4;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const mx = r >= g ? (r >= b ? r : b) : (g >= b ? g : b);
        const mn = r <= g ? (r <= b ? r : b) : (g <= b ? g : b);
        lumSum += lum;
        if (lum >= medianBg + 20 && mx - mn <= 36) brightNeutral += 1;
        if (g >= 120 && g - r >= 35 && g - b >= 35) greenBar += 1;
      }
      if (greenBar / srcW >= 0.4) {
        rowExcluded[y] = 1;
        continue;
      }
      if (y < edgeBandY || y >= srcH - edgeBandY) {
        const meanLum = lumSum / srcW;
        if (brightNeutral / srcW >= 0.55 && meanLum >= medianBg + 16) {
          rowExcluded[y] = 1;
        }
      }
    }

    // 2. Find contiguous vertical band of non-excluded rows containing the middle of the bar
    let y0 = 0;
    while (y0 < srcH && rowExcluded[y0]) y0 += 1;
    let y1 = srcH - 1;
    while (y1 > y0 && rowExcluded[y1]) y1 -= 1;

    // Also skip past any isolated thin border row separated inside top/bottom margin
    const midY = (srcH >> 1);
    for (let y = midY; y >= y0; y -= 1) {
      if (rowExcluded[y]) {
        y0 = y + 1;
        break;
      }
    }
    for (let y = midY; y <= y1; y += 1) {
      if (rowExcluded[y]) {
        y1 = y - 1;
        break;
      }
    }
    if (y1 - y0 < 5) {
      y0 = 0;
      y1 = srcH - 1;
    }

    // 3. Exclude thin vertical border columns near left/right edges
    const activeH = Math.max(1, y1 - y0 + 1);
    const edgeBandX = Math.max(2, Math.floor(srcW * 0.12));
    let x0 = 0;
    let x1 = srcW - 1;
    for (let x = 0; x < edgeBandX && x < x1 - 8; x += 1) {
      let bn = 0;
      for (let y = y0; y <= y1; y += 1) {
        if (pxLum(x, y) >= medianBg + 20 && pxChroma(x, y) <= 36) bn += 1;
      }
      if (bn / activeH >= 0.58) x0 = x + 1;
    }
    for (let x = srcW - 1; x >= srcW - edgeBandX && x > x0 + 8; x -= 1) {
      let bn = 0;
      for (let y = y0; y <= y1; y += 1) {
        if (pxLum(x, y) >= medianBg + 20 && pxChroma(x, y) <= 36) bn += 1;
      }
      if (bn / activeH >= 0.58) x1 = x - 1;
    }

    // 4. Find horizontal clusters of neutral bright glyph pixels and keep the rightmost cluster
    const fgLumThreshold = medianBg + 48;
    const colHits = new Int32Array(srcW);
    for (let x = x0; x <= x1; x += 1) {
      let hits = 0;
      for (let y = y0; y <= y1; y += 1) {
        if (pxLum(x, y) >= fgLumThreshold && pxChroma(x, y) <= 44) hits += 1;
      }
      colHits[x] = hits;
    }

    const maxGap = Math.max(12, Math.round(activeH * 0.95));
    let clusterEnd = -1;
    let clusterStart = -1;
    let curEnd = -1;
    let curStart = -1;
    let curHits = 0;
    let gap = 0;

    for (let x = x1; x >= x0; x -= 1) {
      if (colHits[x] > 0) {
        if (curEnd < 0) curEnd = x;
        curStart = x;
        curHits += colHits[x];
        gap = 0;
      } else if (curEnd >= 0) {
        gap += 1;
        if (gap > maxGap) {
          if (curHits >= 4) {
            clusterStart = curStart;
            clusterEnd = curEnd;
            break;
          }
          curEnd = -1;
          curStart = -1;
          curHits = 0;
          gap = 0;
        }
      }
    }
    if (clusterEnd < 0 && curEnd >= 0 && curHits >= 4) {
      clusterStart = curStart;
      clusterEnd = curEnd;
    }

    let cropX0 = x0;
    let cropX1 = x1;
    let cropY0 = y0;
    let cropY1 = y1;
    let glyphPeak = medianBg + 120;

    if (clusterStart >= 0 && clusterEnd >= clusterStart) {
      let gMinY = y1;
      let gMaxY = y0;
      let maxSeen = medianBg;
      for (let y = y0; y <= y1; y += 1) {
        for (let x = clusterStart; x <= clusterEnd; x += 1) {
          const lum = pxLum(x, y);
          const chroma = pxChroma(x, y);
          if (lum >= medianBg + 38 && chroma <= 48) {
            if (y < gMinY) gMinY = y;
            if (y > gMaxY) gMaxY = y;
            if (lum > maxSeen) maxSeen = lum;
          }
        }
      }
      if (gMaxY >= gMinY + 3) {
        const margin = 2;
        cropX0 = Math.max(x0, clusterStart - margin);
        cropX1 = Math.min(x1, clusterEnd + margin);
        cropY0 = Math.max(y0, gMinY - margin);
        cropY1 = Math.min(y1, gMaxY + margin);
        glyphPeak = maxSeen;
      }
    }

    const cropW = Math.max(4, cropX1 - cropX0 + 1);
    const cropH = Math.max(4, cropY1 - cropY0 + 1);

    // 5. Upscale tight crop sharply with generous white margin so Tesseract reads strokes effortlessly
    const targetH = 68;
    const scale = Math.max(2.5, Math.min(6, targetH / cropH));
    const dstW = Math.max(28, Math.min(1200, Math.round(cropW * scale)));
    const dstH = Math.max(36, Math.min(160, Math.round(cropH * scale)));
    const pad = 16;

    const outCanvas = document.createElement('canvas');
    outCanvas.width = dstW + pad * 2;
    outCanvas.height = dstH + pad * 2;
    try {
      const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
      if (!outCtx) return '';
      outCtx.fillStyle = '#FFFFFF';
      outCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);
      outCtx.imageSmoothingEnabled = true;
      outCtx.imageSmoothingQuality = 'high';
      outCtx.drawImage(rawCanvas, cropX0, cropY0, cropW, cropH, pad, pad, dstW, dstH);

      const imageData = outCtx.getImageData(pad, pad, dstW, dstH);
      const outData = imageData.data;

      // Adaptive ramp: pixels <= lowT (bg + black drop shadow) -> pure white (255),
      // pixels >= highT (bright glyph cores) -> pure black (0).
      const highT = Math.min(medianBg + 128, Math.max(medianBg + 72, glyphPeak - 22));
      const lowT = Math.min(highT - 30, medianBg + 30);
      const span = Math.max(1, highT - lowT);

      for (let i = 0; i < outData.length; i += 4) {
        const lum = 0.299 * outData[i] + 0.587 * outData[i + 1] + 0.114 * outData[i + 2];
        const t = (lum - lowT) / span;
        const val = t <= 0 ? 255 : t >= 1 ? 0 : Math.round((1 - t) * 255);
        outData[i] = val;
        outData[i + 1] = val;
        outData[i + 2] = val;
        outData[i + 3] = 255;
      }

      outCtx.putImageData(imageData, pad, pad);
      return outCanvas.toDataURL('image/png');
    } finally {
      outCanvas.width = 0;
      outCanvas.height = 0;
    }
  } finally {
    rawCanvas.width = 0;
    rawCanvas.height = 0;
  }
}

async function recognizePngWithWhitelist(
  png: string,
  whitelist: string,
  epoch: number,
  psm = '7',
): Promise<string> {
  if (!png || epoch !== workerEpoch) return '';

  if (cachedWorker && workerCallCount >= WORKER_MAX_CALLS_BEFORE_RECYCLE) {
    const old = cachedWorker;
    cachedWorker = null;
    workerInitPromise = null;
    workerCallCount = 0;
    lastWhitelist = null;
    lastPsm = null;
    await old.terminate().catch(() => undefined);
  }

  const worker = await getTrackerWorker(epoch);
  if (epoch !== workerEpoch) return '';

  if (lastWhitelist !== whitelist || lastPsm !== psm) {
    await worker.setParameters({
      tessedit_char_whitelist: whitelist,
      tessedit_pageseg_mode: psm as never,
    });
    lastWhitelist = whitelist;
    lastPsm = psm;
  }

  workerCallCount += 1;
  const res = await worker.recognize(png, {}, TEXT_ONLY_OUTPUT);
  if (epoch !== workerEpoch) return '';
  return (res?.data?.text ?? '').trim();
}

function normalizeOcrDigits(raw: string): string {
  return raw
    .replace(/[OoОо]/g, '0')
    .replace(/[Il|]/g, '1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseOcrLevel(text: string): number | null {
  const s = normalizeOcrDigits(text);
  const match = s.match(/\d{1,3}/);
  if (!match) return null;
  const n = Number.parseInt(match[0], 10);
  if (!Number.isFinite(n) || n < 1 || n > 140) return null;
  return n;
}

export function parseOcrExpPercent(text: string): number | null {
  const s = normalizeOcrDigits(text).replace(/,/g, '.').replace(/%/g, '');
  const match = s.match(/\d{1,3}(?:\.\d{1,4})?/);
  if (!match) return null;
  const n = Number.parseFloat(match[0]);
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  return Number(n.toFixed(2));
}

export function parseOcrStrictInteger(text: string): number | null {
  const s = normalizeOcrDigits(text);
  const match = s.match(/\d[\d,.\s']*\d|\d+/);
  if (!match) return null;
  const digits = match[0].replace(/[^\d]/g, '');
  if (!digits) return null;
  const n = Number.parseInt(digits, 10);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

export function parseOcrIntegerCount(text: string): number | null {
  const s = normalizeOcrDigits(text).toLowerCase();
  const sufMatch = s.match(/(\d+(?:[.,]\d+)?)\s*([kmb])/);
  if (sufMatch) {
    const base = Number.parseFloat(sufMatch[1].replace(',', '.'));
    if (Number.isFinite(base) && base >= 0) {
      const mul = sufMatch[2] === 'b' ? 1_000_000_000 : sufMatch[2] === 'm' ? 1_000_000 : 1_000;
      return Math.round(base * mul);
    }
  }
  return parseOcrStrictInteger(text);
}

export interface ConsumableSlotScanResult {
  count: number | null;
  capped99Plus: boolean;
  cooldownState: 'ready' | 'cooldown' | 'unknown';
  cooldownSeconds: number | null;
  meanLuminance: number;
  darkRatio: number;
}

export interface TrackerScanResult {
  fields: Partial<Record<TrackerScanField, number>>;
  consumables: Record<string, number>;
  consumableDetails: Record<string, ConsumableSlotScanResult>;
  readCount: number;
  rawSamples: Record<string, string>;
}

export interface TrackerScanOptions {
  /** Previously observed ready-state mean luminance per consumable ID */
  slotBaselineLuminance?: Record<string, number>;
  /** Consumable IDs for which cooldown darkening sweep should be detected and guard count overwrites */
  cooldownTrackedIds?: Set<string>;
}

const WHITELIST_INT = '0123456789,. ';
const WHITELIST_COUNT = '0123456789,. kKmMbB';
const WHITELIST_CONSUMABLE_COUNT = '0123456789,.+ kKmMbB';
const WHITELIST_SHOT_STACK = '0123456789+t†';
const WHITELIST_CD_SECONDS = '0123456789';
const WHITELIST_PCT = '0123456789.,%';

export function parseOcrConsumableStack(text: string): {
  count: number | null;
  capped99Plus: boolean;
} {
  const s = normalizeOcrDigits(text);
  // L2 quickbar caps 100+ stacks as "99+" (Tesseract sometimes reads "+" right next to 99 or as "t")
  if (/\b9\s*9\s*[+t†]/.test(s) || /99\+$/.test(s.replace(/\s+/g, ''))) {
    return { count: null, capped99Plus: true };
  }
  const count = parseOcrIntegerCount(text);
  return { count, capped99Plus: false };
}

function analyzeSlotCooldown(
  source: CanvasImageSource,
  naturalW: number,
  naturalH: number,
  rect: NormalizedRect,
  baselineLuminance?: number,
): {
  cooldownState: 'ready' | 'cooldown' | 'unknown';
  meanLuminance: number;
  darkRatio: number;
  digitsDimmed: boolean;
} {
  const srcX = Math.max(0, Math.round(rect.x * naturalW));
  const srcY = Math.max(0, Math.round(rect.y * naturalH));
  const srcW = Math.max(6, Math.min(naturalW - srcX, Math.round(rect.w * naturalW)));
  const srcH = Math.max(6, Math.min(naturalH - srcY, Math.round(rect.h * naturalH)));

  const sampleW = Math.max(12, Math.min(48, srcW));
  const sampleH = Math.max(12, Math.min(48, srcH));
  const canvas = document.createElement('canvas');
  canvas.width = sampleW;
  canvas.height = sampleH;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      return { cooldownState: 'unknown', meanLuminance: 0, darkRatio: 0, digitsDimmed: false };
    }
    ctx.drawImage(source, srcX, srcY, srcW, srcH, 0, 0, sampleW, sampleH);
    const { data } = ctx.getImageData(0, 0, sampleW, sampleH);

    const total = sampleW * sampleH;
    const hist = new Uint32Array(256);
    let sum = 0;
    let darkCount = 0;

    // Track left/right halves and bottom-left quadrant (where L2 draws stack digits)
    const halfX = sampleW >> 1;
    const halfY = sampleH >> 1;
    let qSums = [0, 0, 0, 0];
    let qCounts = [0, 0, 0, 0];

    // Also measure peak bright pixel luminance in the bottom-left digits zone
    let bottomLeftMax = 0;
    let bottomLeftDark = 0;
    let bottomLeftCount = 0;

    for (let y = 0; y < sampleH; y += 1) {
      for (let x = 0; x < sampleW; x += 1) {
        const idx = (y * sampleW + x) * 4;
        const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
        const bin = lum <= 0 ? 0 : lum >= 255 ? 255 : Math.round(lum);
        hist[bin] += 1;
        sum += lum;
        if (lum < 56) darkCount += 1;

        const q = (y >= halfY ? 2 : 0) + (x >= halfX ? 1 : 0);
        qSums[q] += lum;
        qCounts[q] += 1;

        if (y >= Math.floor(sampleH * 0.55) && x <= Math.ceil(sampleW * 0.65)) {
          bottomLeftCount += 1;
          if (lum > bottomLeftMax) bottomLeftMax = lum;
          if (lum < 56) bottomLeftDark += 1;
        }
      }
    }

    const meanLuminance = total > 0 ? sum / total : 0;
    const darkRatio = total > 0 ? darkCount / total : 0;

    const p90Target = Math.floor(total * 0.9);
    let acc = 0;
    let p90 = 0;
    for (let v = 0; v < 256; v += 1) {
      acc += hist[v];
      if (acc >= p90Target) {
        p90 = v;
        break;
      }
    }

    const qMeans = qSums.map((s, i) => (qCounts[i] > 0 ? s / qCounts[i] : meanLuminance));
    const maxQ = Math.max(...qMeans);
    const minQ = Math.min(...qMeans);

    // Detection 1: significant brightness drop relative to learned ready baseline
    const baselineDrop =
      typeof baselineLuminance === 'number' &&
      baselineLuminance >= 55 &&
      meanLuminance < baselineLuminance * 0.72;

    // Detection 2: sharp radial sweep split across quadrants (works on the very first frame)
    const radialSweepSplit =
      maxQ >= 95 && minQ <= 54 && maxQ / Math.max(12, minQ) >= 2.05 && darkRatio >= 0.18;

    // Detection 3: nearly full dark cooldown overlay covering the whole slot
    const heavilyShaded = meanLuminance < 46 && p90 < 98 && darkRatio >= 0.55;

    const bottomLeftDarkRatio = bottomLeftCount > 0 ? bottomLeftDark / bottomLeftCount : 0;
    const digitsDimmed =
      (baselineDrop || radialSweepSplit || heavilyShaded) &&
      (bottomLeftDarkRatio >= 0.32 || bottomLeftMax < 150);

    let cooldownState: 'ready' | 'cooldown' | 'unknown' = 'ready';
    if (baselineDrop || radialSweepSplit || heavilyShaded) {
      cooldownState = 'cooldown';
    } else if (
      typeof baselineLuminance === 'number' &&
      baselineLuminance >= 55 &&
      meanLuminance < baselineLuminance * 0.86
    ) {
      cooldownState = 'cooldown';
    } else if (meanLuminance < 30 && !baselineLuminance) {
      cooldownState = 'unknown';
    }

    return {
      cooldownState,
      meanLuminance: Math.round(meanLuminance),
      darkRatio: Number(darkRatio.toFixed(2)),
      digitsDimmed,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function analyzeShotSlotPresence(
  source: CanvasImageSource,
  naturalW: number,
  naturalH: number,
  rect: NormalizedRect,
): { present: boolean; colorfulRatio: number; vibrantRatio: number; brightRatio: number } {
  const rawX = Math.max(0, Math.round(rect.x * naturalW));
  const rawY = Math.max(0, Math.round(rect.y * naturalH));
  const rawW = Math.max(6, Math.min(naturalW - rawX, Math.round(rect.w * naturalW)));
  const rawH = Math.max(6, Math.min(naturalH - rawY, Math.round(rect.h * naturalH)));

  // Trim outer border so metallic L2 slot frame doesn't cause false positives on empty slots
  const insetX = rawW >= 18 ? Math.round(rawW * 0.14) : 0;
  const insetY = rawH >= 18 ? Math.round(rawH * 0.14) : 0;
  const srcX = rawX + insetX;
  const srcY = rawY + insetY;
  const srcW = Math.max(4, rawW - insetX * 2);
  const srcH = Math.max(4, rawH - insetY * 2);

  const sampleW = Math.max(12, Math.min(48, srcW));
  const sampleH = Math.max(12, Math.min(48, srcH));
  const canvas = document.createElement('canvas');
  canvas.width = sampleW;
  canvas.height = sampleH;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      return { present: false, colorfulRatio: 0, vibrantRatio: 0, brightRatio: 0 };
    }
    ctx.drawImage(source, srcX, srcY, srcW, srcH, 0, 0, sampleW, sampleH);
    const { data } = ctx.getImageData(0, 0, sampleW, sampleH);

    const total = sampleW * sampleH;
    const hist = new Uint32Array(256);
    let lumSum = 0;
    let lumSqSum = 0;
    let chromaSum = 0;
    let colorfulCount = 0;
    let vibrantCount = 0;
    let brightCount = 0;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const maxC = r >= g ? (r >= b ? r : b) : (g >= b ? g : b);
      const minC = r <= g ? (r <= b ? r : b) : (g <= b ? g : b);
      const chroma = maxC - minC;
      const sat = maxC > 0 ? chroma / maxC : 0;

      const bin = lum <= 0 ? 0 : lum >= 255 ? 255 : Math.round(lum);
      hist[bin] += 1;
      lumSum += lum;
      lumSqSum += lum * lum;
      chromaSum += chroma;

      if (lum >= 140) brightCount += 1;
      if (chroma >= 36 && maxC >= 70 && sat >= 0.26) colorfulCount += 1;
      if (chroma >= 62 && maxC >= 105 && sat >= 0.36) vibrantCount += 1;
    }

    const mean = total > 0 ? lumSum / total : 0;
    const meanChroma = total > 0 ? chromaSum / total : 0;
    const variance = total > 0 ? Math.max(0, lumSqSum / total - mean * mean) : 0;
    const stdDev = Math.sqrt(variance);

    const p95Target = Math.floor(total * 0.95);
    let acc = 0;
    let p95 = 0;
    for (let v = 0; v < 256; v += 1) {
      acc += hist[v];
      if (acc >= p95Target) {
        p95 = v;
        break;
      }
    }

    const colorfulRatio = total > 0 ? colorfulCount / total : 0;
    const vibrantRatio = total > 0 ? vibrantCount / total : 0;
    const brightRatio = total > 0 ? brightCount / total : 0;

    // Active shot icons (even dimmed/compressed purple soulshots ~0.20 colorful / ~30 meanChroma)
    // separate decisively from greyed-out inactive icons (~0.00 colorful / ~6 meanChroma).
    const present =
      (colorfulRatio >= 0.08 && meanChroma >= 14) ||
      vibrantRatio >= 0.03 ||
      (stdDev >= 36 && p95 >= 145 && brightRatio >= 0.06);

    return {
      present,
      colorfulRatio: Number(colorfulRatio.toFixed(3)),
      vibrantRatio: Number(vibrantRatio.toFixed(3)),
      brightRatio: Number(brightRatio.toFixed(3)),
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function subRect(parent: NormalizedRect, sx: number, sy: number, sw: number, sh: number): NormalizedRect {
  return {
    x: parent.x + parent.w * sx,
    y: parent.y + parent.h * sy,
    w: parent.w * sw,
    h: parent.h * sh,
  };
}

function isRoughlySquareSlot(rect: NormalizedRect, naturalW: number, naturalH: number): boolean {
  const pxW = rect.w * naturalW;
  const pxH = rect.h * naturalH;
  if (pxH < 12) return false;
  const aspect = pxW / pxH;
  return aspect >= 0.68 && aspect <= 1.48;
}

/**
 * Identifies both bright and slightly dimmed L2 warm cream/beige "99+" digits on shot slots,
 * cleanly rejecting purple/blue icon glow, olive background, and desaturated grey icons.
 */
function isWarmShotGlyphPixel(r: number, g: number, b: number): boolean {
  return (
    (r >= 106 && g >= 90 && b >= 62 && r >= b + 10 && g >= b - 4 && r - g <= 42 && b - g <= 10) ||
    (r >= 180 && g >= 175 && b >= 170)
  );
}

/**
 * Isolates warm cream/beige outlined digits on shot slots ("99+" even when slightly dimmed/compressed)
 * as crisp black text on pure white background.
 */
function preprocessShotStackDigits(
  source: CanvasImageSource,
  naturalW: number,
  naturalH: number,
  rect: NormalizedRect,
): string {
  const srcX = Math.max(0, Math.round(rect.x * naturalW));
  const srcY = Math.max(0, Math.round(rect.y * naturalH));
  const srcW = Math.max(6, Math.min(naturalW - srcX, Math.round(rect.w * naturalW)));
  const srcH = Math.max(6, Math.min(naturalH - srcY, Math.round(rect.h * naturalH)));

  const targetH = Math.max(56, Math.min(96, srcH * 4));
  const scale = Math.max(2.0, Math.min(5, targetH / srcH));
  const dstW = Math.max(28, Math.min(800, Math.round(srcW * scale)));
  const dstH = Math.max(28, Math.min(280, Math.round(srcH * scale)));
  const pad = 14;

  const canvas = document.createElement('canvas');
  canvas.width = dstW + pad * 2;
  canvas.height = dstH + pad * 2;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return '';

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, srcX, srcY, srcW, srcH, pad, pad, dstW, dstH);

    const imageData = ctx.getImageData(pad, pad, dstW, dstH);
    const data = imageData.data;

    for (let i = 0; i < data.length; i += 4) {
      const val = isWarmShotGlyphPixel(data[i], data[i + 1], data[i + 2]) ? 0 : 255;
      data[i] = val;
      data[i + 1] = val;
      data[i + 2] = val;
      data[i + 3] = 255;
    }

    ctx.putImageData(imageData, pad, pad);
    return canvas.toDataURL('image/png');
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Isolates warm cream/beige outlined digits (L2 center cooldown seconds like "13")
 * as crisp black text on pure white background, ignoring purple/gold icon glow.
 */
function preprocessWarmOutlinedDigits(
  source: CanvasImageSource,
  naturalW: number,
  naturalH: number,
  rect: NormalizedRect,
): string {
  const srcX = Math.max(0, Math.round(rect.x * naturalW));
  const srcY = Math.max(0, Math.round(rect.y * naturalH));
  const srcW = Math.max(6, Math.min(naturalW - srcX, Math.round(rect.w * naturalW)));
  const srcH = Math.max(6, Math.min(naturalH - srcY, Math.round(rect.h * naturalH)));

  const targetH = Math.max(52, Math.min(96, srcH * 4));
  const scale = Math.max(1.8, Math.min(5, targetH / srcH));
  const dstW = Math.max(24, Math.min(800, Math.round(srcW * scale)));
  const dstH = Math.max(24, Math.min(280, Math.round(srcH * scale)));
  const pad = 12;

  const canvas = document.createElement('canvas');
  canvas.width = dstW + pad * 2;
  canvas.height = dstH + pad * 2;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return '';

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, srcX, srcY, srcW, srcH, pad, pad, dstW, dstH);

    const imageData = ctx.getImageData(pad, pad, dstW, dstH);
    const data = imageData.data;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      // Warm beige/cream/white L2 outlined HUD digits: high R & G, not strongly purple/blue
      const isWarmBright =
        (r >= 150 && g >= 132 && b >= 82 && r >= b - 8 && g >= b - 22) ||
        (r >= 195 && g >= 190 && b >= 185);
      const val = isWarmBright ? 0 : 255;
      data[i] = val;
      data[i + 1] = val;
      data[i + 2] = val;
      data[i + 3] = 255;
    }

    ctx.putImageData(imageData, pad, pad);
    return canvas.toDataURL('image/png');
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Checks whether the center of a consumable icon likely displays the big dark-outlined cooldown countdown (e.g. "13").
 */
function hasCenterCooldownDigits(
  source: CanvasImageSource,
  naturalW: number,
  naturalH: number,
  centerRect: NormalizedRect,
): boolean {
  const srcX = Math.max(0, Math.round(centerRect.x * naturalW));
  const srcY = Math.max(0, Math.round(centerRect.y * naturalH));
  const srcW = Math.max(6, Math.min(naturalW - srcX, Math.round(centerRect.w * naturalW)));
  const srcH = Math.max(6, Math.min(naturalH - srcY, Math.round(centerRect.h * naturalH)));

  const sw = Math.min(36, srcW);
  const sh = Math.min(28, srcH);
  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;
    ctx.drawImage(source, srcX, srcY, srcW, srcH, 0, 0, sw, sh);
    const { data } = ctx.getImageData(0, 0, sw, sh);

    let creamCount = 0;
    let darkCount = 0;
    let creamAdjacentDark = 0;
    const isDark = (idx: number) =>
      0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2] < 48;

    for (let y = 1; y < sh - 1; y += 1) {
      for (let x = 1; x < sw - 1; x += 1) {
        const idx = (y * sw + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if (lum < 48) darkCount += 1;
        // Outlined cream countdown digits (like "13" in L2)
        if (r >= 175 && g >= 160 && b >= 105 && r >= b + 15) {
          creamCount += 1;
          if (
            isDark(idx - 4) ||
            isDark(idx + 4) ||
            isDark(idx - sw * 4) ||
            isDark(idx + sw * 4)
          ) {
            creamAdjacentDark += 1;
          }
        }
      }
    }

    const innerTotal = Math.max(1, (sw - 2) * (sh - 2));
    return (
      creamCount / innerTotal >= 0.06 &&
      darkCount / innerTotal >= 0.12 &&
      creamAdjacentDark / innerTotal >= 0.03
    );
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Fallback geometric check for wide warm-beige "99+" text spanning across the inner bottom of a shot slot.
 * Calibrated on both bright and dimmed active shots (span 0.64..0.96, 46..75 px) vs inactive (span 0.04, hitR 0).
 */
function hasWideShot99PlusGlyphs(
  source: CanvasImageSource,
  naturalW: number,
  naturalH: number,
  rect: NormalizedRect,
): boolean {
  const bottom = subRect(rect, 0.09, 0.46, 0.82, 0.44);
  const srcX = Math.max(0, Math.round(bottom.x * naturalW));
  const srcY = Math.max(0, Math.round(bottom.y * naturalH));
  const srcW = Math.max(6, Math.min(naturalW - srcX, Math.round(bottom.w * naturalW)));
  const srcH = Math.max(6, Math.min(naturalH - srcY, Math.round(bottom.h * naturalH)));

  const sw = Math.min(36, srcW);
  const sh = Math.min(18, srcH);
  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;
    ctx.drawImage(source, srcX, srcY, srcW, srcH, 0, 0, sw, sh);
    const { data } = ctx.getImageData(0, 0, sw, sh);

    let minX = sw;
    let maxX = -1;
    let count = 0;
    let hitRightThird = 0;
    let hitLeftThird = 0;
    for (let y = 0; y < sh; y += 1) {
      for (let x = 0; x < sw; x += 1) {
        const idx = (y * sw + x) * 4;
        if (isWarmShotGlyphPixel(data[idx], data[idx + 1], data[idx + 2])) {
          count += 1;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (x >= sw * 0.65) hitRightThird += 1;
          if (x <= sw * 0.35) hitLeftThird += 1;
        }
      }
    }
    const span = maxX >= minX ? (maxX - minX + 1) / sw : 0;
    return count >= 28 && span >= 0.58 && hitRightThird >= 4 && hitLeftThird >= 6;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function getWhitelistForField(field: TrackerScanField): string {
  if (field === 'expPercent') return WHITELIST_PCT;
  if (field === 'level' || field === 'expRaw' || field === 'adena' || field === 'coins') {
    return WHITELIST_INT;
  }
  return WHITELIST_COUNT;
}

function parseValueForField(field: TrackerScanField, text: string): number | null {
  if (field === 'level') return parseOcrLevel(text);
  if (field === 'expPercent') return parseOcrExpPercent(text);
  if (field === 'adena' || field === 'coins') return parseOcrStrictInteger(text);
  return parseOcrIntegerCount(text);
}

export function captureFrameDataUrlFromVideo(video: HTMLVideoElement): string | null {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (w < 20 || h < 20) return null;
  const maxW = 1920;
  const scale = w > maxW ? maxW / w : 1;
  const dstW = Math.round(w * scale);
  const dstH = Math.round(h * scale);
  const canvas = document.createElement('canvas');
  canvas.width = dstW;
  canvas.height = dstH;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, w, h, 0, 0, dstW, dstH);
    return canvas.toDataURL('image/png');
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

type OcrJob =
  | { key: string; kind: 'field'; png: string; fallbackPng?: string; fallbackPsm?: string; whitelist: string }
  | { key: string; kind: 'shot'; png: string; fallbackPng: string; wide99Fallback: boolean; whitelist: string }
  | { key: string; kind: 'consumable'; png: string; whitelist: string }
  | { key: string; kind: 'cooldown_sec'; png: string; whitelist: string };

export async function scanTrackerZonesFromSource(
  source: HTMLVideoElement | string,
  zones: TrackerCaptureZones,
  consumableZones?: Record<string, NormalizedRect | null>,
  options?: TrackerScanOptions,
): Promise<TrackerScanResult> {
  let img: HTMLImageElement | null = null;
  let naturalW = 0;
  let naturalH = 0;
  let drawSource: CanvasImageSource;

  if (typeof source === 'string') {
    img = await loadImage(source);
    naturalW = img.naturalWidth;
    naturalH = img.naturalHeight;
    drawSource = img;
  } else {
    naturalW = source.videoWidth;
    naturalH = source.videoHeight;
    drawSource = source;
  }

  if (naturalW < 20 || naturalH < 20) {
    if (img) {
      img.src = '';
    }
    return { fields: {}, consumables: {}, consumableDetails: {}, readCount: 0, rawSamples: {} };
  }

  const jobs: OcrJob[] = [];
  const consumableDetails: Record<string, ConsumableSlotScanResult> = {};
  const skipOcrIds = new Set<string>();
  const presenceFields: Partial<Record<TrackerScanField, number>> = {};
  const presenceSamples: Record<string, string> = {};
  let presenceReadCount = 0;

  try {
    for (const [field, rect] of Object.entries(zones) as [TrackerScanField, NormalizedRect | null | undefined][]) {
      if (!rect) continue;
      // Soulshots & spiritshots rule: "Есть" (1) only if icon is present AND stack is 99+ (or >= 99);
      // if icon is missing/dimmed or stack < 99 -> "Нет" (0).
      if (field === 'soulshots' || field === 'spiritshots') {
        const presence = analyzeShotSlotPresence(drawSource, naturalW, naturalH, rect);
        if (!presence.present) {
          presenceFields[field] = 0;
          presenceSamples[field] = 'absent_icon';
          presenceReadCount += 1;
          continue;
        }
        const stackRect = subRect(rect, 0.08, 0.44, 0.84, 0.48);
        const warmPng = preprocessShotStackDigits(drawSource, naturalW, naturalH, stackRect);
        const stdPng = preprocessNumericZone(drawSource, naturalW, naturalH, stackRect);
        const wide99Fallback = hasWideShot99PlusGlyphs(drawSource, naturalW, naturalH, rect);
        jobs.push({
          key: field,
          kind: 'shot',
          png: warmPng || stdPng,
          fallbackPng: stdPng,
          wide99Fallback,
          whitelist: WHITELIST_SHOT_STACK,
        });
        continue;
      }
      const isHudBarField = field === 'adena' || field === 'coins' || field === 'expPercent';
      if (isHudBarField) {
        const barPng = preprocessHudCurrencyZone(drawSource, naturalW, naturalH, rect);
        const stdPng = preprocessNumericZone(drawSource, naturalW, naturalH, rect);
        const primaryPng = barPng || stdPng;
        if (primaryPng) {
          jobs.push({
            key: field,
            kind: 'field',
            png: primaryPng,
            fallbackPng: stdPng && stdPng !== primaryPng ? stdPng : undefined,
            fallbackPsm: field === 'adena' || field === 'coins' ? '8' : '7',
            whitelist: getWhitelistForField(field),
          });
        }
        continue;
      }
      const png = preprocessNumericZone(drawSource, naturalW, naturalH, rect);
      if (png) {
        jobs.push({
          key: field,
          kind: 'field',
          png,
          whitelist: getWhitelistForField(field),
        });
      }
    }

    if (consumableZones) {
      for (const [id, rect] of Object.entries(consumableZones)) {
        if (!rect) continue;
        const tracksCooldown = options?.cooldownTrackedIds?.has(id) ?? false;
        const baseline = options?.slotBaselineLuminance?.[id];
        const analysis = analyzeSlotCooldown(drawSource, naturalW, naturalH, rect, baseline);
        const fullIcon = isRoughlySquareSlot(rect, naturalW, naturalH);

        consumableDetails[id] = {
          count: null,
          capped99Plus: false,
          cooldownState: analysis.cooldownState,
          cooldownSeconds: null,
          meanLuminance: analysis.meanLuminance,
          darkRatio: analysis.darkRatio,
        };

        // Check center countdown overlay (< 60s remaining, e.g. "13") on full icon slots
        if (fullIcon) {
          const centerRect = subRect(rect, 0.14, 0.18, 0.72, 0.56);
          if (
            analysis.cooldownState === 'cooldown' ||
            hasCenterCooldownDigits(drawSource, naturalW, naturalH, centerRect)
          ) {
            const cdPng = preprocessWarmOutlinedDigits(drawSource, naturalW, naturalH, centerRect);
            if (cdPng) {
              jobs.push({
                key: id,
                kind: 'cooldown_sec',
                png: cdPng,
                whitelist: WHITELIST_CD_SECONDS,
              });
            }
          }
        }

        // When cooldown darkening gradient covers the digits, keep the previous stack count instead of misreading
        if (tracksCooldown && analysis.cooldownState === 'cooldown' && analysis.digitsDimmed) {
          skipOcrIds.add(id);
          continue;
        }

        // Strictly read the bottom-left stack corner for full-icon boxes so center cooldown digits ("13") never pollute stack count ("2")
        const countRect = fullIcon ? subRect(rect, 0.01, 0.60, 0.62, 0.39) : rect;
        const png = preprocessNumericZone(drawSource, naturalW, naturalH, countRect);
        if (png) {
          jobs.push({
            key: id,
            kind: 'consumable',
            png,
            whitelist: WHITELIST_CONSUMABLE_COUNT,
          });
        }
      }
    }
  } finally {
    if (img) {
      img.onload = null;
      img.onerror = null;
      img.src = '';
    }
  }

  if (jobs.length === 0) {
    return {
      fields: presenceFields,
      consumables: {},
      consumableDetails,
      readCount: presenceReadCount,
      rawSamples: presenceSamples,
    };
  }

  return enqueue(async (epoch) => {
    const fields: Partial<Record<TrackerScanField, number>> = { ...presenceFields };
    const consumables: Record<string, number> = {};
    const rawSamples: Record<string, string> = { ...presenceSamples };
    let readCount = presenceReadCount;

    for (const job of jobs) {
      if (epoch !== workerEpoch) break;
      if (job.kind === 'consumable' && skipOcrIds.has(job.key)) continue;
      const text = await recognizePngWithWhitelist(job.png, job.whitelist, epoch);
      rawSamples[job.kind === 'cooldown_sec' ? `${job.key}:cd` : job.key] = text;

      if (job.kind === 'field') {
        const field = job.key as TrackerScanField;
        let parsed = parseValueForField(field, text);
        if (parsed === null && job.fallbackPng) {
          const text2 = await recognizePngWithWhitelist(
            job.fallbackPng,
            job.whitelist,
            epoch,
            job.fallbackPsm ?? '7',
          );
          rawSamples[`${job.key}:fb`] = text2;
          parsed = parseValueForField(field, text2);
        }
        if (parsed !== null) {
          fields[field] = parsed;
          readCount += 1;
        }
      } else if (job.kind === 'shot') {
        const field = job.key as TrackerScanField;
        let parsed = parseOcrConsumableStack(text);
        if (!parsed.capped99Plus && parsed.count === null && job.fallbackPng && job.fallbackPng !== job.png) {
          const text2 = await recognizePngWithWhitelist(job.fallbackPng, job.whitelist, epoch);
          rawSamples[`${job.key}:fb`] = text2;
          parsed = parseOcrConsumableStack(text2);
        }
        // "Есть" (1) only for 99+ or numeric >= 99; "< 99" => "Нет" (0).
        // If OCR clips "99+" to a single digit (< 10) or empty while wide "99+" geometry is present, trust geometry.
        const isAtLeast99 = parsed.capped99Plus
          ? true
          : typeof parsed.count === 'number'
            ? parsed.count >= 99 || (parsed.count < 10 && job.wide99Fallback)
            : job.wide99Fallback;
        fields[field] = isAtLeast99 ? 1 : 0;
        readCount += 1;
      } else if (job.kind === 'cooldown_sec') {
        const digits = text.replace(/[^\d]/g, '');
        if (digits.length >= 1 && digits.length <= 2) {
          const sec = Number.parseInt(digits, 10);
          if (Number.isFinite(sec) && sec >= 1 && sec <= 99) {
            const existingDetail = consumableDetails[job.key];
            if (existingDetail) {
              consumableDetails[job.key] = {
                ...existingDetail,
                cooldownState: 'cooldown',
                cooldownSeconds: sec,
              };
            }
          }
        }
      } else {
        const parsed = parseOcrConsumableStack(text);
        const existingDetail = consumableDetails[job.key] ?? {
          count: null,
          capped99Plus: false,
          cooldownState: 'unknown' as const,
          cooldownSeconds: null,
          meanLuminance: 0,
          darkRatio: 0,
        };
        consumableDetails[job.key] = {
          ...existingDetail,
          count: parsed.count,
          capped99Plus: parsed.capped99Plus,
        };
        if (parsed.capped99Plus) {
          readCount += 1;
        } else if (parsed.count !== null) {
          consumables[job.key] = parsed.count;
          readCount += 1;
        }
      }
    }

    return { fields, consumables, consumableDetails, readCount, rawSamples };
  });
}
