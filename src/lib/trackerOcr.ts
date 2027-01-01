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
  mode: 'standard' | 'crisp' = 'standard',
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
        if (lum >= medianBg + 18 && mx - mn <= 32) brightNeutral += 1;
        if (g >= 120 && g - r >= 35 && g - b >= 35) greenBar += 1;
      }
      if (greenBar / srcW >= 0.4) {
        rowExcluded[y] = 1;
        continue;
      }
      if (y < edgeBandY || y >= srcH - edgeBandY) {
        const meanLum = lumSum / srcW;
        if (brightNeutral / srcW >= 0.55 && meanLum >= medianBg + 14) {
          rowExcluded[y] = 1;
        }
      }
    }

    // 2. Find contiguous vertical band of non-excluded rows containing the middle of the bar
    let y0 = 0;
    while (y0 < srcH && rowExcluded[y0]) y0 += 1;
    let y1 = srcH - 1;
    while (y1 > y0 && rowExcluded[y1]) y1 -= 1;

    const midY = srcH >> 1;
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

    // 3. Exclude thin grey vertical border columns near left/right edges (never strip bright white digits!)
    const activeH = Math.max(1, y1 - y0 + 1);
    const edgeBandX = Math.max(2, Math.floor(srcW * 0.10));
    let x0 = 0;
    let x1 = srcW - 1;
    for (let x = 0; x < edgeBandX && x < x1 - 8; x += 1) {
      let bn = 0;
      let lumSum = 0;
      for (let y = y0; y <= y1; y += 1) {
        const l = pxLum(x, y);
        lumSum += l;
        if (l >= medianBg + 14 && l <= medianBg + 115 && pxChroma(x, y) <= 28) bn += 1;
      }
      if (bn / activeH >= 0.65 && lumSum / activeH <= medianBg + 95) x0 = x + 1;
    }
    for (let x = srcW - 1; x >= srcW - edgeBandX && x > x0 + 8; x -= 1) {
      let bn = 0;
      let lumSum = 0;
      for (let y = y0; y <= y1; y += 1) {
        const l = pxLum(x, y);
        lumSum += l;
        if (l >= medianBg + 14 && l <= medianBg + 115 && pxChroma(x, y) <= 28) bn += 1;
      }
      if (bn / activeH >= 0.65 && lumSum / activeH <= medianBg + 95) x1 = x - 1;
    }

    // 4. Find horizontal clusters of neutral bright glyph pixels and keep the rightmost cluster
    const fgLumThreshold = medianBg + (mode === 'crisp' ? 54 : 46);
    const colHits = new Int32Array(srcW);
    for (let x = x0; x <= x1; x += 1) {
      let hits = 0;
      for (let y = y0; y <= y1; y += 1) {
        if (pxLum(x, y) >= fgLumThreshold && pxChroma(x, y) <= 42) hits += 1;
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
          if (lum >= medianBg + 36 && chroma <= 44) {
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
    const targetH = mode === 'crisp' ? 76 : 68;
    const scale = Math.max(2.6, Math.min(6, targetH / cropH));
    const dstW = Math.max(28, Math.min(1200, Math.round(cropW * scale)));
    const dstH = Math.max(36, Math.min(168, Math.round(cropH * scale)));
    const pad = 18;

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

      // Adaptive ramp with chroma rejection: rejects colored 3D/spell/yellow range-ring bleed
      // through the semi-transparent L2 status bar while keeping neutral white HUD digits crisp.
      const highT =
        mode === 'crisp'
          ? Math.min(medianBg + 136, Math.max(medianBg + 82, glyphPeak - 16))
          : Math.min(medianBg + 128, Math.max(medianBg + 72, glyphPeak - 22));
      const lowT =
        mode === 'crisp'
          ? Math.min(highT - 24, medianBg + 42)
          : Math.min(highT - 30, medianBg + 30);
      const span = Math.max(1, highT - lowT);

      for (let i = 0; i < outData.length; i += 4) {
        const r = outData[i];
        const g = outData[i + 1];
        const b = outData[i + 2];
        const mx = r >= g ? (r >= b ? r : b) : (g >= b ? g : b);
        const mn = r <= g ? (r <= b ? r : b) : (g <= b ? g : b);
        const chroma = mx - mn;

        let val: number;
        if (chroma >= 54) {
          // Pure colorful background bleed (yellow combat ring, coin gold, spell flash) -> white
          val = 255;
        } else {
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          const chromaPenalty = chroma > 34 ? ((chroma - 34) / 20) * 55 : 0;
          const t = (lum - chromaPenalty - lowT) / span;
          val = t <= 0 ? 255 : t >= 1 ? 0 : Math.round((1 - t) * 255);
        }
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

/**
 * Dedicated preprocessor for the L2 character level badge (warm gold/cream digits inside a dark blue
 * square frame with ornate gold corner brackets).
 * - Boosts warm gold/cream digit strokes (R >= B) while suppressing the cool blue shield background (B > R).
 * - Normalizes against inner-core percentiles (p25..p98) so muted gold digits (~130-155 lum) and scaled
 *   windows never lose thin strokes (e.g. the left curve of "9" turning into "3").
 * - Removes any border-touching gold frame components via BFS without ever clipping inner digit corners.
 */
function preprocessLevelZone(
  source: CanvasImageSource,
  naturalW: number,
  naturalH: number,
  rect: NormalizedRect,
): string {
  const srcX = Math.max(0, Math.round(rect.x * naturalW));
  const srcY = Math.max(0, Math.round(rect.y * naturalH));
  const srcW = Math.max(6, Math.min(naturalW - srcX, Math.round(rect.w * naturalW)));
  const srcH = Math.max(6, Math.min(naturalH - srcY, Math.round(rect.h * naturalH)));

  const targetH = Math.max(68, Math.min(96, srcH * 5));
  const scale = Math.max(3, Math.min(6, targetH / srcH));
  const dstW = Math.max(36, Math.min(320, Math.round(srcW * scale)));
  const dstH = Math.max(36, Math.min(200, Math.round(srcH * scale)));
  const pad = 20;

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
    const totalPx = dstW * dstH;
    const scores = new Float32Array(totalPx);
    const coreScores: number[] = [];

    for (let y = 0; y < dstH; y += 1) {
      const ny = (y + 0.5) / dstH;
      const inCoreY = ny >= 0.16 && ny <= 0.84;
      for (let x = 0; x < dstW; x += 1) {
        const nx = (x + 0.5) / dstW;
        const pIdx = y * dstW + x;
        const i = pIdx * 4;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        // Digits are warm gold/cream/white (R >= B); shield background is cool blue-grey (B > R)
        const warmth = r > b ? r - b : 0;
        let s = 0.55 * r + 0.35 * g + 0.10 * b + 0.70 * warmth;
        if (b > r + 5) s *= 0.45;
        scores[pIdx] = s;
        if (inCoreY && nx >= 0.14 && nx <= 0.86) {
          coreScores.push(s);
        }
      }
    }

    if (coreScores.length === 0) return '';
    coreScores.sort((a, b) => a - b);
    const p25 = coreScores[Math.floor(coreScores.length * 0.25)];
    const p98 = coreScores[Math.floor(coreScores.length * 0.98)];
    const range = p98 - p25;
    if (range < 10) return '';

    const lowT = p25 + range * 0.40;
    const highT = p25 + range * 0.78;
    const span = Math.max(12, highT - lowT);

    // Strip any bright gold frame pixels touching the outer perimeter that do not enter the digit core
    const visited = new Uint8Array(totalPx);
    const queue = new Int32Array(totalPx);
    const comp = new Int32Array(totalPx);
    const coreX0 = Math.floor(dstW * 0.22);
    const coreX1 = Math.ceil(dstW * 0.78) - 1;
    const coreY0 = Math.floor(dstH * 0.22);
    const coreY1 = Math.ceil(dstH * 0.78) - 1;

    const tryStripBorderSeed = (startIdx: number) => {
      if (visited[startIdx] || scores[startIdx] < lowT) return;
      let qHead = 0;
      let qTail = 0;
      let compLen = 0;
      let hitsCore = false;
      visited[startIdx] = 1;
      queue[qTail++] = startIdx;

      while (qHead < qTail) {
        const cur = queue[qHead++];
        comp[compLen++] = cur;
        const cx = cur % dstW;
        const cy = (cur - cx) / dstW;
        if (cx >= coreX0 && cx <= coreX1 && cy >= coreY0 && cy <= coreY1) {
          hitsCore = true;
        }
        if (cx > 0) {
          const ni = cur - 1;
          if (!visited[ni] && scores[ni] >= lowT) {
            visited[ni] = 1;
            queue[qTail++] = ni;
          }
        }
        if (cx + 1 < dstW) {
          const ni = cur + 1;
          if (!visited[ni] && scores[ni] >= lowT) {
            visited[ni] = 1;
            queue[qTail++] = ni;
          }
        }
        if (cy > 0) {
          const ni = cur - dstW;
          if (!visited[ni] && scores[ni] >= lowT) {
            visited[ni] = 1;
            queue[qTail++] = ni;
          }
        }
        if (cy + 1 < dstH) {
          const ni = cur + dstW;
          if (!visited[ni] && scores[ni] >= lowT) {
            visited[ni] = 1;
            queue[qTail++] = ni;
          }
        }
      }

      if (!hitsCore) {
        for (let k = 0; k < compLen; k += 1) {
          scores[comp[k]] = 0;
        }
      }
    };

    for (let x = 0; x < dstW; x += 1) {
      tryStripBorderSeed(x);
      tryStripBorderSeed((dstH - 1) * dstW + x);
    }
    for (let y = 1; y < dstH - 1; y += 1) {
      tryStripBorderSeed(y * dstW);
      tryStripBorderSeed(y * dstW + (dstW - 1));
    }

    for (let pIdx = 0; pIdx < totalPx; pIdx += 1) {
      const i = pIdx * 4;
      const t = (scores[pIdx] - lowT) / span;
      const val = t <= 0 ? 255 : t >= 1 ? 0 : Math.round((1 - t) * 255);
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
  const s = normalizeOcrDigits(text).replace(/,/g, '.');
  const hasPercent = s.includes('%');
  const cleaned = s.replace(/%/g, '').trim();
  const match = cleaned.match(/\d{1,3}(?:\.\d{1,4})?/);
  if (match) {
    const n = Number.parseFloat(match[0]);
    if (Number.isFinite(n) && n >= 0 && n <= 100) {
      return Number(n.toFixed(2));
    }
  }
  // Recover L2 4-decimal EXP format when Tesseract drops the tiny 1px decimal dot (e.g. "381972%" -> 38.20%)
  if (hasPercent) {
    const digitsOnly = cleaned.replace(/[^\d]/g, '');
    if (digitsOnly.length === 5 || digitsOnly.length === 6) {
      const recovered = Number.parseFloat(
        `${digitsOnly.slice(0, -4)}.${digitsOnly.slice(-4)}`,
      );
      if (Number.isFinite(recovered) && recovered >= 0 && recovered <= 100) {
        return Number(recovered.toFixed(2));
      }
    }
  }
  return null;
}

/**
 * Checks whether an OCR currency string follows valid L2 3-digit comma grouping
 * (e.g. "164,346,805", "117,250", "5,000", "850").
 */
function isCleanCommaGroupedCurrency(text: string): boolean {
  const compact = normalizeOcrDigits(text).replace(/\s+/g, '');
  if (!compact) return false;
  return /^\d{1,3}(?:[,.]\d{3})*$/.test(compact);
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

const WHITELIST_LEVEL = '0123456789';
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

  // Trim outer 16% border strictly so metallic L2 gold/grey slot frame never causes false positives
  const insetX = rawW >= 16 ? Math.max(2, Math.round(rawW * 0.16)) : 0;
  const insetY = rawH >= 16 ? Math.max(2, Math.round(rawH * 0.16)) : 0;
  const srcX = rawX + insetX;
  const srcY = rawY + insetY;
  const srcW = Math.max(4, rawW - insetX * 2);
  const srcH = Math.max(4, rawH - insetY * 2);

  const sampleW = Math.max(14, Math.min(48, srcW));
  const sampleH = Math.max(14, Math.min(48, srcH));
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
    let chromaSum = 0;
    let colorfulCount = 0;
    let vibrantCount = 0;
    let brightCount = 0;
    let warmGlyphCount = 0;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const maxC = r >= g ? (r >= b ? r : b) : (g >= b ? g : b);
      const minC = r <= g ? (r <= b ? r : b) : (g <= b ? g : b);
      const chroma = maxC - minC;
      const sat = maxC > 0 ? chroma / maxC : 0;

      chromaSum += chroma;

      if (lum >= 132) brightCount += 1;
      if (chroma >= 30 && maxC >= 60 && sat >= 0.22) colorfulCount += 1;
      if (chroma >= 52 && maxC >= 92 && sat >= 0.30) vibrantCount += 1;
      if (isWarmShotGlyphPixel(r, g, b)) warmGlyphCount += 1;
    }

    const meanChroma = total > 0 ? chromaSum / total : 0;
    const colorfulRatio = total > 0 ? colorfulCount / total : 0;
    const vibrantRatio = total > 0 ? vibrantCount / total : 0;
    const brightRatio = total > 0 ? brightCount / total : 0;
    const warmRatio = total > 0 ? warmGlyphCount / total : 0;

    // Active shot icons (purple/orange/gold soulshots, blue/cyan/purple/gold spiritshots — even dimmed
    // or DWM-compressed) have real chromatic energy, whereas greyed-out inactive icons and empty slots
    // remain near-neutral grey (meanChroma < 9, vibrantRatio ~0).
    const present =
      (colorfulRatio >= 0.065 && meanChroma >= 12) ||
      vibrantRatio >= 0.025 ||
      (colorfulRatio >= 0.04 && meanChroma >= 9.5 && brightRatio >= 0.05 && warmRatio >= 0.04);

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
  const maxC = r >= g ? (r >= b ? r : b) : (g >= b ? g : b);
  const minC = r <= g ? (r <= b ? r : b) : (g <= b ? g : b);
  const chroma = maxC - minC;
  return (
    (r >= 104 &&
      g >= 86 &&
      b >= 56 &&
      r >= b + 10 &&
      g >= b - 4 &&
      r - g <= 44 &&
      b - g <= 8 &&
      chroma <= 98) ||
    (r >= 186 && g >= 178 && b >= 165 && chroma <= 42)
  );
}

/**
 * Extracts a cleaned binary glyph mask at native pixel resolution using dark-outline validation:
 * L2 shot digits ("99+") always carry a 1px dark shadow/outline (lum < 95 within 2px), whereas
 * un-outlined icon sparkles and flat border highlights are rejected.
 */
function buildOutlineCleanedShotMask(
  data: Uint8ClampedArray,
  w: number,
  h: number,
): Uint8Array {
  const lum = new Float32Array(w * h);
  const rawWarm = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    const p = i * 4;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    if (isWarmShotGlyphPixel(r, g, b)) rawWarm[i] = 1;
  }

  const cleaned = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const idx = y * w + x;
      if (!rawWarm[idx]) continue;

      let hasDarkNearby = false;
      const y0 = Math.max(0, y - 2);
      const y1 = Math.min(h - 1, y + 2);
      const x0 = Math.max(0, x - 2);
      const x1 = Math.min(w - 1, x + 2);
      for (let ny = y0; ny <= y1 && !hasDarkNearby; ny += 1) {
        const row = ny * w;
        for (let nx = x0; nx <= x1; nx += 1) {
          if (lum[row + nx] < 96) {
            hasDarkNearby = true;
            break;
          }
        }
      }
      if (hasDarkNearby) {
        cleaned[idx] = 1;
      }
    }
  }

  // Fallback to rawWarm if the shot icon is extremely bright with compressed outline
  let cleanedCount = 0;
  for (let i = 0; i < cleaned.length; i += 1) cleanedCount += cleaned[i];
  return cleanedCount >= 10 ? cleaned : rawWarm;
}

/**
 * Isolates warm cream/beige outlined digits on shot slots ("99+" even when slightly dimmed/compressed)
 * as crisp black text on pure white background, with native-resolution outline filtering so gold borders
 * and icon sparkles never bleed into Tesseract.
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

  // Step 1: Extract outline-cleaned glyph mask at crisp native/near-native grid
  const rawCanvas = document.createElement('canvas');
  rawCanvas.width = srcW;
  rawCanvas.height = srcH;
  const targetH = Math.max(58, Math.min(96, srcH * 4.5));
  const scale = Math.max(2.2, Math.min(5.5, targetH / srcH));
  const dstW = Math.max(32, Math.min(800, Math.round(srcW * scale)));
  const dstH = Math.max(32, Math.min(280, Math.round(srcH * scale)));
  const pad = 16;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = dstW + pad * 2;
  outCanvas.height = dstH + pad * 2;
  try {
    const rawCtx = rawCanvas.getContext('2d', { willReadFrequently: true });
    const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
    if (!rawCtx || !outCtx) return '';

    rawCtx.drawImage(source, srcX, srcY, srcW, srcH, 0, 0, srcW, srcH);
    const rawImg = rawCtx.getImageData(0, 0, srcW, srcH);
    const mask = buildOutlineCleanedShotMask(rawImg.data, srcW, srcH);

    // Paint cleaned black-on-white mask into rawCanvas, then smoothly upscale into outCanvas
    for (let i = 0; i < mask.length; i += 1) {
      const val = mask[i] ? 0 : 255;
      const p = i * 4;
      rawImg.data[p] = val;
      rawImg.data[p + 1] = val;
      rawImg.data[p + 2] = val;
      rawImg.data[p + 3] = 255;
    }
    rawCtx.putImageData(rawImg, 0, 0);

    outCtx.fillStyle = '#FFFFFF';
    outCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);
    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = 'high';
    outCtx.drawImage(rawCanvas, 0, 0, srcW, srcH, pad, pad, dstW, dstH);

    // Light crisp contrast stretch after smooth upscale (keeps strokes continuous without jaggies)
    const upImg = outCtx.getImageData(pad, pad, dstW, dstH);
    const up = upImg.data;
    for (let i = 0; i < up.length; i += 4) {
      const v = up[i];
      const stretched = v <= 105 ? 0 : v >= 205 ? 255 : Math.round(((v - 105) / 100) * 255);
      up[i] = stretched;
      up[i + 1] = stretched;
      up[i + 2] = stretched;
      up[i + 3] = 255;
    }
    outCtx.putImageData(upImg, pad, pad);
    return outCanvas.toDataURL('image/png');
  } finally {
    rawCanvas.width = 0;
    rawCanvas.height = 0;
    outCanvas.width = 0;
    outCanvas.height = 0;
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

interface Shot99GeometryResult {
  hasWide99: boolean;
  hasPlusCross: boolean;
  glyphCount: number;
}

/**
 * Geometric verifier for L2 warm-cream outlined "99+" text inside the inner lower band of a shot slot.
 * Checks:
 *  1) Wide horizontal span across left, center, and right thirds using outline-validated warm pixels.
 *  2) Explicit "+" cross-sign geometry in the right half (a center pixel with warm cardinal arms and
 *     darker diagonal corners) — separates "99+" decisively from 2-digit low stacks like "45" or "88".
 */
function analyzeShot99PlusGeometry(
  source: CanvasImageSource,
  naturalW: number,
  naturalH: number,
  rect: NormalizedRect,
): Shot99GeometryResult {
  const bottom = subRect(rect, 0.10, 0.46, 0.80, 0.40);
  const srcX = Math.max(0, Math.round(bottom.x * naturalW));
  const srcY = Math.max(0, Math.round(bottom.y * naturalH));
  const srcW = Math.max(6, Math.min(naturalW - srcX, Math.round(bottom.w * naturalW)));
  const srcH = Math.max(6, Math.min(naturalH - srcY, Math.round(bottom.h * naturalH)));

  const sw = Math.max(20, Math.min(32, srcW));
  const sh = Math.max(10, Math.min(16, srcH));
  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { hasWide99: false, hasPlusCross: false, glyphCount: 0 };
    ctx.drawImage(source, srcX, srcY, srcW, srcH, 0, 0, sw, sh);
    const { data } = ctx.getImageData(0, 0, sw, sh);
    const mask = buildOutlineCleanedShotMask(data, sw, sh);

    let minX = sw;
    let maxX = -1;
    let count = 0;
    let hitLeft = 0;
    let hitMid = 0;
    let hitRight = 0;

    for (let y = 0; y < sh; y += 1) {
      for (let x = 0; x < sw; x += 1) {
        if (!mask[y * sw + x]) continue;
        count += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (x <= sw * 0.36) hitLeft += 1;
        if (x >= sw * 0.30 && x <= sw * 0.68) hitMid += 1;
        if (x >= sw * 0.62) hitRight += 1;
      }
    }

    // Look for an explicit "+" cross shape in the right half of the lower band
    let hasPlusCross = false;
    const plusStartX = Math.max(2, Math.floor(sw * 0.56));
    for (let y = 1; y < sh - 1 && !hasPlusCross; y += 1) {
      for (let x = plusStartX; x < sw - 1; x += 1) {
        const c = y * sw + x;
        if (!mask[c]) continue;
        const left = mask[c - 1];
        const right = mask[c + 1];
        const up = mask[c - sw];
        const down = mask[c + sw];
        if (left && right && up && down) {
          const emptyDiags =
            (mask[c - sw - 1] ? 0 : 1) +
            (mask[c - sw + 1] ? 0 : 1) +
            (mask[c + sw - 1] ? 0 : 1) +
            (mask[c + sw + 1] ? 0 : 1);
          if (emptyDiags >= 2) {
            hasPlusCross = true;
            break;
          }
        }
      }
    }

    const span = maxX >= minX ? (maxX - minX + 1) / sw : 0;
    const hasWide99 =
      count >= 20 &&
      span >= 0.52 &&
      hitLeft >= 5 &&
      hitMid >= 6 &&
      hitRight >= 4;

    return { hasWide99, hasPlusCross, glyphCount: count };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Dedicated parser for L2 Soulshot/Spiritshot slot OCR text ("99+" vs low stack "< 99").
 * Handles common Tesseract bitmap-font confusions for "99+" (99+, 99t, 99*, 99f, 98+, 89+, 9g+).
 */
function parseOcrShotStack(
  rawText: string,
  hasPlusCross: boolean,
): { is99Plus: boolean; explicitLow: boolean; count: number | null } {
  const cleaned = rawText.trim().replace(/\s+/g, '');
  if (!cleaned) return { is99Plus: false, explicitLow: false, count: null };

  // Direct 99+ / 98+ / 89+ / 9g+ / 99t / 99* / 99† patterns
  if (/(?:99|98|89|9[gq]|[gq]9)\s*[+t†*f]/i.test(cleaned)) {
    return { is99Plus: true, explicitLow: false, count: 99 };
  }

  // Exact "+" present with at least one "9" (e.g. clipped "9+")
  if (/[+t†*]/.test(cleaned) && /9/.test(cleaned)) {
    return { is99Plus: true, explicitLow: false, count: 99 };
  }

  // Pure digit extraction
  const digits = cleaned.replace(/[^\d]/g, '');
  if (!digits) return { is99Plus: false, explicitLow: false, count: null };

  // Common OCR misread where "+" right after "99" is read as "4", "1", or "7" (e.g. "994", "991")
  if (/^99[147]$/.test(digits)) {
    return { is99Plus: true, explicitLow: false, count: 99 };
  }

  const parsed = Number.parseInt(digits, 10);
  if (!Number.isFinite(parsed)) {
    return { is99Plus: false, explicitLow: false, count: null };
  }

  if (parsed >= 99) {
    return { is99Plus: true, explicitLow: false, count: parsed };
  }

  // Two-digit number < 99 (e.g. 12, 45, 80) WITHOUT any "+" cross geometry -> explicit low stock
  if (parsed >= 10 && parsed < 99) {
    if (hasPlusCross && (parsed === 98 || parsed === 89 || parsed === 90 || parsed === 96)) {
      return { is99Plus: true, explicitLow: false, count: 99 };
    }
    return { is99Plus: false, explicitLow: !hasPlusCross, count: parsed };
  }

  // Single digit (0..9): could be a clipped "9" from "99+" if cross geometry confirms "+"
  return { is99Plus: false, explicitLow: !hasPlusCross, count: parsed };
}

function getWhitelistForField(field: TrackerScanField): string {
  if (field === 'level') return WHITELIST_LEVEL;
  if (field === 'expPercent') return WHITELIST_PCT;
  if (field === 'expRaw' || field === 'adena' || field === 'coins') {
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

/**
 * Occlusion guard for bottom L2 status bar cells (Adena, Einhasad Coins, EXP %).
 * Only applies when the zone sits on the bottom bar (rect.y >= 0.84) so manual crops inside
 * an open inventory window are never blocked. Returns false if an in-game window covers the bar.
 */
function isBottomHudBarVisible(
  source: CanvasImageSource,
  naturalW: number,
  naturalH: number,
  rect: NormalizedRect,
): boolean {
  if (rect.y < 0.84) return true;

  const srcX = Math.max(0, Math.round(rect.x * naturalW));
  const srcY = Math.max(0, Math.round(rect.y * naturalH));
  const srcW = Math.max(8, Math.min(naturalW - srcX, Math.round(rect.w * naturalW)));
  const srcH = Math.max(6, Math.min(naturalH - srcY, Math.round(rect.h * naturalH)));

  const padTop = Math.min(srcY, 14);
  const padBot = Math.min(naturalH - (srcY + srcH), 16);
  const capY = srcY - padTop;
  const capH = srcH + padTop + padBot;

  const canvas = document.createElement('canvas');
  canvas.width = srcW;
  canvas.height = capH;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return true;
    ctx.drawImage(source, srcX, capY, srcW, capH, 0, 0, srcW, capH);
    const { data } = ctx.getImageData(0, 0, srcW, capH);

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

    // 1. Check that cell interior is dark neutral HUD (not covered by bright dialog, map, or colorful items)
    const innerY0 = padTop;
    const innerY1 = padTop + srcH - 1;
    const lumHist = new Uint32Array(256);
    let innerTotal = 0;
    let colorfulInner = 0;
    const xStep = Math.max(1, Math.floor(srcW / 60));

    for (let y = innerY0; y <= innerY1; y += 1) {
      for (let x = 0; x < srcW; x += xStep) {
        const l = pxLum(x, y);
        const c = pxChroma(x, y);
        const bin = l <= 0 ? 0 : l >= 255 ? 255 : Math.round(l);
        lumHist[bin] += 1;
        innerTotal += 1;
        if (c >= 48 && l >= 55) colorfulInner += 1;
      }
    }

    if (innerTotal === 0) return true;
    const half = innerTotal >> 1;
    let acc = 0;
    let medianBg = 32;
    for (let v = 0; v < 256; v += 1) {
      acc += lumHist[v];
      if (acc >= half) {
        medianBg = v;
        break;
      }
    }

    if (medianBg > 78 || colorfulInner / innerTotal >= 0.28) {
      return false;
    }

    // 2. Verify bottom-bar structural chrome: horizontal grey top bevel edge OR bottom green EXP bar
    const bevelEndY = Math.min(capH - 3, padTop + Math.floor(srcH * 0.38));
    let hasTopBevel = false;
    for (let y = 0; y <= bevelEndY; y += 1) {
      let edgeHits = 0;
      let samples = 0;
      for (let x = 0; x < srcW; x += xStep) {
        samples += 1;
        const l = pxLum(x, y);
        const c = pxChroma(x, y);
        const lBelow = pxLum(x, y + 2);
        if (c <= 34 && l - lBelow >= 10 && l >= medianBg + 10) {
          edgeHits += 1;
        }
      }
      if (samples >= 6 && edgeHits / samples >= 0.52) {
        hasTopBevel = true;
        break;
      }
    }
    if (hasTopBevel) return true;

    // Fallback chrome check: bright green horizontal EXP bar just below the cell
    const greenStartY = Math.min(capH - 1, padTop + Math.floor(srcH * 0.6));
    for (let y = greenStartY; y < capH; y += 1) {
      let greenHits = 0;
      let samples = 0;
      for (let x = 0; x < srcW; x += xStep) {
        samples += 1;
        const i = (y * srcW + x) * 4;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        if (g >= 120 && g - r >= 35 && g - b >= 35) greenHits += 1;
      }
      if (samples >= 6 && greenHits / samples >= 0.40) {
        return true;
      }
    }

    return false;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Occlusion guard for the top-left L2 character level badge.
 * Expands slightly around the inner digit crop to check whether at least 3 of the 4 ornate golden
 * corner brackets are still visible. Only applies to standard top-left placements.
 */
function isLevelBadgeFrameVisible(
  source: CanvasImageSource,
  naturalW: number,
  naturalH: number,
  rect: NormalizedRect,
): boolean {
  if (rect.x > 0.35 || rect.y > 0.30) return true;

  const srcX = Math.max(0, Math.round(rect.x * naturalW));
  const srcY = Math.max(0, Math.round(rect.y * naturalH));
  const srcW = Math.max(6, Math.min(naturalW - srcX, Math.round(rect.w * naturalW)));
  const srcH = Math.max(6, Math.min(naturalH - srcY, Math.round(rect.h * naturalH)));

  const padX = Math.max(5, Math.round(srcW * 0.38));
  const padY = Math.max(5, Math.round(srcH * 0.40));
  const bx0 = Math.max(0, srcX - padX);
  const by0 = Math.max(0, srcY - padY);
  const bx1 = Math.min(naturalW, srcX + srcW + padX);
  const by1 = Math.min(naturalH, srcY + srcH + padY);
  const bw = Math.max(12, bx1 - bx0);
  const bh = Math.max(12, by1 - by0);

  const canvas = document.createElement('canvas');
  canvas.width = bw;
  canvas.height = bh;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return true;
    ctx.drawImage(source, bx0, by0, bw, bh, 0, 0, bw, bh);
    const { data } = ctx.getImageData(0, 0, bw, bh);

    const cw = Math.max(4, Math.round(bw * 0.38));
    const ch = Math.max(4, Math.round(bh * 0.38));
    const corners: [number, number][] = [
      [0, 0],
      [bw - cw, 0],
      [0, bh - ch],
      [bw - cw, bh - ch],
    ];
    const minGoldPerCorner = bw < 24 ? 2 : 3;
    let goldCorners = 0;

    for (const [cx0, cy0] of corners) {
      let goldPx = 0;
      for (let y = cy0; y < cy0 + ch; y += 1) {
        for (let x = cx0; x < cx0 + cw; x += 1) {
          const i = (y * bw + x) * 4;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          if (r >= 115 && g >= 85 && r - b >= 32 && g - b >= 18) {
            goldPx += 1;
          }
        }
      }
      if (goldPx >= minGoldPerCorner) goldCorners += 1;
    }

    return goldCorners >= 3;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Occlusion guard for L2 Soulshot/Spiritshot quick-slots.
 * Checks for the invariant 3-layer metallic bronze/grey square slot frame (bright metallic rim
 * flanked by dark outline pixels) around the 4 sides of the slot. If an in-game window (inventory,
 * map, NPC dialog, settings) covers the shot bar, returns false so we keep the last known shot state
 * instead of firing false "Нет зарядов" alerts.
 */
function isShotSlotFrameVisible(
  source: CanvasImageSource,
  naturalW: number,
  naturalH: number,
  rect: NormalizedRect,
): boolean {
  if (!isRoughlySquareSlot(rect, naturalW, naturalH)) return true;

  const srcX = Math.max(0, Math.round(rect.x * naturalW));
  const srcY = Math.max(0, Math.round(rect.y * naturalH));
  const srcW = Math.max(12, Math.min(naturalW - srcX, Math.round(rect.w * naturalW)));
  const srcH = Math.max(12, Math.min(naturalH - srcY, Math.round(rect.h * naturalH)));

  const pad = 2;
  const bx0 = Math.max(0, srcX - pad);
  const by0 = Math.max(0, srcY - pad);
  const bx1 = Math.min(naturalW, srcX + srcW + pad);
  const by1 = Math.min(naturalH, srcY + srcH + pad);
  const bw = bx1 - bx0;
  const bh = by1 - by0;
  if (bw < 14 || bh < 14) return true;

  const canvas = document.createElement('canvas');
  canvas.width = bw;
  canvas.height = bh;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return true;
    ctx.drawImage(source, bx0, by0, bw, bh, 0, 0, bw, bh);
    const { data } = ctx.getImageData(0, 0, bw, bh);

    const isMetalRim = (x: number, y: number): boolean => {
      if (x < 0 || x >= bw || y < 0 || y >= bh) return false;
      const i = (y * bw + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      const mx = r >= g ? (r >= b ? r : b) : (g >= b ? g : b);
      const mn = r <= g ? (r <= b ? r : b) : (g <= b ? g : b);
      const ch = mx - mn;
      return l >= 68 && ch <= 75 && r >= b - 10;
    };
    const isDarkRim = (x: number, y: number): boolean => {
      if (x < 0 || x >= bw || y < 0 || y >= bh) return false;
      const i = (y * bw + x) * 4;
      const l = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      return l < 56;
    };

    const ox = srcX - bx0;
    const oy = srcY - by0;
    const xStart = ox + 2;
    const xEnd = ox + srcW - 2;
    const yStart = oy + 2;
    const yEnd = oy + srcH - 2;
    const xSpan = Math.max(1, xEnd - xStart);
    const ySpan = Math.max(1, yEnd - yStart);

    let topM = 0;
    let topD = 0;
    let botM = 0;
    let botD = 0;
    for (let x = xStart; x < xEnd; x += 1) {
      let fm = false;
      let fd = false;
      for (let dy = -1; dy <= 3; dy += 1) {
        if (!fm && isMetalRim(x, oy + dy)) fm = true;
        if (!fd && isDarkRim(x, oy + dy)) fd = true;
      }
      if (fm) topM += 1;
      if (fd) topD += 1;

      fm = false;
      fd = false;
      for (let dy = -3; dy <= 1; dy += 1) {
        if (!fm && isMetalRim(x, oy + srcH - 1 + dy)) fm = true;
        if (!fd && isDarkRim(x, oy + srcH - 1 + dy)) fd = true;
      }
      if (fm) botM += 1;
      if (fd) botD += 1;
    }

    let leftM = 0;
    let leftD = 0;
    let rightM = 0;
    let rightD = 0;
    for (let y = yStart; y < yEnd; y += 1) {
      let fm = false;
      let fd = false;
      for (let dx = -1; dx <= 3; dx += 1) {
        if (!fm && isMetalRim(ox + dx, y)) fm = true;
        if (!fd && isDarkRim(ox + dx, y)) fd = true;
      }
      if (fm) leftM += 1;
      if (fd) leftD += 1;

      fm = false;
      fd = false;
      for (let dx = -3; dx <= 1; dx += 1) {
        if (!fm && isMetalRim(ox + srcW - 1 + dx, y)) fm = true;
        if (!fd && isDarkRim(ox + srcW - 1 + dx, y)) fd = true;
      }
      if (fm) rightM += 1;
      if (fd) rightD += 1;
    }

    const metalRatios = [topM / xSpan, botM / xSpan, leftM / ySpan, rightM / ySpan];
    const darkRatios = [topD / xSpan, botD / xSpan, leftD / ySpan, rightD / ySpan];
    const metalEdges = metalRatios.filter((r) => r >= 0.58).length;
    const darkEdges = darkRatios.filter((r) => r >= 0.45).length;

    return metalEdges >= 3 && darkEdges >= 2;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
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
  | {
      key: string;
      kind: 'shot';
      png: string;
      fallbackPng: string;
      wide99Fallback: boolean;
      hasPlusCross: boolean;
      whitelist: string;
    }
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
      // Skip completely if an in-game window covers the slot's metallic frame (preserve last valid state).
      if (field === 'soulshots' || field === 'spiritshots') {
        if (!isShotSlotFrameVisible(drawSource, naturalW, naturalH, rect)) {
          presenceSamples[field] = 'occluded';
          continue;
        }
        const presence = analyzeShotSlotPresence(drawSource, naturalW, naturalH, rect);
        if (!presence.present) {
          presenceFields[field] = 0;
          presenceSamples[field] = 'absent_icon';
          presenceReadCount += 1;
          continue;
        }
        // Crop strictly inside the metallic slot border so left/bottom gold lines never leak into OCR
        const stackRect = subRect(rect, 0.10, 0.46, 0.80, 0.40);
        const warmPng = preprocessShotStackDigits(drawSource, naturalW, naturalH, stackRect);
        const stdPng = preprocessNumericZone(drawSource, naturalW, naturalH, stackRect);
        const geo = analyzeShot99PlusGeometry(drawSource, naturalW, naturalH, rect);
        // Fast high-confidence short-circuit: active chromatic icon + wide outlined 99+ + explicit "+" cross
        if (geo.hasWide99 && geo.hasPlusCross && presence.colorfulRatio >= 0.08) {
          presenceFields[field] = 1;
          presenceSamples[field] = 'geo_99+';
          presenceReadCount += 1;
          continue;
        }
        jobs.push({
          key: field,
          kind: 'shot',
          png: warmPng || stdPng,
          fallbackPng: stdPng,
          wide99Fallback: geo.hasWide99,
          hasPlusCross: geo.hasPlusCross,
          whitelist: WHITELIST_SHOT_STACK,
        });
        continue;
      }
      if (field === 'level') {
        if (!isLevelBadgeFrameVisible(drawSource, naturalW, naturalH, rect)) {
          presenceSamples[field] = 'occluded';
          continue;
        }
        const levelPng = preprocessLevelZone(drawSource, naturalW, naturalH, rect);
        const stdPng = preprocessNumericZone(drawSource, naturalW, naturalH, rect);
        const primaryPng = levelPng || stdPng;
        if (primaryPng) {
          jobs.push({
            key: field,
            kind: 'field',
            png: primaryPng,
            fallbackPng: stdPng && stdPng !== primaryPng ? stdPng : undefined,
            fallbackPsm: '8',
            whitelist: WHITELIST_LEVEL,
          });
        }
        continue;
      }
      const isHudBarField = field === 'adena' || field === 'coins' || field === 'expPercent';
      if (isHudBarField) {
        if (!isBottomHudBarVisible(drawSource, naturalW, naturalH, rect)) {
          presenceSamples[field] = 'occluded';
          continue;
        }
        const barPng = preprocessHudCurrencyZone(drawSource, naturalW, naturalH, rect, 'standard');
        const crispPng = preprocessHudCurrencyZone(drawSource, naturalW, naturalH, rect, 'crisp');
        const stdPng = preprocessNumericZone(drawSource, naturalW, naturalH, rect);
        const primaryPng = barPng || stdPng;
        const secondaryPng =
          crispPng && crispPng !== primaryPng
            ? crispPng
            : stdPng && stdPng !== primaryPng
              ? stdPng
              : undefined;
        if (primaryPng) {
          jobs.push({
            key: field,
            kind: 'field',
            png: primaryPng,
            fallbackPng: secondaryPng,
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
        const isCurrency = field === 'adena' || field === 'coins';
        let parsed = parseValueForField(field, text);
        const primaryCleanCurrency = isCurrency && isCleanCommaGroupedCurrency(text);
        // Re-verify with crisp secondary pass if primary failed OR produced malformed thousands grouping (e.g. comma read as "1")
        const shouldVerifyWithFallback =
          Boolean(job.fallbackPng) &&
          (parsed === null || (isCurrency && !primaryCleanCurrency));

        if (shouldVerifyWithFallback && job.fallbackPng) {
          const text2 = await recognizePngWithWhitelist(
            job.fallbackPng,
            job.whitelist,
            epoch,
            job.fallbackPsm ?? '7',
          );
          rawSamples[`${job.key}:fb`] = text2;
          const parsed2 = parseValueForField(field, text2);
          if (parsed2 !== null) {
            if (parsed === null || (isCurrency && isCleanCommaGroupedCurrency(text2))) {
              parsed = parsed2;
            }
          }
        }
        if (parsed !== null) {
          fields[field] = parsed;
          readCount += 1;
        }
      } else if (job.kind === 'shot') {
        const field = job.key as TrackerScanField;
        let parsed = parseOcrShotStack(text, job.hasPlusCross);
        if (
          !parsed.is99Plus &&
          !parsed.explicitLow &&
          job.fallbackPng &&
          job.fallbackPng !== job.png
        ) {
          const text2 = await recognizePngWithWhitelist(job.fallbackPng, job.whitelist, epoch, '8');
          rawSamples[`${job.key}:fb`] = text2;
          const parsed2 = parseOcrShotStack(text2, job.hasPlusCross);
          if (parsed2.is99Plus || parsed2.count !== null) {
            parsed = parsed2;
          }
        }
        // "Есть" (1) only for 99+ or numeric >= 99; explicit "< 99" => "Нет" (0).
        // If OCR clips "99+" to empty or a single digit while wide "99+" geometry is present, trust geometry.
        const isAtLeast99 = parsed.is99Plus
          ? true
          : parsed.explicitLow
            ? false
            : job.wide99Fallback || (job.hasPlusCross && parsed.count !== null && parsed.count >= 9);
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
