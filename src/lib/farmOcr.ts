import type {
  FarmItemEntry,
  FarmReportSnapshot,
  FarmSessionMode,
  NormalizedRect,
} from '../types';

type TesseractWorker = import('tesseract.js').Worker;

let cachedWorker: TesseractWorker | null = null;
let workerInitPromise: Promise<TesseractWorker> | null = null;
let recognizeQueue: Promise<unknown> = Promise.resolve();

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

export async function getFarmOcrWorker(): Promise<TesseractWorker> {
  if (cachedWorker) return cachedWorker;
  if (workerInitPromise) return workerInitPromise;

  workerInitPromise = (async () => {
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
    });

    cachedWorker = worker;
    return worker;
  })();

  try {
    return await workerInitPromise;
  } catch (err) {
    workerInitPromise = null;
    cachedWorker = null;
    throw err;
  }
}

export async function terminateFarmOcrWorker(): Promise<void> {
  const pending = workerInitPromise;
  const worker = cachedWorker;
  cachedWorker = null;
  workerInitPromise = null;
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
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Не удалось декодировать кадр окна.'));
    img.src = dataUrl;
  });
}

/**
 * Crops a normalized region from a PNG screenshot, upscales it for crisp glyphs,
 * and converts light/gold UI text on dark Lineage 2 backgrounds into dark text
 * on a white background so Tesseract reads it far more accurately.
 */
export async function preprocessRegionForOcr(
  dataUrl: string,
  rect: NormalizedRect,
  options?: { invertDarkBg?: boolean; contrastBoost?: number },
): Promise<string> {
  const img = await loadImage(dataUrl);
  const srcX = Math.max(0, Math.round(rect.x * img.naturalWidth));
  const srcY = Math.max(0, Math.round(rect.y * img.naturalHeight));
  const srcW = Math.max(10, Math.min(img.naturalWidth - srcX, Math.round(rect.w * img.naturalWidth)));
  const srcH = Math.max(10, Math.min(img.naturalHeight - srcY, Math.round(rect.h * img.naturalHeight)));

  // Scale small crops up ~2.5x–3x (capped so huge regions stay fast)
  const scale = srcW < 420 ? 3 : srcW < 800 ? 2 : 1.5;
  const dstW = Math.round(srcW * scale);
  const dstH = Math.round(srcH * scale);

  const canvas = document.createElement('canvas');
  canvas.width = dstW;
  canvas.height = dstH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return dataUrl;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, srcX, srcY, srcW, srcH, 0, 0, dstW, dstH);

  const imageData = ctx.getImageData(0, 0, dstW, dstH);
  const data = imageData.data;
  const invert = options?.invertDarkBg ?? true;
  const contrast = options?.contrastBoost ?? 1.55;

  // Estimate average luminance to only invert truly dark L2 UI panels
  let lumSum = 0;
  const sampleStep = Math.max(4, Math.floor(data.length / 8000) * 4);
  let samples = 0;
  for (let i = 0; i < data.length; i += sampleStep) {
    lumSum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    samples += 1;
  }
  const shouldInvert = invert && samples > 0 && lumSum / samples < 130;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    let lum = 0.299 * r + 0.587 * g + 0.114 * b;
    if (shouldInvert) {
      lum = 255 - lum;
    }
    // High-contrast stretch around midpoint so faint gold/grey text pops sharply
    lum = (lum - 145) * contrast + 145;
    const clamped = Math.max(0, Math.min(255, Math.round(lum)));
    data[i] = clamped;
    data[i + 1] = clamped;
    data[i + 2] = clamped;
    data[i + 3] = 255;
  }

  ctx.putImageData(imageData, 0, 0);
  return canvas.toDataURL('image/png');
}

