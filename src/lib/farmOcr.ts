import type {
  FarmItemEntry,
  FarmReportSnapshot,
  FarmSessionMode,
  NormalizedRect,
} from '../types';

type TesseractWorker = import('tesseract.js').Worker;

let cachedWorker: TesseractWorker | null = null;
let workerInitPromise: Promise<TesseractWorker> | null = null;
let workerEpoch = 0;
let workerCallCount = 0;
let lastPsm: 'block' | 'sparse' | null = null;
let recognizeQueue: Promise<unknown> = Promise.resolve();

// Tesseract WASM linear memory only grows; periodically recycling keeps RAM flat on long live sessions.
const WORKER_MAX_CALLS_BEFORE_RECYCLE = 16;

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
    // Minimal valid WebAssembly module containing a v128.const SIMD instruction
    const simdTest = new Uint8Array([
      0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10,
      1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
    ]);
    return WebAssembly.validate(simdTest);
  } catch {
    return false;
  }
}

async function createConfiguredWorker(): Promise<TesseractWorker> {
  const { createWorker } = await import('tesseract.js');
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : '';
  const ocrBase = `${origin}/ocr`;
  const coreFile = supportsWasmSimd()
    ? 'tesseract-core-simd-lstm.wasm.js'
    : 'tesseract-core-lstm.wasm.js';

  const worker = await createWorker('rus+eng', 1, {
    workerPath: `${ocrBase}/worker.min.js`,
    corePath: `${ocrBase}/${coreFile}`,
    langPath: ocrBase,
    gzip: true,
    workerBlobURL: false,
    cacheMethod: 'none',
  });

  await worker.setParameters({
    preserve_interword_spaces: '1',
    tessedit_pageseg_mode: '6' as never,
  });

  return worker;
}

export async function getFarmOcrWorker(expectedEpoch = workerEpoch): Promise<TesseractWorker> {
  if (expectedEpoch !== workerEpoch) {
    throw new Error('OCR worker terminated');
  }
  if (cachedWorker) return cachedWorker;
  if (workerInitPromise) return workerInitPromise;

  const initEpoch = expectedEpoch;
  const promise = createConfiguredWorker();
  workerInitPromise = promise;

  try {
    const worker = await promise;
    // If terminateFarmOcrWorker() ran while initializing, destroy this worker instead of leaking it
    if (initEpoch !== workerEpoch) {
      await worker.terminate().catch(() => undefined);
      throw new Error('OCR worker terminated');
    }
    cachedWorker = worker;
    workerCallCount = 0;
    lastPsm = 'block';
    return worker;
  } catch (err) {
    if (workerInitPromise === promise) {
      workerInitPromise = null;
      cachedWorker = null;
      lastPsm = null;
    }
    throw err;
  }
}

export async function terminateFarmOcrWorker(): Promise<void> {
  workerEpoch += 1;
  const pending = workerInitPromise;
  const worker = cachedWorker;
  cachedWorker = null;
  workerInitPromise = null;
  workerCallCount = 0;
  lastPsm = null;
  recognizeQueue = Promise.resolve();
  try {
    if (worker) {
      await worker.terminate();
    } else if (pending) {
      const resolved = await pending.catch(() => null);
      if (resolved) await resolved.terminate();
    }
  } catch {
    // Ignore teardown errors
  }
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'sync';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Не удалось декодировать кадр окна.'));
    img.src = dataUrl;
  });
}

function releaseImage(img: HTMLImageElement): void {
  img.onload = null;
  img.onerror = null;
  img.src = '';
}

interface IconColumnBounds {
  iconStartX: number;
  iconEndX: number;
  maskEndX: number;
}

function detectIconColumnBounds(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  scale: number,
): IconColumnBounds | null {
  const maxScanX = Math.floor(width * 0.42);
  const maxStartX = Math.floor(width * 0.22);
  const minIconW = Math.max(12, Math.round(16 * scale));
  const maxIconW = Math.min(maxScanX, Math.round(54 * scale));
  if (width < 80 || height < 24 || maxScanX <= minIconW + 4) return null;

  const density = new Float32Array(maxScanX);
  for (let x = 0; x < maxScanX; x += 1) {
    let bright = 0;
    for (let y = 0; y < height; y += 1) {
      const p = (y * width + x) * 4;
      const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
      if (lum > 85) bright += 1;
    }
    density[x] = bright / height;
  }

  let startX = -1;
  for (let x = 0; x < maxStartX; x += 1) {
    if (density[x] >= 0.08) {
      startX = x;
      break;
    }
  }
  if (startX < 0) return null;

  // Locate a clean vertical empty gap right after the square item icons (typically 4-8px wide)
  for (let gapStart = startX + minIconW; gapStart < Math.min(maxScanX - 4, startX + maxIconW); gapStart += 1) {
    if (density[gapStart] > 0.025) continue;
    let gapEnd = gapStart;
    while (gapEnd < maxScanX && density[gapEnd] <= 0.025) {
      gapEnd += 1;
    }
    if (gapEnd - gapStart < Math.max(3, Math.round(2.5 * scale))) {
      gapStart = gapEnd;
      continue;
    }
    let iconSum = 0;
    for (let x = startX; x < gapStart; x += 1) iconSum += density[x];
    const iconAvg = iconSum / (gapStart - startX);
    if (iconAvg < 0.22) return null;

    // Confirm real item text actually appears right after the gap
    let textFound = false;
    for (let x = gapEnd; x < Math.min(maxScanX, gapEnd + Math.round(22 * scale)); x += 1) {
      if (density[x] >= 0.04) {
        textFound = true;
        break;
      }
    }
    if (textFound) {
      return {
        iconStartX: startX,
        iconEndX: gapStart,
        maskEndX: Math.max(0, gapEnd - 1),
      };
    }
    gapStart = gapEnd;
  }
  return null;
}

/**
 * Expands the items crop slightly left so the 32x32 L2 icon column is included
 * for thumbnail extraction while still staying safely away from neighboring windows.
 */
export function expandItemsRectForIcons(rect: NormalizedRect): NormalizedRect {
  const padLeft = Math.min(rect.x, 0.026);
  const nextX = rect.x - padLeft;
  const nextW = Math.min(1 - nextX, rect.w + padLeft);
  return {
    x: Number(nextX.toFixed(4)),
    y: rect.y,
    w: Number(nextW.toFixed(4)),
    h: rect.h,
  };
}

function cropRowIconDataUrl(
  colorCanvas: HTMLCanvasElement,
  bounds: IconColumnBounds,
  y0: number,
  y1: number,
): string | undefined {
  const iconW = bounds.iconEndX - bounds.iconStartX;
  const side = Math.max(18, Math.min(56, Math.round(iconW)));
  const centerY = (y0 + y1) / 2;
  const cropX = Math.max(0, Math.min(colorCanvas.width - side, Math.round(bounds.iconStartX)));
  const cropY = Math.max(0, Math.min(colorCanvas.height - side, Math.round(centerY - side / 2)));

  const out = document.createElement('canvas');
  out.width = 32;
  out.height = 32;
  try {
    const ctx = out.getContext('2d');
    if (!ctx) return undefined;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(colorCanvas, cropX, cropY, side, side, 0, 0, 32, 32);
    const webp = out.toDataURL('image/webp', 0.85);
    if (webp.startsWith('data:image/webp;') && webp.length <= 16000) return webp;
    const png = out.toDataURL('image/png');
    return png.length <= 16000 ? png : undefined;
  } catch {
    return undefined;
  } finally {
    out.width = 0;
    out.height = 0;
  }
}

function estimateMedianLuminance(data: Uint8ClampedArray): number {
  const hist = new Uint32Array(256);
  const step = Math.max(4, Math.floor(data.length / 16000) * 4);
  let total = 0;
  for (let i = 0; i < data.length; i += step) {
    const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    hist[lum <= 0 ? 0 : lum >= 255 ? 255 : lum] += 1;
    total += 1;
  }
  if (total === 0) return 128;
  const target = total >> 1;
  let acc = 0;
  for (let v = 0; v < 256; v += 1) {
    acc += hist[v];
    if (acc >= target) return v;
  }
  return 128;
}