export async function recognizeRegionText(
  dataUrl: string,
  rect: NormalizedRect,
  psm: 'block' | 'sparse' = 'block',
): Promise<string> {
  const run = async (): Promise<string> => {
    const prepared = await preprocessRegionForOcr(dataUrl, rect);
    const worker = await getFarmOcrWorker();
    await worker.setParameters({
      // 6 = Uniform block of text (great for game report & item rows)
      // 11 = Sparse text
      tessedit_pageseg_mode: (psm === 'sparse' ? '11' : '6') as never,
    });
    const res = await worker.recognize(prepared);
    return res?.data?.text ?? '';
  };

  // Serialize OCR calls so live polling & manual clicks never contend on the same worker
  const next = recognizeQueue.then(run, run);
  recognizeQueue = next.catch(() => '');
  return next;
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

function extractFirstNumber(text: string): number | null {
  const match = text.match(/\d[\d,.\s'’\u00A0]*\d|\d+/);
  if (!match) return null;
  return parseIntegerToken(match[0]);
}

function findNumberAfterKeyword(
  lines: string[],
  keywordRe: RegExp,
  fallbackValueRe?: RegExp,
): number | null {
  for (let i = 0; i < lines.length; i += 1) {
    if (!keywordRe.test(lines[i])) continue;
    // Check same line first (e.g. "Опыт 5,155,765 Exp")
    const sameLineMatch = lines[i].replace(keywordRe, ' ');
    const sameVal = extractFirstNumber(sameLineMatch);
    if (sameVal !== null) return sameVal;
    // Otherwise check the very next non-empty line (L2 centers label above value!)
    for (let j = i + 1; j < Math.min(lines.length, i + 3); j += 1) {
      if (fallbackValueRe && !fallbackValueRe.test(lines[j])) continue;
      const nextVal = extractFirstNumber(lines[j]);
      if (nextVal !== null) return nextVal;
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

  const exp = findNumberAfterKeyword(
    lines,
    /(?:опыт|exp\b)/i,
    /[\d,.\s]+\s*exp\b/i,
  );

  const adena = findNumberAfterKeyword(
    lines,
    /(?:адены|адена|adena)/i,
    /[\d,.\s]+\s*(?:аден|adena)/i,
  );

  const trophiesCount = findNumberAfterKeyword(
    lines,
    /(?:трофе[йия]?|troph)/i,
    /\d+\s*(?:шт|pcs)/i,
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

export function parseItemsTableText(rawText: string): FarmItemEntry[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.replace(/[|¦•]+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const items: FarmItemEntry[] = [];

  for (const line of lines) {
    if (ITEMS_HEADER_NOISE_RE.test(line)) continue;
    // Skip lines that are clearly just a header row
    if (/предмет\s+кол/i.test(line) || /item\s+(?:qty|count)/i.test(line)) continue;

    // Match item name followed by trailing integer count (allow comma/space grouping)
    const match = line.match(/^(.*?)\s+(\d[\d,.\s'’\u00A0]*\d|\d+)\s*$/);
    if (!match) continue;

    let name = match[1]
      .replace(/^[^\p{L}\p{N}+[]+/u, '')
      .replace(/[^\p{L}\p{N}\])+%]+$/u, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (name.length < 2 || ITEMS_HEADER_NOISE_RE.test(name)) continue;
    // Reject pure numbers/punctuation mistakenly split as name
    if (!/[\p{L}]/u.test(name)) continue;

    const count = parseIntegerToken(match[2]);
    if (count === null || count <= 0) continue;

    items.push({ name, count });
  }

  return mergeFarmItems([], items);
}

/**
 * Merges item rows from scrolled screenshots by normalized name without duplicates.
 * Keeps the higher count when the same item appears on overlapping pages.
 */
export function mergeFarmItems(
  existing: FarmItemEntry[],
  incoming: FarmItemEntry[],
): FarmItemEntry[] {
  const byKey = new Map<string, FarmItemEntry>();
  for (const item of existing) {
    const key = normalizeItemName(item.name);
    if (!key) continue;
    const prev = byKey.get(key);
    if (!prev || item.count >= prev.count) {
      byKey.set(key, { name: item.name.trim(), count: Math.max(0, Math.round(item.count)) });
    }
  }
  for (const item of incoming) {
    const key = normalizeItemName(item.name);
    if (!key) continue;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, { name: item.name.trim(), count: Math.max(0, Math.round(item.count)) });
    } else if (item.count > prev.count) {
      byKey.set(key, { name: prev.name, count: Math.round(item.count) });
    }
  }
  return Array.from(byKey.values());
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
      deltaItems.push({ name: item.name, count: diff });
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