interface PreprocessOptions {
  invertDarkBg?: boolean;
  contrastBoost?: number;
  trimLeadingIconColumn?: boolean;
  /** Tune scaling & adaptive contrast for L2's small 8px "Опыт / 1,198,043 Exp" report text. */
  reportPass?: 'primary' | 'strong';
}

function preprocessSourceRect(
  source: CanvasImageSource,
  naturalWidth: number,
  naturalHeight: number,
  rect: NormalizedRect | null,
  options?: PreprocessOptions,
): string {
  const safeRect = rect ?? { x: 0, y: 0, w: 1, h: 1 };
  const srcX = Math.max(0, Math.round(safeRect.x * naturalWidth));
  const srcY = Math.max(0, Math.round(safeRect.y * naturalHeight));
  const srcW = Math.max(10, Math.min(naturalWidth - srcX, Math.round(safeRect.w * naturalWidth)));
  const srcH = Math.max(10, Math.min(naturalHeight - srcY, Math.round(safeRect.h * naturalHeight)));

  const isReport = Boolean(options?.reportPass);
  // Report panel's "Опыт" / "1,198,043 Exp" is ~8px tall; 3x upscale puts it right in LSTM's sweet spot.
  const baseScale = isReport
    ? srcW < 340
      ? 3
      : srcW < 600
        ? 2
        : 1.25
    : srcW < 300
      ? 2
      : srcW < 600
        ? 1.5
        : 1;
  const maxSide = isReport ? 1400 : 1200;
  const maxDimScale = Math.min(1, maxSide / Math.max(srcW * baseScale, srcH * baseScale));
  const scale = Math.max(0.5, baseScale * maxDimScale);
  const dstW = Math.max(10, Math.round(srcW * scale));
  const dstH = Math.max(10, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = dstW;
  canvas.height = dstH;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return '';

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, srcX, srcY, srcW, srcH, 0, 0, dstW, dstH);

    const imageData = ctx.getImageData(0, 0, dstW, dstH);
    const data = imageData.data;
    const invert = options?.invertDarkBg ?? true;

    // Mask out L2's left item-icon column before inversion so icons aren't read as leading glyphs
    const iconCutX = options?.trimLeadingIconColumn
      ? (detectIconColumnBounds(data, dstW, dstH, scale)?.maskEndX ?? 0)
      : 0;

    // Median luminance accurately captures the flat dark-brown L2 panel background
    const medianBgLum = estimateMedianLuminance(data);
    const shouldInvert = invert && medianBgLum < 130;

    let pivot = 145;
    let contrast = options?.contrastBoost ?? 1.55;
    if (options?.reportPass && shouldInvert) {
      const bgInv = 255 - medianBgLum;
      if (options.reportPass === 'strong') {
        pivot = Math.max(95, Math.min(205, bgInv - 40));
        contrast = 2.8;
      } else {
        pivot = Math.max(90, Math.min(195, bgInv - 58));
        contrast = 2.25;
      }
    } else if (options?.reportPass) {
      pivot = options.reportPass === 'strong' ? 165 : 150;
      contrast = options.reportPass === 'strong' ? 2.4 : 2.0;
    }

    for (let y = 0; y < dstH; y += 1) {
      const rowOff = y * dstW * 4;
      for (let x = 0; x < dstW; x += 1) {
        const i = rowOff + x * 4;
        if (x < iconCutX) {
          data[i] = 255;
          data[i + 1] = 255;
          data[i + 2] = 255;
          data[i + 3] = 255;
          continue;
        }
        let lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        if (shouldInvert) {
          lum = 255 - lum;
        }
        lum = (lum - pivot) * contrast + pivot;
        const clamped = lum <= 0 ? 0 : lum >= 255 ? 255 : Math.round(lum);
        data[i] = clamped;
        data[i + 1] = clamped;
        data[i + 2] = clamped;
        data[i + 3] = 255;
      }
    }

    ctx.putImageData(imageData, 0, 0);
    return canvas.toDataURL('image/png');
  } finally {
    // Explicitly free Chromium's GPU/Skia canvas backing store immediately
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Crops a normalized region from a PNG screenshot, upscales it for crisp glyphs,
 * and converts light/gold UI text on dark Lineage 2 backgrounds into dark text
 * on a white background so Tesseract reads it far more accurately.
 */
export async function preprocessRegionForOcr(
  dataUrl: string,
  rect: NormalizedRect | null,
  options?: { invertDarkBg?: boolean; contrastBoost?: number; trimLeadingIconColumn?: boolean },
): Promise<string> {
  const img = await loadImage(dataUrl);
  try {
    return preprocessSourceRect(img, img.naturalWidth, img.naturalHeight, rect, options);
  } finally {
    releaseImage(img);
  }
}

function enqueueOcrTask<T>(task: (epoch: number) => Promise<T>): Promise<T> {
  const callEpoch = workerEpoch;
  const run = async (): Promise<T> => {
    if (callEpoch !== workerEpoch) {
      throw new Error('OCR worker terminated');
    }
    return task(callEpoch);
  };
  const next = recognizeQueue.then(run, run);
  recognizeQueue = next.catch(() => undefined);
  return next;
}

async function recognizePreparedPng(
  preparedPng: string,
  psm: 'block' | 'sparse',
  callEpoch: number,
): Promise<string> {
  if (!preparedPng || callEpoch !== workerEpoch) return '';

  if (cachedWorker && workerCallCount >= WORKER_MAX_CALLS_BEFORE_RECYCLE) {
    const old = cachedWorker;
    cachedWorker = null;
    workerInitPromise = null;
    workerCallCount = 0;
    lastPsm = null;
    await old.terminate().catch(() => undefined);
  }

  const worker = await getFarmOcrWorker(callEpoch);
  if (callEpoch !== workerEpoch) return '';

  if (lastPsm !== psm) {
    await worker.setParameters({
      tessedit_pageseg_mode: (psm === 'sparse' ? '11' : '6') as never,
    });
    lastPsm = psm;
  }

  workerCallCount += 1;
  const res = await worker.recognize(preparedPng, {}, TEXT_ONLY_OUTPUT);
  if (callEpoch !== workerEpoch) return '';
  return res?.data?.text ?? '';
}

export async function recognizeRegionText(
  dataUrl: string,
  rect: NormalizedRect | null,
  psm: 'block' | 'sparse' = 'block',
  options?: { trimLeadingIconColumn?: boolean },
): Promise<string> {
  return enqueueOcrTask(async (epoch) => {
    const prepared = await preprocessRegionForOcr(dataUrl, rect, options);
    if (!prepared) return '';
    return recognizePreparedPng(prepared, psm, epoch);
  });
}

interface PreparedItemsCapture {
  ocrPng: string;
  colorCanvas: HTMLCanvasElement;
  iconBounds: IconColumnBounds | null;
}

function prepareItemsCapture(
  source: CanvasImageSource,
  naturalWidth: number,
  naturalHeight: number,
  rect: NormalizedRect | null,
): PreparedItemsCapture | null {
  const safeRect = rect ?? { x: 0, y: 0, w: 1, h: 1 };
  const srcX = Math.max(0, Math.round(safeRect.x * naturalWidth));
  const srcY = Math.max(0, Math.round(safeRect.y * naturalHeight));
  const srcW = Math.max(10, Math.min(naturalWidth - srcX, Math.round(safeRect.w * naturalWidth)));
  const srcH = Math.max(10, Math.min(naturalHeight - srcY, Math.round(safeRect.h * naturalHeight)));

  const baseScale = srcW < 300 ? 2 : srcW < 600 ? 1.5 : 1;
  const maxDimScale = Math.min(1, 1200 / Math.max(srcW * baseScale, srcH * baseScale));
  const scale = Math.max(0.5, baseScale * maxDimScale);
  const dstW = Math.max(10, Math.round(srcW * scale));
  const dstH = Math.max(10, Math.round(srcH * scale));

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = dstW;
  colorCanvas.height = dstH;
  const colorCtx = colorCanvas.getContext('2d', { willReadFrequently: true });
  if (!colorCtx) {
    colorCanvas.width = 0;
    colorCanvas.height = 0;
    return null;
  }
  colorCtx.imageSmoothingEnabled = true;
  colorCtx.imageSmoothingQuality = 'high';
  colorCtx.drawImage(source, srcX, srcY, srcW, srcH, 0, 0, dstW, dstH);

  const imageData = colorCtx.getImageData(0, 0, dstW, dstH);
  const data = imageData.data;
  const iconBounds = detectIconColumnBounds(data, dstW, dstH, scale);
  const iconCutX = iconBounds?.maskEndX ?? 0;

  let lumSum = 0;
  const sampleStep = Math.max(4, Math.floor(data.length / 8000) * 4);
  let samples = 0;
  for (let i = 0; i < data.length; i += sampleStep) {
    lumSum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    samples += 1;
  }
  const shouldInvert = samples > 0 && lumSum / samples < 130;

  const ocrCanvas = document.createElement('canvas');
  ocrCanvas.width = dstW;
  ocrCanvas.height = dstH;
  let ocrPng = '';
  try {
    const ocrCtx = ocrCanvas.getContext('2d');
    if (!ocrCtx) return null;
    for (let y = 0; y < dstH; y += 1) {
      const rowOff = y * dstW * 4;
      for (let x = 0; x < dstW; x += 1) {
        const i = rowOff + x * 4;
        if (x < iconCutX) {
          data[i] = 255;
          data[i + 1] = 255;
          data[i + 2] = 255;
          data[i + 3] = 255;
          continue;
        }
        let lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        if (shouldInvert) lum = 255 - lum;
        // Slightly higher pivot & contrast keep thin Cyrillic strokes sharp on dark L2 panels
        lum = (lum - 172) * 1.85 + 172;
        const clamped = lum <= 0 ? 0 : lum >= 255 ? 255 : Math.round(lum);
        data[i] = clamped;
        data[i + 1] = clamped;
        data[i + 2] = clamped;
        data[i + 3] = 255;
      }
    }
    ocrCtx.putImageData(imageData, 0, 0);
    ocrPng = ocrCanvas.toDataURL('image/png');
  } finally {
    ocrCanvas.width = 0;
    ocrCanvas.height = 0;
  }

  return { ocrPng, colorCanvas, iconBounds };
}

function releaseItemsCapture(capture: PreparedItemsCapture | null): void {
  if (!capture) return;
  capture.colorCanvas.width = 0;
  capture.colorCanvas.height = 0;
}

async function recognizeItemsCaptureWithIcons(
  capture: PreparedItemsCapture | null,
  epoch: number,
): Promise<FarmItemEntry[]> {
  if (!capture || !capture.ocrPng || epoch !== workerEpoch) {
    releaseItemsCapture(capture);
    return [];
  }
  try {
    if (cachedWorker && workerCallCount >= WORKER_MAX_CALLS_BEFORE_RECYCLE) {
      const old = cachedWorker;
      cachedWorker = null;
      workerInitPromise = null;
      workerCallCount = 0;
      lastPsm = null;
      await old.terminate().catch(() => undefined);
    }
    const worker = await getFarmOcrWorker(epoch);
    if (epoch !== workerEpoch) return [];
    if (lastPsm !== 'block') {
      await worker.setParameters({ tessedit_pageseg_mode: '6' as never });
      lastPsm = 'block';
    }
    workerCallCount += 1;
    // Only request layout blocks on the tiny cropped items box so we can align 32x32 icons per row
    const res = await worker.recognize(capture.ocrPng, {}, { ...TEXT_ONLY_OUTPUT, blocks: true });
    if (epoch !== workerEpoch) return [];

    const ocrLines = extractOcrLines(res);
    const items: FarmItemEntry[] = [];
    for (const line of ocrLines) {
      const parsed = parseItemLine(line.text);
      if (!parsed) continue;
      const iconDataUrl = capture.iconBounds
        ? cropRowIconDataUrl(capture.colorCanvas, capture.iconBounds, line.y0, line.y1)
        : undefined;
      items.push(iconDataUrl ? { ...parsed, iconDataUrl } : parsed);
    }

    if (items.length > 0) {
      return mergeFarmItems([], items);
    }
    return parseItemsTableText(res?.data?.text ?? '');
  } finally {
    releaseItemsCapture(capture);
  }
}

export async function recognizeItemsWithIconsFromDataUrl(
  dataUrl: string,
  rect: NormalizedRect | null = null,
): Promise<FarmItemEntry[]> {
  const img = await loadImage(dataUrl);
  let capture: PreparedItemsCapture | null = null;
  try {
    capture = prepareItemsCapture(img, img.naturalWidth, img.naturalHeight, rect);
  } finally {
    releaseImage(img);
  }
  return enqueueOcrTask((epoch) => recognizeItemsCaptureWithIcons(capture, epoch));
}

function mergeReportOcrTexts(primaryText: string, secondaryText: string): string {
  const p1 = parseGameReportText(primaryText);
  const p2 = parseGameReportText(secondaryText);
  const exp = p1.exp ?? p2.exp;
  const adena = p1.adena ?? p2.adena;
  const trophies = p1.trophiesCount ?? p2.trophiesCount;
  const mins = p1.playTimeMinutes ?? p2.playTimeMinutes;
  const out: string[] = [];
  if (exp !== null) out.push(`Опыт\n${exp} Exp`);
  if (adena !== null) out.push(`Адены\n${adena} аден`);
  if (trophies !== null) out.push(`Трофеи\n${trophies} шт.`);
  if (mins !== null) out.push(`Общее время в игре\n${mins} мин.`);
  return out.length > 0 ? out.join('\n') : primaryText;
}

async function recognizeReportWithFallback(
  primaryPng: string,
  strongPng: string,
  epoch: number,
): Promise<string> {
  if (!primaryPng) return '';
  const text1 = await recognizePreparedPng(primaryPng, 'block', epoch);
  if (epoch !== workerEpoch) return '';
  if (parseGameReportText(text1).exp !== null || !strongPng) {
    return text1;
  }
  const text2 = await recognizePreparedPng(strongPng, 'block', epoch);
  if (epoch !== workerEpoch) return text1;
  return mergeReportOcrTexts(text1, text2);
}

export async function recognizeReportTextFromDataUrl(
  dataUrl: string,
  rect: NormalizedRect | null = null,
): Promise<string> {
  const img = await loadImage(dataUrl);
  let primaryPng = '';
  let strongPng = '';
  try {
    primaryPng = preprocessSourceRect(img, img.naturalWidth, img.naturalHeight, rect, {
      reportPass: 'primary',
    });
    strongPng = preprocessSourceRect(img, img.naturalWidth, img.naturalHeight, rect, {
      reportPass: 'strong',
    });
  } finally {
    releaseImage(img);
  }
  return enqueueOcrTask((epoch) => recognizeReportWithFallback(primaryPng, strongPng, epoch));
}

export async function recognizeRegionsFromVideo(
  video: HTMLVideoElement,
  rects: { reportRect?: NormalizedRect | null; itemsRect?: NormalizedRect | null },
  options?: { skipReport?: boolean },
): Promise<{ reportText: string; items: FarmItemEntry[] }> {
  const naturalW = video.videoWidth;
  const naturalH = video.videoHeight;
  if (naturalW < 20 || naturalH < 20) {
    return { reportText: '', items: [] };
  }

  // Snapshot the tiny regions synchronously before awaiting OCR so the frame stays consistent
  const shouldReadReport = !options?.skipReport && Boolean(rects.reportRect);
  const reportPrimaryPng = shouldReadReport
    ? preprocessSourceRect(video, naturalW, naturalH, rects.reportRect!, { reportPass: 'primary' })
    : '';
  const reportStrongPng = shouldReadReport
    ? preprocessSourceRect(video, naturalW, naturalH, rects.reportRect!, { reportPass: 'strong' })
    : '';
  const itemsCapture = rects.itemsRect
    ? prepareItemsCapture(video, naturalW, naturalH, expandItemsRectForIcons(rects.itemsRect))
    : null;

  return enqueueOcrTask(async (epoch) => {
    const reportText = reportPrimaryPng
      ? await recognizeReportWithFallback(reportPrimaryPng, reportStrongPng, epoch)
      : '';
    const items = await recognizeItemsCaptureWithIcons(itemsCapture, epoch);
    return { reportText, items };
  });
}

export async function recognizeRegionsFromDataUrl(
  dataUrl: string,
  rects: { reportRect?: NormalizedRect | null; itemsRect?: NormalizedRect | null },
  options?: { skipReport?: boolean },
): Promise<{ reportText: string; items: FarmItemEntry[] }> {
  const img = await loadImage(dataUrl);
  let reportPrimaryPng = '';
  let reportStrongPng = '';
  let itemsCapture: PreparedItemsCapture | null = null;
  try {
    if (!options?.skipReport && rects.reportRect) {
      reportPrimaryPng = preprocessSourceRect(
        img,
        img.naturalWidth,
        img.naturalHeight,
        rects.reportRect,
        { reportPass: 'primary' },
      );
      reportStrongPng = preprocessSourceRect(
        img,
        img.naturalWidth,
        img.naturalHeight,
        rects.reportRect,
        { reportPass: 'strong' },
      );
    }
    if (rects.itemsRect) {
      itemsCapture = prepareItemsCapture(
        img,
        img.naturalWidth,
        img.naturalHeight,
        expandItemsRectForIcons(rects.itemsRect),
      );
    }
  } finally {
    releaseImage(img);
  }

  return enqueueOcrTask(async (epoch) => {
    const reportText = reportPrimaryPng
      ? await recognizeReportWithFallback(reportPrimaryPng, reportStrongPng, epoch)
      : '';
    const items = await recognizeItemsCaptureWithIcons(itemsCapture, epoch);
    return { reportText, items };
  });
}

export interface OcrLineCandidate {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface DetectedFarmZones {
  foundReport: boolean;
  foundItems: boolean;
  reportRect: NormalizedRect | null;
  itemsRect: NormalizedRect | null;
}

const CHAT_NOISE_RE =
  /(?:получено|купил|куплю|продам|\bwts\b|\bwtb\b|(?:^|[^\p{L}])лф(?:$|[^\p{L}])|ищу|эффект|наносит|критическ|урон)/iu;

type ReportAnchorKind =
  | 'title'
  | 'reportWord'
  | 'chars'
  | 'exp'
  | 'adena'
  | 'trophies'
  | 'playTime'
  | 'resetBtn';

interface MatchedReportAnchor {
  kind: ReportAnchorKind;
  weight: number;
  line: OcrLineCandidate;
  cx: number;
  cy: number;
}

function normalizeAnchorText(raw: string): string {
  return raw.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
}

function classifyReportLine(norm: string): { kind: ReportAnchorKind; weight: number } | null {
  if (!norm || norm.length > 48 || CHAT_NOISE_RE.test(norm)) return null;
  if (/игров[\p{L}]*\s*отч[её]т|[\p{L}]{3,}ой\s+отч[её]т|game\s*report/iu.test(norm)) {
    return { kind: 'title', weight: 4.5 };
  }
  if (/(?:общ[\p{L}]*\s*врем|врем[\p{L}]*\s*в\s*игр|total\s*time)/iu.test(norm)) {
    return { kind: 'playTime', weight: 3.2 };
  }
  if (/(?:^|[^\p{L}])в\s*игре(?:$|[^\p{L}])/iu.test(norm)) {
    return { kind: 'playTime', weight: 1.8 };
  }
  if (/(?:^|[^\p{L}])(?:сброс|с6рос|c6poc|reset)(?:$|[^\p{L}])/iu.test(norm)) {
    return { kind: 'resetBtn', weight: 2.6 };
  }
  if (/(?:^|[^\p{L}])(?:отч[её]т|report)(?:$|[^\p{L}])/iu.test(norm)) {
    return { kind: 'reportWord', weight: 2.2 };
  }
  if (/(?:^|[^\p{L}])(?:опыт|exp)(?:$|[^\p{L}])/iu.test(norm)) {
    return { kind: 'exp', weight: 2.2 };
  }
  if (/(?:^|[^\p{L}])(?:адены|адена|аден|адеч|adena)(?:$|[^\p{L}])/iu.test(norm)) {
    return { kind: 'adena', weight: 2.2 };
  }
  if (/трофе[йия]?|\btroph/iu.test(norm)) {
    return { kind: 'trophies', weight: 2.2 };
  }
  if (/^персонаж|^character/iu.test(norm)) {
    return { kind: 'chars', weight: 1.0 };
  }
  return null;
}

function clampRect(x0: number, y0: number, x1: number, y1: number): NormalizedRect | null {
  const cx0 = Math.max(0, Math.min(0.98, x0));
  const cy0 = Math.max(0, Math.min(0.98, y0));
  const cx1 = Math.max(cx0 + 0.02, Math.min(1, x1));
  const cy1 = Math.max(cy0 + 0.02, Math.min(1, y1));
  if (cx1 - cx0 < 0.03 || cy1 - cy0 < 0.03) return null;
  return {
    x: Number(cx0.toFixed(4)),
    y: Number(cy0.toFixed(4)),
    w: Number((cx1 - cx0).toFixed(4)),
    h: Number((cy1 - cy0).toFixed(4)),
  };
}

/**
 * Pure anchor-clustering detector that locates L2's "Игровой отчет" and optional
 * "Предмет / Кол-во" panels from normalized OCR line boxes anywhere on screen.
 */
export function detectZonesFromOcrLines(
  rawLines: OcrLineCandidate[],
  imgWidth: number,
  imgHeight: number,
): DetectedFarmZones {
  const safeW = Math.max(1, imgWidth);
  const safeH = Math.max(1, imgHeight);

  const lines: OcrLineCandidate[] = [];
  for (const l of rawLines) {
    const text = l.text.trim();
    if (!text) continue;
    const x0 = l.x0 / safeW;
    const y0 = l.y0 / safeH;
    const x1 = l.x1 / safeW;
    const y1 = l.y1 / safeH;
    if (x1 <= x0 || y1 <= y0) continue;
    lines.push({ text, x0, y0, x1, y1 });
  }

  // 1) Detect "Игровой отчет" via spatial anchor clustering (rejects chat text!)
  const reportAnchors: MatchedReportAnchor[] = [];
  for (const line of lines) {
    const norm = normalizeAnchorText(line.text);
    const match = classifyReportLine(norm);
    if (!match) continue;
    reportAnchors.push({
      kind: match.kind,
      weight: match.weight,
      line,
      cx: (line.x0 + line.x1) / 2,
      cy: (line.y0 + line.y1) / 2,
    });
  }

  let bestCluster: MatchedReportAnchor[] = [];
  let bestScore = 0;

  for (const seed of reportAnchors) {
    if (seed.kind === 'chars') continue;
    const cluster = reportAnchors.filter(
      (a) =>
        Math.abs(a.cx - seed.cx) <= 0.12 &&
        a.cy >= seed.cy - 0.20 &&
        a.cy <= seed.cy + 0.36,
    );
    const distinctKinds = new Set<ReportAnchorKind>();
    let score = 0;
    for (const item of cluster) {
      if (!distinctKinds.has(item.kind)) {
        distinctKinds.add(item.kind);
        score += item.weight;
      }
    }
    const hasStrongAnchor =
      distinctKinds.has('title') ||
      distinctKinds.has('playTime') ||
      distinctKinds.has('resetBtn');
    const bodyCount = ['exp', 'adena', 'trophies', 'playTime', 'resetBtn'].filter((k) =>
      distinctKinds.has(k as ReportAnchorKind),
    ).length;

    const isValid = (hasStrongAnchor && distinctKinds.size >= 2) || bodyCount >= 3;
    if (isValid && score > bestScore) {
      bestScore = score;
      bestCluster = cluster;
    }
  }

  let reportRect: NormalizedRect | null = null;
  if (bestCluster.length > 0) {
    const bodyOrTitle = bestCluster.filter((a) => a.kind !== 'chars');
    const refSet = bodyOrTitle.length > 0 ? bodyOrTitle : bestCluster;
    const heights = refSet.map((a) => a.line.y1 - a.line.y0).sort((a, b) => a - b);
    const lh = Math.max(0.01, Math.min(0.028, heights[Math.floor(heights.length / 2)] || 0.014));

    const minX = Math.min(...refSet.map((a) => a.line.x0));
    const maxX = Math.max(...refSet.map((a) => a.line.x1));
    const cx = (minX + maxX) / 2;

    const halfW = Math.max((maxX - minX) / 2 + 0.018, lh * 4.4, 0.056);
    const cappedHalfW = Math.min(0.13, halfW);

    const topItem = refSet.reduce((acc, cur) => (cur.line.y0 < acc.line.y0 ? cur : acc));
    const bottomItem = refSet.reduce((acc, cur) => (cur.line.y1 > acc.line.y1 ? cur : acc));

    const padTop = topItem.kind === 'title' || topItem.kind === 'reportWord' ? lh * 0.6 : lh * 1.8;
    const padBottom =
      bottomItem.kind === 'resetBtn'
        ? 0.004
        : bottomItem.kind === 'playTime'
          ? lh * 2.2
          : lh * 3.5;

    let y0 = topItem.line.y0 - padTop;
    let y1 = bottomItem.line.y1 + padBottom;
    // Ensure height covers full report stats even if only title + 1-2 lines were read
    if (y1 - y0 < Math.max(0.16, lh * 11)) {
      y1 = y0 + Math.max(0.16, lh * 11);
    }
    if (y1 - y0 > 0.45) {
      y1 = y0 + 0.45;
    }

    reportRect = clampRect(cx - cappedHalfW, y0, cx + cappedHalfW, y1);
  }

  // 2) Detect optional "Предмет / Кол-во" table (no error if missing!)
  let itemsRect: NormalizedRect | null = null;
  const itemHeaders = lines.filter((l) => {
    const n = normalizeAnchorText(l.text);
    return (
      !CHAT_NOISE_RE.test(n) &&
      /(?:^|[^\p{L}])(?:предмет|item)(?:$|[^\p{L}])/iu.test(n) &&
      n.length <= 28
    );
  });
  const qtyHeaders = lines.filter((l) => {
    const n = normalizeAnchorText(l.text);
    return (
      !CHAT_NOISE_RE.test(n) &&
      /(?:кол[\s—–-]*во|(?:^|[^\p{L}])(?:qty|count)(?:$|[^\p{L}]))/iu.test(n) &&
      n.length <= 20
    );
  });
  const closeButtons = lines.filter((l) => {
    const n = normalizeAnchorText(l.text);
    return !CHAT_NOISE_RE.test(n) && /^(?:закрыть|close)$/iu.test(n);
  });

  // Prefer a header line that contains both "предмет" and "кол-во", or a matched pair on the same Y band
  for (const ih of itemHeaders) {
    const n = normalizeAnchorText(ih.text);
    if (/(?:кол[\s-]*во|\bqty\b|\bcount\b)/.test(n)) {
      const span = Math.max(0.08, ih.x1 - ih.x0);
      const x0 = ih.x0 - 0.008;
      const x1 = ih.x1 + 0.015;
      const y0 = ih.y1 + 0.002;
      const tableCx = (x0 + x1) / 2;
      const closeMatch = closeButtons.find(
        (c) =>
          c.y0 > y0 + 0.06 &&
          c.y0 < y0 + 0.40 &&
          Math.abs((c.x0 + c.x1) / 2 - tableCx) <= 0.09,
      );
      const y1 = closeMatch ? closeMatch.y0 - 0.005 : y0 + Math.max(0.17, span * 1.45);
      itemsRect = clampRect(x0, y0, x1, y1);
      break;
    }

    const ihCy = (ih.y0 + ih.y1) / 2;
    const ihCx = (ih.x0 + ih.x1) / 2;
    const qtyMatch = qtyHeaders.find((q) => {
      const qCy = (q.y0 + q.y1) / 2;
      const qCx = (q.x0 + q.x1) / 2;
      return Math.abs(qCy - ihCy) <= 0.032 && qCx > ihCx + 0.025 && qCx - ihCx <= 0.25;
    });
    if (qtyMatch) {
      const lhNormX = Math.max(0.004, ((ih.y1 - ih.y0) * safeH) / safeW);
      // Position x0 right in the clean gap between the 32x32 item icons and item names
      const x0 = ih.x0 - lhNormX * 3.2;
      const x1 = qtyMatch.x1 + Math.max(0.012, (qtyMatch.x1 - x0) * 0.12);
      const y0 = Math.max(ih.y1, qtyMatch.y1) + 0.002;
      const tableCx = (x0 + x1) / 2;
      const closeMatch = closeButtons.find(
        (c) =>
          c.y0 > y0 + 0.06 &&
          c.y0 < y0 + 0.40 &&
          Math.abs((c.x0 + c.x1) / 2 - tableCx) <= 0.09,
      );
      const y1 = closeMatch ? closeMatch.y0 - 0.005 : y0 + Math.max(0.17, (x1 - x0) * 1.35);
      itemsRect = clampRect(x0, y0, x1, y1);
      break;
    }
  }

  // Fallback: single "предмет" header paired with a "закрыть" button below it
  if (!itemsRect) {
    for (const ih of itemHeaders) {
      const ihCx = (ih.x0 + ih.x1) / 2;
      const closeMatch = closeButtons.find(
        (c) =>
          c.y0 > ih.y1 + 0.06 &&
          c.y0 < ih.y1 + 0.40 &&
          Math.abs((c.x0 + c.x1) / 2 - ihCx) <= 0.10,
      );
      if (closeMatch) {
        const lhNormX = Math.max(0.004, ((ih.y1 - ih.y0) * safeH) / safeW);
        const closeCx = (closeMatch.x0 + closeMatch.x1) / 2;
        const halfW = Math.max(0.065, Math.abs(closeCx - ih.x0) + 0.035);
        // Clamp left edge just past the item icons (using aspect-corrected header line height)
        const x0 = Math.max(ih.x0 - lhNormX * 3.2, Math.min(ih.x0 - 0.01, closeCx - halfW));
        const x1 = closeCx + halfW;
        itemsRect = clampRect(x0, ih.y1 + 0.002, x1, closeMatch.y0 - 0.005);
        break;
      }
    }
  }

  return {
    foundReport: reportRect !== null,
    foundItems: itemsRect !== null,
    reportRect,
    itemsRect,
  };
}

const DETECT_OUTPUT = {
  ...TEXT_ONLY_OUTPUT,
  blocks: true,
} as const;

function renderInvertedGrayPng(
  invertedLuma: Uint8Array,
  width: number,
  height: number,
  center: number,
  contrast: number,
): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    const imageData = ctx.createImageData(width, height);
    const data = imageData.data;
    for (let i = 0, p = 0; i < invertedLuma.length; i += 1, p += 4) {
      const lum = (invertedLuma[i] - center) * contrast + center;
      const clamped = lum <= 0 ? 0 : lum >= 255 ? 255 : Math.round(lum);
      data[p] = clamped;
      data[p + 1] = clamped;
      data[p + 2] = clamped;
      data[p + 3] = 255;
    }
    ctx.putImageData(imageData, 0, 0);
    return canvas.toDataURL('image/png');
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function extractOcrLines(
  res: { data?: { blocks?: Array<{ paragraphs?: Array<{ lines?: Array<{ bbox?: { x0: number; y0: number; x1: number; y1: number }; text?: string }> }> }> | null } } | null | undefined,
): OcrLineCandidate[] {
  const lines: OcrLineCandidate[] = [];
  const blocks = res?.data?.blocks ?? [];
  for (const block of blocks) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        if (!line.bbox || !line.text) continue;
        lines.push({
          text: line.text,
          x0: line.bbox.x0,
          y0: line.bbox.y0,
          x1: line.bbox.x1,
          y1: line.bbox.y1,
        });
      }
    }
  }
  return lines;
}

export async function detectFarmReportZones(
  source: string | HTMLVideoElement,
): Promise<DetectedFarmZones> {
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

  if (naturalW < 100 || naturalH < 100) {
    if (img) releaseImage(img);
    return { foundReport: false, foundItems: false, reportRect: null, itemsRect: null };
  }

  // Keep 1080p frames pixel-crisp (1.0x), cap huge 2K/4K frames at 2200px, and gently upscale small windows
  // so Lineage 2's thin ~11px Cyrillic bitmap fonts stay legible for sparse full-frame OCR.
  const scale =
    naturalW < 1500
      ? Math.min(1.5, 1720 / naturalW)
      : naturalW > 2200
        ? 2200 / naturalW
        : 1;
  const dstW = Math.max(100, Math.round(naturalW * scale));
  const dstH = Math.max(100, Math.round(naturalH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = dstW;
  canvas.height = dstH;
  let invertedLuma: Uint8Array | null = null;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      return { foundReport: false, foundItems: false, reportRect: null, itemsRect: null };
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(drawSource, 0, 0, naturalW, naturalH, 0, 0, dstW, dstH);

    const imageData = ctx.getImageData(0, 0, dstW, dstH);
    const data = imageData.data;
    const gray = new Uint8Array(dstW * dstH);
    for (let i = 0, p = 0; i < gray.length; i += 1, p += 4) {
      gray[i] = Math.round(255 - (0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]));
    }
    invertedLuma = gray;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    if (img) releaseImage(img);
  }

  return enqueueOcrTask(async (epoch) => {
    try {
      if (!invertedLuma || epoch !== workerEpoch) {
        return { foundReport: false, foundItems: false, reportRect: null, itemsRect: null };
      }
      if (cachedWorker && workerCallCount >= WORKER_MAX_CALLS_BEFORE_RECYCLE) {
        const old = cachedWorker;
        cachedWorker = null;
        workerInitPromise = null;
        workerCallCount = 0;
        lastPsm = null;
        await old.terminate().catch(() => undefined);
      }

      const worker = await getFarmOcrWorker(epoch);
      if (epoch !== workerEpoch) {
        return { foundReport: false, foundItems: false, reportRect: null, itemsRect: null };
      }

      if (lastPsm !== 'sparse') {
        await worker.setParameters({ tessedit_pageseg_mode: '11' as never });
        lastPsm = 'sparse';
      }

      // Pass 1: tuned for dark brown L2 UI panels at native crisp resolution
      const pass1Png = renderInvertedGrayPng(invertedLuma, dstW, dstH, 165, 1.75);
      workerCallCount += 1;
      const res1 = await worker.recognize(pass1Png, {}, DETECT_OUTPUT);
      if (epoch !== workerEpoch) {
        return { foundReport: false, foundItems: false, reportRect: null, itemsRect: null };
      }
      const det1 = detectZonesFromOcrLines(extractOcrLines(res1), dstW, dstH);
      if (det1.foundReport) return det1;

      // Pass 2 fallback: stronger contrast threshold for dimmer text or semi-transparent panels over bright scenes
      const pass2Png = renderInvertedGrayPng(invertedLuma, dstW, dstH, 190, 2.1);
      workerCallCount += 1;
      const res2 = await worker.recognize(pass2Png, {}, DETECT_OUTPUT);
      if (epoch !== workerEpoch) {
        return { foundReport: false, foundItems: false, reportRect: null, itemsRect: null };
      }
      return detectZonesFromOcrLines(extractOcrLines(res2), dstW, dstH);
    } finally {
      invertedLuma = null;
    }
  });
}

function parseIntegerToken(raw: string): number | null {
  const fixed = raw
    .replace(/[OoОо]/g, '0')
    .replace(/[Il|]/g, '1')
    .replace(/[^\d]/g, '');
  if (!fixed) return null;
  const num = Number.parseInt(fixed, 10);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function normalizeDigitLookalikes(text: string): string {
  // Replace O/o/О/о -> 0 and I/l/| -> 1 only when adjacent to digits or numeric separators
  // so multi-digit numbers like "1,198,O43" aren't truncated to "1198".
  let s = text;
  for (let pass = 0; pass < 2; pass += 1) {
    s = s
      .replace(/(?<=[\d,.])[OoОо](?=[\d,.\s]|$)/g, '0')
      .replace(/(?<=^|[\s,.\d])[OoОо](?=[\d,.])/g, '0')
      .replace(/(?<=[\d,.])[Il|](?=[\d,.\s]|$)/g, '1')
      .replace(/(?<=^|[\s,.\d])[Il|](?=[\d,.])/g, '1');
  }
  return s;
}

function extractFirstNumber(text: string): number | null {
  const prepared = normalizeDigitLookalikes(text);
  const match = prepared.match(/\d[\d,.\s'’\u00A0]*\d|\d+/);
  if (!match) return null;
  return parseIntegerToken(match[0]);
}

const OTHER_REPORT_FIELD_RE =
  /(?:аден|адеч|adena|трофе|troph|шт\.?|pcs|общ[\p{L}]*\s*врем|врем[\p{L}]*\s*в\s*игр|мин\.?|сброс|с6рос|c6poc|reset|отч[её]т|персонаж)/iu;

const EXP_KEYWORD_RE =
  /(?:^|[^\p{L}])(?:[оo0]\s*[пnл][ыььийъ][тг]|ольг|[eе][xх][pр]|exp)(?:$|[^\p{L}])/iu;

const EXP_UNIT_RE =
  /\d[\d,.\s'’\u00A0OoОоIl|]*\s*(?:[eе][xх][pр]|ехр|еxp|exр|eхр|exr)(?:$|[^\p{L}])/iu;

const ADENA_KEYWORD_RE = /(?:^|[^\p{L}])(?:адены|адена|аден|адеч|adena)(?:$|[^\p{L}])/iu;
const ADENA_UNIT_RE = /[\d,.\sOoОоIl|]+\s*(?:аден|адеч|adena)/iu;

function findNumberAfterKeyword(
  lines: string[],
  keywordRe: RegExp,
  fallbackValueRe?: RegExp,
  options?: { allowPlainNumberAfterKeyword?: boolean },
): number | null {
  for (let i = 0; i < lines.length; i += 1) {
    if (!keywordRe.test(lines[i])) continue;
    // Check same line first (e.g. "Опыт 5,155,765 Exp")
    const sameLineMatch = lines[i].replace(keywordRe, ' ');
    const sameVal = extractFirstNumber(sameLineMatch);
    if (sameVal !== null) return sameVal;
    // Otherwise prefer the unit-confirmed line below (L2 centers label above value)
    if (fallbackValueRe) {
      for (let j = i + 1; j < Math.min(lines.length, i + 3); j += 1) {
        if (!fallbackValueRe.test(lines[j])) continue;
        const nextVal = extractFirstNumber(lines[j]);
        if (nextVal !== null) return nextVal;
      }
    }
    // If the trailing unit (e.g. "Exp") was misread as Cyrillic/garbled or dropped,
    // still accept the standalone number directly underneath the matched label line.
    if (options?.allowPlainNumberAfterKeyword ?? !fallbackValueRe) {
      for (let j = i + 1; j < Math.min(lines.length, i + 3); j += 1) {
        if (OTHER_REPORT_FIELD_RE.test(lines[j])) break;
        const nextVal = extractFirstNumber(lines[j]);
        if (nextVal !== null) return nextVal;
      }
    }
  }
  if (fallbackValueRe) {
    for (const line of lines) {
      if (fallbackValueRe.test(line)) {
        const val = extractFirstNumber(line);
        if (val !== null) return val;
      }
    }
  }
  return null;
}

export function parseGameReportText(rawText: string): {
  exp: number | null;
  adena: number | null;
  trophiesCount: number | null;
  playTimeMinutes: number | null;
} {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  let exp = findNumberAfterKeyword(lines, EXP_KEYWORD_RE, EXP_UNIT_RE, {
    allowPlainNumberAfterKeyword: true,
  });

  const adena = findNumberAfterKeyword(lines, ADENA_KEYWORD_RE, ADENA_UNIT_RE, {
    allowPlainNumberAfterKeyword: true,
  });

  // Positional fallback for L2's fixed report layout ("Опыт" / value is always right above "Адены")
  if (exp === null) {
    const adenaIdx = lines.findIndex((l) => ADENA_KEYWORD_RE.test(l) || ADENA_UNIT_RE.test(l));
    if (adenaIdx > 0) {
      for (let k = adenaIdx - 1; k >= Math.max(0, adenaIdx - 3); k -= 1) {
        const candidate = lines[k];
        if (OTHER_REPORT_FIELD_RE.test(candidate)) continue;
        // Require the line to be mostly numeric (optional short OCR tail for "Exp")
        const digitCount = (candidate.match(/\d/g) ?? []).length;
        if (digitCount === 0) continue;
        const letterCount = (candidate.replace(/exp|ехр/gi, '').match(/[\p{L}]/gu) ?? []).length;
        if (letterCount > 5) continue;
        const val = extractFirstNumber(candidate);
        if (val !== null) {
          exp = val;
          break;
        }
      }
    }
  }

  const trophiesCount = findNumberAfterKeyword(
    lines,
    /(?:трофе[йия]?|troph)/iu,
    /\d+\s*(?:шт|pcs)/iu,
    { allowPlainNumberAfterKeyword: true },
  );

  // Parse "0 д. 2 ч. 48 мин." or partial variants like "2 ч. 48 мин." / "48 мин."
  let playTimeMinutes: number | null = null;
  const joined = lines.join(' ');
  const fullTimeMatch = joined.match(
    /(?:(\d+)\s*д\.?\s*)?(?:(\d+)\s*ч\.?\s*)?(\d+)\s*мин/i,
  );
  if (fullTimeMatch) {
    const days = fullTimeMatch[1] ? Number.parseInt(fullTimeMatch[1], 10) : 0;
    const hours = fullTimeMatch[2] ? Number.parseInt(fullTimeMatch[2], 10) : 0;
    const mins = Number.parseInt(fullTimeMatch[3], 10);
    if (Number.isFinite(days) && Number.isFinite(hours) && Number.isFinite(mins)) {
      playTimeMinutes = days * 1440 + hours * 60 + mins;
    }
  }

  return { exp, adena, trophiesCount, playTimeMinutes };
}

const ITEMS_HEADER_NOISE_RE =
  /^(?:предметы?|кол[\s-]*во|количество|закрыть|item|qty|count|close|трофе[йия]?)$/i;

export function normalizeItemName(name: string): string {
  return name
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}\s+-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripItemIconArtifacts(rawName: string): string {
  let name = rawName
    .replace(/^[^\p{L}\p{N}+[]+/u, '')
    .replace(/[^\p{L}\p{N}\])+%]+$/u, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip stray leading glyphs left when OCR mistakes a 32x32 item icon for text (e.g. "я Перо Ангела",
  // "5 Черный Мифрил", "p= Теплый Зимний Шарф", "J Свиток...", "bi Свиток..."), while preserving "+6 ..."
  for (let pass = 0; pass < 3; pass += 1) {
    const next = name
      // Token containing punctuation/symbol (except valid "+N" enchantment prefix), e.g. "p= ", "o. ", "® "
      .replace(/^(?!\+\d+\s)(?:[^\s]*[=:'".,;*+~®©°™_<>\\/`!@#$%^&?]+[^\s]*)\s+(?=[\p{Lu}])/u, '')
      // Bare 1-2 digit icon artifact before a capitalized item name, e.g. "5 Черный Мифрил"
      .replace(/^\d{1,2}\s+(?=[\p{Lu}])/u, '')
      // Single lowercase Cyrillic letter before a capitalized word, e.g. "я Перо Ангела"
      .replace(/^[а-яё]\s+(?=[\p{Lu}])/u, '')
      // Short 1-2 char lowercase Latin token before a capitalized word, e.g. "bi Свиток..."
      .replace(/^[a-z]{1,2}\s+(?=[\p{Lu}])/u, '')
      // Single isolated Latin uppercase letter before a Cyrillic capitalized word, e.g. "J Свиток..."
      .replace(/^[A-Z]\s+(?=[А-ЯЁ])/u, '')
      .replace(/^[^\p{L}\p{N}+[]+/u, '')
      .trim();
    if (next === name) break;
    name = next;
  }
  return name;
}

function parseItemLine(rawLine: string): FarmItemEntry | null {
  const line = rawLine.replace(/[|¦•]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!line || ITEMS_HEADER_NOISE_RE.test(line)) return null;
  if (/предмет\s+кол/i.test(line) || /item\s+(?:qty|count)/i.test(line)) return null;

  // Match item name followed by trailing integer count (allow comma/space grouping)
  const match = line.match(/^(.*?)\s+(\d[\d,.\s'’\u00A0]*\d|\d+)\s*$/);
  if (!match) return null;

  const name = stripItemIconArtifacts(match[1]);
  if (name.length < 2 || ITEMS_HEADER_NOISE_RE.test(name)) return null;
  if (!/[\p{L}]/u.test(name)) return null;

  const count = parseIntegerToken(match[2]);
  if (count === null || count <= 0) return null;
  return { name, count };
}

export function parseItemsTableText(rawText: string): FarmItemEntry[] {
  const lines = rawText.split(/\r?\n/);
  const items: FarmItemEntry[] = [];
  for (const line of lines) {
    const parsed = parseItemLine(line);
    if (parsed) items.push(parsed);
  }
  return mergeFarmItems([], items);
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  const al = a.length;
  const bl = b.length;
  if (al === 0) return bl;
  if (bl === 0) return al;
  let prev = new Uint16Array(bl + 1);
  let cur = new Uint16Array(bl + 1);
  for (let j = 0; j <= bl; j += 1) prev[j] = j;
  for (let i = 1; i <= al; i += 1) {
    cur[0] = i;
    const ac = a.charCodeAt(i - 1);
    for (let j = 1; j <= bl; j += 1) {
      const cost = ac === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = cur;
    cur = tmp;
  }
  return prev[bl];
}

function analyzeItemNameQuality(rawName: string): { score: number; hasGlitch: boolean } {
  const name = rawName.trim();
  if (!name) return { score: -100, hasGlitch: true };
  let score = Math.min(12, name.length * 0.3);
  let hasGlitch = false;

  const startsClean = /^[\p{Lu}]/u.test(name) || /^\+\d+\s+[\p{Lu}]/u.test(name);
  if (startsClean) {
    score += 4;
  } else {
    score -= 3;
    hasGlitch = true;
  }

  const hasCyrillic = /[а-яёА-ЯЁ]/.test(name);
  const words = name.split(/\s+/).filter(Boolean);
  for (const rawWord of words) {
    const word = rawWord.replace(/[()[\],.:;!?+'"-]/g, '');
    if (!word) continue;
    const wordHasCyr = /[а-яёА-ЯЁ]/.test(word);
    const wordHasLat = /[a-zA-Z]/.test(word);

    // Mixed Latin+Cyrillic inside a single word (e.g. "Mовая", "Anоkан")
    if (wordHasCyr && wordHasLat) {
      score -= 5;
      hasGlitch = true;
    }
    // Lowercase letter immediately followed by uppercase inside the same word (e.g. "орнаруйМовая")
    if (/[\p{Ll}][\p{Lu}]/u.test(word)) {
      score -= 4;
      hasGlitch = true;
    }
    // Latin gibberish word inside an otherwise Cyrillic item name (e.g. "Перо Ader", "Anokanunc")
    if (hasCyrillic && wordHasLat && !wordHasCyr && word.length >= 3 && !/^[SRABCD]\d*$/i.test(word)) {
      score -= 3;
      hasGlitch = true;
    }
  }

  return { score, hasGlitch };
}

function extractNumericSignature(norm: string): string {
  const nums = norm.match(/\d+/g);
  return nums ? nums.join('|') : '';
}

function extractParenTag(raw: string): string {
  const tags = raw.match(/\([^)]*\)/g);
  return tags ? tags.map((t) => t.toLowerCase().trim()).sort().join('|') : '';
}

const CYRILLIC_LOOKALIKE_MAP: Record<string, string> = {
  a: 'а',
  b: 'в',
  c: 'с',
  e: 'е',
  h: 'н',
  k: 'к',
  m: 'м',
  n: 'п',
  o: 'о',
  p: 'р',
  t: 'т',
  u: 'и',
  x: 'х',
  y: 'у',
};

function foldOcrHomoglyphs(norm: string): string {
  return norm.replace(/[abcehkmnoptuxy]/g, (ch) => CYRILLIC_LOOKALIKE_MAP[ch] ?? ch);
}

function areSameItemFuzzy(
  aRaw: string,
  aNorm: string,
  aHasGlitch: boolean,
  bRaw: string,
  bNorm: string,
  bHasGlitch: boolean,
): boolean {
  if (aNorm === bNorm) return true;
  if (Math.min(aNorm.length, bNorm.length) < 7) return false;
  // Never merge items that differ in numbers (e.g. +4 vs +6, S80 vs S84) or bracket tags (e.g. (A) vs (S))
  if (extractNumericSignature(aNorm) !== extractNumericSignature(bNorm)) return false;
  if (extractParenTag(aRaw) !== extractParenTag(bRaw)) return false;

  const aFold = aHasGlitch || bHasGlitch ? foldOcrHomoglyphs(aNorm) : aNorm;
  const bFold = aHasGlitch || bHasGlitch ? foldOcrHomoglyphs(bNorm) : bNorm;
  const maxLen = Math.max(aFold.length, bFold.length);
  const dist = levenshteinDistance(aFold, bFold);
  const sim = 1 - dist / maxLen;

  // Two clean names must be near-identical (e.g. "Телепорт" vs "Телепорта") so "Черный Мифрил" != "Серый Мифрил"
  if (!aHasGlitch && !bHasGlitch) {
    return sim >= 0.90;
  }

  if (sim >= 0.68) return true;

  // If one reading has an OCR glitch and shares a real >= 4-char word (e.g. "Перо Ангела" vs "Перо Ader")
  const aWords = new Set(aFold.split(' ').filter((w) => w.length >= 4));
  const bWords = bFold.split(' ').filter((w) => w.length >= 4);
  const sharesWord = bWords.some((w) => aWords.has(w));
  return sharesWord && sim >= 0.56;
}

/**
 * Merges item rows from scrolled/polled screenshots without duplicates.
 * Automatically collapses OCR-glitched duplicates (e.g. "орнаруйМовая Руда" -> "Орихаруконовая Руда"),
 * keeps the cleaner spelling and higher count, and preserves captured item icons.
 */
export function mergeFarmItems(
  existing: FarmItemEntry[],
  incoming: FarmItemEntry[],
): FarmItemEntry[] {
  const merged: Array<{
    entry: FarmItemEntry;
    norm: string;
    quality: { score: number; hasGlitch: boolean };
  }> = [];

  const absorb = (item: FarmItemEntry) => {
    const cleanName = item.name.trim();
    const norm = normalizeItemName(cleanName);
    if (!norm) return;
    const count = Math.max(0, Math.round(item.count));
    const quality = analyzeItemNameQuality(cleanName);

    const matchIdx = merged.findIndex((m) =>
      areSameItemFuzzy(m.entry.name, m.norm, m.quality.hasGlitch, cleanName, norm, quality.hasGlitch),
    );

    if (matchIdx < 0) {
      merged.push({
        entry: {
          name: cleanName,
          count,
          ...(item.iconDataUrl ? { iconDataUrl: item.iconDataUrl } : {}),
        },
        norm,
        quality,
      });
      return;
    }

    const prev = merged[matchIdx];
    const useIncomingName = quality.score > prev.quality.score;
    const icon = prev.entry.iconDataUrl ?? item.iconDataUrl;
    merged[matchIdx] = {
      entry: {
        name: useIncomingName ? cleanName : prev.entry.name,
        count: Math.max(prev.entry.count, count),
        ...(icon ? { iconDataUrl: icon } : {}),
      },
      norm: useIncomingName ? norm : prev.norm,
      quality: useIncomingName ? quality : prev.quality,
    };
  };

  for (const item of existing) absorb(item);
  for (const item of incoming) absorb(item);

  return merged.map((m) => m.entry);
}

export function computeFarmDelta(
  start: FarmReportSnapshot | null,
  end: FarmReportSnapshot | null,
  mode: FarmSessionMode,
): {
  exp: number;
  adena: number;
  trophiesCount: number | null;
  items: FarmItemEntry[];
} {
  if (!end) {
    return { exp: 0, adena: 0, trophiesCount: null, items: [] };
  }
  if (mode === 'after-reset' || !start) {
    return {
      exp: Math.max(0, end.exp ?? 0),
      adena: Math.max(0, end.adena ?? 0),
      trophiesCount: end.trophiesCount,
      items: end.items.filter((it) => it.count > 0),
    };
  }

  const startItemsByKey = new Map<string, number>();
  for (const item of start.items) {
    startItemsByKey.set(normalizeItemName(item.name), item.count);
  }

  const deltaItems: FarmItemEntry[] = [];
  for (const item of end.items) {
    const prevCount = startItemsByKey.get(normalizeItemName(item.name)) ?? 0;
    const diff = item.count - prevCount;
    if (diff > 0) {
      deltaItems.push({
        name: item.name,
        count: diff,
        ...(item.iconDataUrl ? { iconDataUrl: item.iconDataUrl } : {}),
      });
    }
  }

  const trophiesDiff =
    end.trophiesCount !== null && start.trophiesCount !== null
      ? Math.max(0, end.trophiesCount - start.trophiesCount)
      : end.trophiesCount;

  return {
    exp: Math.max(0, (end.exp ?? 0) - (start.exp ?? 0)),
    adena: Math.max(0, (end.adena ?? 0) - (start.adena ?? 0)),
    trophiesCount: trophiesDiff,
    items: deltaItems,
  };
}

export function formatFarmNumber(value: number): string {
  return Math.round(value).toLocaleString('ru-RU');
}

export function formatPerHour(value: number, durationSec: number): string {
  if (durationSec <= 0 || value <= 0) return '0';
  return Math.round((value / durationSec) * 3600).toLocaleString('ru-RU');
}

export function formatPlayTimeMinutes(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes)) return '—';
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  const m = minutes % 60;
  const parts: string[] = [];
  if (d > 0) parts.push(`${d} д.`);
  if (h > 0 || d > 0) parts.push(`${h} ч.`);
  parts.push(`${m} мин.`);
  return parts.join(' ');
}
