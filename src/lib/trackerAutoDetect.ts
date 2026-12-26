import type {
  CharacterConsumableEntry,
  NormalizedRect,
  TrackerCaptureZones,
  TrackerScanField,
} from '../types';

export interface TemplateCropDef {
  id: string;
  src: string;
  /** Pixel crop inside the reference image */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Optional normalized inner mask predicate (returns false to ignore pixel during matching) */
  mask?: (nx: number, ny: number) => boolean;
  /** Optional search window inside the full screenshot (normalized 0..1) */
  preferredRegions?: NormalizedRect[];
  /** Minimum ZNCC score (0..1) to accept a match */
  minScore: number;
}

interface RawPatch {
  w: number;
  h: number;
  rgba: Uint8ClampedArray;
}

interface CompiledTemplate {
  w: number;
  h: number;
  /** Sampled coordinates & normalized zero-mean RGB values */
  offsets: Int32Array; // [dx, dy, ...]
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
  norm: number;
  count: number;
}

const imageCache = new Map<string, Promise<HTMLImageElement | null>>();

function loadRefImage(src: string): Promise<HTMLImageElement | null> {
  const existing = imageCache.get(src);
  if (existing) return existing;
  const p = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
  imageCache.set(src, p);
  return p;
}

function loadSourceImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'sync';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Не удалось декодировать кадр экрана.'));
    img.src = dataUrl;
  });
}

function extractPatch(
  img: CanvasImageSource,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dstW: number,
  dstH: number,
): RawPatch | null {
  const canvas = document.createElement('canvas');
  canvas.width = dstW;
  canvas.height = dstH;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dstW, dstH);
    const data = ctx.getImageData(0, 0, dstW, dstH).data;
    return { w: dstW, h: dstH, rgba: new Uint8ClampedArray(data) };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function compileTemplate(
  patch: RawPatch,
  mask?: (nx: number, ny: number) => boolean,
  stride = 1,
): CompiledTemplate | null {
  const xs: number[] = [];
  const ys: number[] = [];
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];

  for (let y = 0; y < patch.h; y += stride) {
    for (let x = 0; x < patch.w; x += stride) {
      const nx = (x + 0.5) / patch.w;
      const ny = (y + 0.5) / patch.h;
      if (mask && !mask(nx, ny)) continue;
      const idx = (y * patch.w + x) * 4;
      xs.push(x);
      ys.push(y);
      rs.push(patch.rgba[idx]);
      gs.push(patch.rgba[idx + 1]);
      bs.push(patch.rgba[idx + 2]);
    }
  }

  const count = rs.length;
  if (count < 16) return null;

  let meanR = 0;
  let meanG = 0;
  let meanB = 0;
  for (let i = 0; i < count; i += 1) {
    meanR += rs[i];
    meanG += gs[i];
    meanB += bs[i];
  }
  meanR /= count;
  meanG /= count;
  meanB /= count;

  const r = new Float32Array(count);
  const g = new Float32Array(count);
  const b = new Float32Array(count);
  const offsets = new Int32Array(count * 2);
  let sumSq = 0;
  for (let i = 0; i < count; i += 1) {
    const dr = rs[i] - meanR;
    const dg = gs[i] - meanG;
    const db = bs[i] - meanB;
    r[i] = dr;
    g[i] = dg;
    b[i] = db;
    sumSq += dr * dr + dg * dg + db * db;
    offsets[i * 2] = xs[i];
    offsets[i * 2 + 1] = ys[i];
  }

  const norm = Math.sqrt(sumSq);
  if (norm < 1e-3) return null;
  return { w: patch.w, h: patch.h, offsets, r, g, b, norm, count };
}

function scoreAt(
  frame: RawPatch,
  tpl: CompiledTemplate,
  ox: number,
  oy: number,
): number {
  const { rgba, w: fw } = frame;
  const { offsets, r: tr, g: tg, b: tb, norm: tNorm, count } = tpl;

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  for (let i = 0; i < count; i += 1) {
    const px = ox + offsets[i * 2];
    const py = oy + offsets[i * 2 + 1];
    const idx = (py * fw + px) * 4;
    sumR += rgba[idx];
    sumG += rgba[idx + 1];
    sumB += rgba[idx + 2];
  }

  const meanR = sumR / count;
  const meanG = sumG / count;
  const meanB = sumB / count;

  let dot = 0;
  let fSq = 0;
  for (let i = 0; i < count; i += 1) {
    const px = ox + offsets[i * 2];
    const py = oy + offsets[i * 2 + 1];
    const idx = (py * fw + px) * 4;
    const dr = rgba[idx] - meanR;
    const dg = rgba[idx + 1] - meanG;
    const db = rgba[idx + 2] - meanB;
    dot += dr * tr[i] + dg * tg[i] + db * tb[i];
    fSq += dr * dr + dg * dg + db * db;
  }

  const fNorm = Math.sqrt(fSq);
  if (fNorm < 25) return -1;
  return dot / (tNorm * fNorm);
}

interface MatchResult {
  x: number;
  y: number;
  w: number;
  h: number;
  scale: number;
  score: number;
}

/**
 * Coarse-to-fine multi-scale RGB ZNCC template matcher.
 * - Uses pixel-exact search when the search window is compact (e.g. bottom status bar or top-left panel).
 * - Keeps Top-K spatially distinct coarse peaks before pixel-by-pixel refinement so a noisy 3D scene
 *   never shadows a true HUD icon on the coarse grid.
 */
function findTemplateInFrame(
  frame: RawPatch,
  refImg: HTMLImageElement,
  def: TemplateCropDef,
  scales: number[],
  exactSearch = false,
): MatchResult | null {
  const regions: NormalizedRect[] = def.preferredRegions?.length
    ? def.preferredRegions
    : [{ x: 0, y: 0, w: 1, h: 1 }];

  let best: MatchResult | null = null;
  let bestScore = -1;

  for (const scale of scales) {
    const tw = Math.max(8, Math.round(def.w * scale));
    const th = Math.max(8, Math.round(def.h * scale));
    if (tw >= frame.w || th >= frame.h) continue;

    const patch = extractPatch(refImg, def.x, def.y, def.w, def.h, tw, th);
    if (!patch) continue;

    // Never subsample masked thin-border templates (like the ornate gold level frame)
    const coarseStride = def.mask
      ? tw >= 36 && th >= 36
        ? 2
        : 1
      : tw >= 24 && th >= 24
        ? 2
        : 1;
    const coarseTpl = compileTemplate(patch, def.mask, coarseStride);
    const fineTpl = coarseStride === 1 ? coarseTpl : compileTemplate(patch, def.mask, 1);
    if (!coarseTpl || !fineTpl) continue;

    const minPeakDist = Math.max(8, Math.round(Math.min(tw, th) * 0.6));
    const maxPeaks = 10;

    for (const region of regions) {
      const startX = Math.max(0, Math.floor(region.x * frame.w));
      const startY = Math.max(0, Math.floor(region.y * frame.h));
      const endX = Math.min(frame.w - tw, Math.ceil((region.x + region.w) * frame.w) - tw);
      const endY = Math.min(frame.h - th, Math.ceil((region.y + region.h) * frame.h) - th);
      if (endX < startX || endY < startY) continue;

      const area = (endX - startX + 1) * (endY - startY + 1);
      const useExact = exactSearch || area <= 95_000;

      if (useExact) {
        for (let y = startY; y <= endY; y += 1) {
          for (let x = startX; x <= endX; x += 1) {
            const s = scoreAt(frame, fineTpl, x, y);
            if (s > bestScore) {
              bestScore = s;
              best = { x, y, w: tw, h: th, scale, score: s };
            }
          }
        }
        continue;
      }

      const step = def.mask
        ? 2
        : Math.max(2, Math.min(3, Math.round(Math.min(tw, th) * 0.12)));
      const coarseFloor = def.minScore - 0.24;
      const peaks: Array<{ x: number; y: number; s: number }> = [];

      for (let y = startY; y <= endY; y += step) {
        for (let x = startX; x <= endX; x += step) {
          const s = scoreAt(frame, coarseTpl, x, y);
          if (s < coarseFloor) continue;
          if (peaks.length >= maxPeaks && s <= peaks[peaks.length - 1].s) continue;

          // Merge with an existing nearby peak if close, otherwise insert sorted
          let merged = false;
          for (let i = 0; i < peaks.length; i += 1) {
            if (
              Math.abs(peaks[i].x - x) <= minPeakDist &&
              Math.abs(peaks[i].y - y) <= minPeakDist
            ) {
              if (s > peaks[i].s) {
                peaks[i] = { x, y, s };
                peaks.sort((a, b) => b.s - a.s);
              }
              merged = true;
              break;
            }
          }
          if (!merged) {
            peaks.push({ x, y, s });
            peaks.sort((a, b) => b.s - a.s);
            if (peaks.length > maxPeaks) peaks.length = maxPeaks;
          }
        }
      }

      // Fine pixel-by-pixel refinement around every top coarse peak
      for (const peak of peaks) {
        const rx0 = Math.max(startX, peak.x - step - 1);
        const ry0 = Math.max(startY, peak.y - step - 1);
        const rx1 = Math.min(endX, peak.x + step + 1);
        const ry1 = Math.min(endY, peak.y + step + 1);

        for (let y = ry0; y <= ry1; y += 1) {
          for (let x = rx0; x <= rx1; x += 1) {
            const s = scoreAt(frame, fineTpl, x, y);
            if (s > bestScore) {
              bestScore = s;
              best = {
                x,
                y,
                w: tw,
                h: th,
                scale,
                score: s,
              };
            }
          }
        }
      }
    }

    // Early exit on a crisp high-confidence match
    if (bestScore >= Math.max(0.86, def.minScore + 0.16)) {
      break;
    }
  }

  if (!best || bestScore < def.minScore) return null;
  return best;
}

function clampRect(x: number, y: number, w: number, h: number, fw: number, fh: number): NormalizedRect {
  const cx = Math.max(0, Math.min(fw - 4, x));
  const cy = Math.max(0, Math.min(fh - 4, y));
  const cw = Math.max(4, Math.min(fw - cx, w));
  const ch = Math.max(4, Math.min(fh - cy, h));
  return {
    x: Number((cx / fw).toFixed(4)),
    y: Number((cy / fh).toFixed(4)),
    w: Number((cw / fw).toFixed(4)),
    h: Number((ch / fh).toFixed(4)),
  };
}

/**
 * Fallback detector for the bright green horizontal EXP bar at the bottom of the screen.
 */
function findGreenExpBarY(frame: RawPatch): number | null {
  const yStart = Math.floor(frame.h * 0.72);
  const yEnd = frame.h - 2;
  const xStep = Math.max(2, Math.floor(frame.w / 320));
  const minSamples = Math.floor((frame.w / xStep) * 0.25);

  let bestY = -1;
  let bestCount = 0;

  for (let y = yStart; y <= yEnd; y += 1) {
    let greenCount = 0;
    for (let x = 0; x < frame.w; x += xStep) {
      const idx = (y * frame.w + x) * 4;
      const r = frame.rgba[idx];
      const g = frame.rgba[idx + 1];
      const b = frame.rgba[idx + 2];
      if (g >= 135 && g - r >= 38 && g - b >= 38) {
        greenCount += 1;
      }
    }
    if (greenCount > bestCount) {
      bestCount = greenCount;
      bestY = y;
    }
  }

  return bestCount >= minSamples ? bestY : null;
}

const LEVEL_TEMPLATE: TemplateCropDef = {
  id: 'level',
  src: '/assets/aistudio/image_319e291e.png',
  x: 4,
  y: 2,
  w: 26,
  h: 24,
  // Mask out inner digits area so any level (1..140) matches the ornate gold frame equally well
  mask: (nx, ny) => nx < 0.22 || nx > 0.78 || ny < 0.22 || ny > 0.80,
  preferredRegions: [{ x: 0, y: 0, w: 0.24, h: 0.18 }],
  minScore: 0.56,
};

const EXP_LABEL_TEMPLATE: TemplateCropDef = {
  id: 'expPercent',
  src: '/assets/aistudio/image_ae982a41.png',
  x: 0,
  y: 8,
  w: 28,
  h: 18,
  preferredRegions: [{ x: 0, y: 0.86, w: 0.45, h: 0.14 }],
  minScore: 0.56,
};

const ADENA_ICON_TEMPLATE: TemplateCropDef = {
  id: 'adena',
  src: '/assets/aistudio/image_eee88891.png',
  x: 4,
  y: 10,
  w: 26,
  h: 18,
  preferredRegions: [{ x: 0.42, y: 0.88, w: 0.58, h: 0.12 }],
  minScore: 0.62,
};

const COINS_ICON_TEMPLATE: TemplateCropDef = {
  id: 'coins',
  src: '/assets/aistudio/image_10154ea9.png',
  // Cropped tightly below the y=7 top border line so only the blue+gold coin stack & sparkle match
  x: 6,
  y: 10,
  w: 22,
  h: 17,
  preferredRegions: [{ x: 0.42, y: 0.88, w: 0.58, h: 0.12 }],
  minScore: 0.64,
};

const SHOT_SWORD_ANCHOR_TEMPLATE: TemplateCropDef = {
  id: 'shots_anchor',
  src: '/assets/aistudio/image_ed718bad.png',
  x: 0,
  y: 4,
  w: 23,
  h: 26,
  preferredRegions: [{ x: 0.0, y: 0.42, w: 1.0, h: 0.56 }],
  minScore: 0.60,
};

interface ConsumableIconMatcher {
  matchKey: RegExp;
  label: string;
  def: TemplateCropDef;
}

const ARCANEWORLD_CONSUMABLE_MATCHERS: ConsumableIconMatcher[] = [
  {
    matchKey: /чудодейственн.*коктейл/i,
    label: 'Чудодейственный Коктейль',
    def: {
      id: 'aw_miracle_cocktail',
      src: '/assets/aistudio/image_a17bfa18.png',
      x: 3,
      y: 21,
      w: 34,
      h: 34,
      // Exclude bottom-left stack digits ("99+")
      mask: (nx, ny) => ny < 0.66 || nx > 0.58,
      minScore: 0.58,
    },
  },
  {
    matchKey: /зелье.*опыт.*бурлящ|бурлящ.*энерг/i,
    label: 'Зелье Опыта Бурлящей Энергии',
    def: {
      id: 'aw_exp_potion',
      src: '/assets/aistudio/image_9056d36b.png',
      x: 1,
      y: 33,
      w: 34,
      h: 34,
      // Exclude bottom-left digits & top-right auto-use arrow
      mask: (nx, ny) => (ny < 0.64 || nx > 0.56) && !(nx > 0.52 && ny < 0.44),
      minScore: 0.52,
    },
  },
  {
    matchKey: /боевой.*коктейл/i,
    label: 'Боевой Коктейль ArcaneWorld',
    def: {
      id: 'aw_battle_cocktail',
      src: '/assets/aistudio/image_1535eaed.png',
      x: 1,
      y: 26,
      w: 34,
      h: 34,
      // Exclude bottom-left digits & top-right auto-use arrow
      mask: (nx, ny) => (ny < 0.66 || nx > 0.58) && !(nx > 0.52 && ny < 0.44),
      minScore: 0.55,
    },
  },
  {
    matchKey: /морозная.*свежест/i,
    label: 'Морозная Свежесть (1 Час) Ивент',
    def: {
      id: 'aw_frosty',
      src: '/assets/aistudio/image_f2dfddee.png',
      x: 2,
      y: 25,
      w: 34,
      h: 34,
      // Exclude bottom-left digits & bottom-right hourglass
      mask: (nx, ny) => ny < 0.62 || (nx > 0.38 && nx < 0.66),
      minScore: 0.56,
    },
  },
  {
    matchKey: /свиток.*положительн.*эффект/i,
    label: 'Свиток Положительного Эффекта Аден ArcaneWorld',
    def: {
      id: 'aw_aden_scroll',
      src: '/assets/aistudio/image_79423e0e.png',
      x: 2,
      y: 29,
      w: 34,
      h: 34,
      // Exclude bottom-left digits, top-right green arrow, and center cooldown digits area
      mask: (nx, ny) =>
        (ny < 0.66 || nx > 0.56) &&
        !(nx > 0.52 && ny < 0.44) &&
        !(nx > 0.24 && nx < 0.76 && ny > 0.24 && ny < 0.72),
      minScore: 0.52,
    },
  },
];

export interface TrackerAutoDetectResult {
  zones: Partial<TrackerCaptureZones>;
  consumableZones: Record<string, NormalizedRect>;
  foundLabels: string[];
  scores: Record<string, number>;
}

/**
 * Automatically detects L2 HUD tracker zones on a captured frame:
 * Level badge, EXP %, Adena, Einhasad Coins, Soulshots & Spiritshots (via diamond sword anchor),
 * and ArcaneWorld quickbar consumables matching the character's consumable list.
 */
export async function autoDetectTrackerZones(
  sourceDataUrl: string,
  options: {
    showSoulshots: boolean;
    showSpiritshots: boolean;
    consumables: CharacterConsumableEntry[];
  },
): Promise<TrackerAutoDetectResult> {
  const img = await loadSourceImage(sourceDataUrl);
  const naturalW = img.naturalWidth;
  const naturalH = img.naturalHeight;

  const zones: Partial<TrackerCaptureZones> = {};
  const consumableZones: Record<string, NormalizedRect> = {};
  const foundLabels: string[] = [];
  const scores: Record<string, number> = {};

  if (naturalW < 200 || naturalH < 150) {
    img.src = '';
    return { zones, consumableZones, foundLabels, scores };
  }

  // Keep native 1:1 resolution up to 1920px so small 34px icons stay crisp
  const frameScale = naturalW > 1920 ? 1920 / naturalW : 1;
  const fw = Math.round(naturalW * frameScale);
  const fh = Math.round(naturalH * frameScale);
  const frame = extractPatch(img, 0, 0, naturalW, naturalH, fw, fh);
  img.onload = null;
  img.onerror = null;
  img.src = '';

  if (!frame) {
    return { zones, consumableZones, foundLabels, scores };
  }

  const baseScale = frameScale;
  const defaultScales = Array.from(
    new Set([
      Number((baseScale * 1.0).toFixed(2)),
      Number((baseScale * 0.75).toFixed(2)),
      Number((baseScale * 0.85).toFixed(2)),
      Number((baseScale * 1.25).toFixed(2)),
      Number((baseScale * 0.67).toFixed(2)),
    ]),
  ).filter((s) => s >= 0.45 && s <= 2.0);

  let detectedHudScale: number | null = null;
  const getScales = (): number[] => {
    if (detectedHudScale === null) return defaultScales;
    return [detectedHudScale, ...defaultScales.filter((s) => s !== detectedHudScale)];
  };

  // Preload all needed reference templates in parallel
  const matchedConsumableDefs = options.consumables
    .map((item) => {
      const matcher = ARCANEWORLD_CONSUMABLE_MATCHERS.find((m) => m.matchKey.test(item.name));
      return matcher ? { item, matcher } : null;
    })
    .filter((entry): entry is { item: CharacterConsumableEntry; matcher: ConsumableIconMatcher } => Boolean(entry));

  const [levelRef, expRef, adenaRef, coinsRef, swordRef, ...cnsRefs] = await Promise.all([
    loadRefImage(LEVEL_TEMPLATE.src),
    loadRefImage(EXP_LABEL_TEMPLATE.src),
    loadRefImage(ADENA_ICON_TEMPLATE.src),
    loadRefImage(COINS_ICON_TEMPLATE.src),
    options.showSoulshots || options.showSpiritshots
      ? loadRefImage(SHOT_SWORD_ANCHOR_TEMPLATE.src)
      : Promise.resolve(null),
    ...matchedConsumableDefs.map((e) => loadRefImage(e.matcher.def.src)),
  ]);

  // 1. EXP % (anchor via bright green EXP bar + "EXP" text label) — also discovers bottom bar Y and HUD scale
  const greenBarY = findGreenExpBarY(frame);
  const bottomBarBand: NormalizedRect =
    greenBarY !== null
      ? {
          x: 0,
          y: Math.max(0, (greenBarY - 40 * baseScale) / fh),
          w: 1,
          h: Math.min(1, (46 * baseScale) / fh),
        }
      : { x: 0, y: 0.88, w: 1, h: 0.12 };

  if (expRef) {
    const expRegions: NormalizedRect[] = [
      { ...bottomBarBand, x: 0, w: 0.45 },
    ];
    const m = findTemplateInFrame(
      frame,
      expRef,
      { ...EXP_LABEL_TEMPLATE, preferredRegions: expRegions },
      getScales(),
      true,
    );
    if (m) {
      if (m.score >= 0.72) detectedHudScale = m.scale;
      // Percentage text sits immediately right of "EXP" label (e.g. "61.6930%")
      zones.expPercent = clampRect(
        m.x + m.w * 1.15,
        m.y - m.h * 0.1,
        m.w * 3.8,
        m.h * 1.25,
        fw,
        fh,
      );
      scores.expPercent = Number(m.score.toFixed(2));
      foundLabels.push('% опыта');
    } else if (greenBarY !== null) {
      // Fallback: place EXP % zone slightly left-of-center above green bar (standard L2 bar)
      zones.expPercent = clampRect(
        fw * 0.03,
        greenBarY - 26 * baseScale,
        118 * baseScale,
        24 * baseScale,
        fw,
        fh,
      );
      scores.expPercent = 0.45;
      foundLabels.push('% опыта (ориентир)');
    }
  }

  // 2. Level badge (pixel-exact in top-left character status panel, then slightly wider top-left fallback)
  if (levelRef) {
    let m = findTemplateInFrame(frame, levelRef, LEVEL_TEMPLATE, getScales(), true);
    if (!m) {
      m = findTemplateInFrame(
        frame,
        levelRef,
        {
          ...LEVEL_TEMPLATE,
          preferredRegions: [{ x: 0, y: 0, w: 0.38, h: 0.32 }],
          minScore: 0.64,
        },
        getScales(),
      );
    }
    if (m) {
      if (detectedHudScale === null && m.score >= 0.74) detectedHudScale = m.scale;
      // Crop inner digit area cleanly inside the ornate gold frame
      zones.level = clampRect(
        m.x + m.w * 0.16,
        m.y + m.h * 0.18,
        m.w * 0.68,
        m.h * 0.64,
        fw,
        fh,
      );
      scores.level = Number(m.score.toFixed(2));
      foundLabels.push('Уровень');
    }
  }

  // 3. Adena (gold coin pile on bottom status bar first; strict fallback for open inventory)
  let adenaMatch: MatchResult | null = null;
  const bottomBarRight: NormalizedRect = { ...bottomBarBand, x: 0.42, w: 0.58 };
  if (adenaRef) {
    let m = findTemplateInFrame(
      frame,
      adenaRef,
      { ...ADENA_ICON_TEMPLATE, preferredRegions: [bottomBarRight] },
      getScales(),
      true,
    );
    if (!m) {
      m = findTemplateInFrame(
        frame,
        adenaRef,
        {
          ...ADENA_ICON_TEMPLATE,
          preferredRegions: [{ x: 0.30, y: 0.40, w: 0.70, h: 0.60 }],
          minScore: 0.74,
        },
        getScales(),
      );
    }
    if (m) {
      adenaMatch = m;
      if (m.score >= 0.74) detectedHudScale = m.scale;
      zones.adena = clampRect(
        m.x + m.w * 1.15,
        m.y - m.h * 0.05,
        m.w * 4.05,
        m.h * 1.0,
        fw,
        fh,
      );
      scores.adena = Number(m.score.toFixed(2));
      foundLabels.push('Адена');
    }
  }

  // 4. Einhasad Coins (sits on the exact same bottom status bar left of Adena; never match 3D scene!)
  if (coinsRef) {
    const coinsBottomRegion: NormalizedRect = adenaMatch
      ? {
          x: 0.35,
          y: Math.max(0, (adenaMatch.y - Math.max(14, adenaMatch.h)) / fh),
          w: Math.max(0.15, Math.min(0.65, adenaMatch.x / fw - 0.34)),
          h: Math.min(1, (Math.max(42, adenaMatch.h * 2.4)) / fh),
        }
      : bottomBarRight;

    let m = findTemplateInFrame(
      frame,
      coinsRef,
      { ...COINS_ICON_TEMPLATE, preferredRegions: [coinsBottomRegion] },
      getScales(),
      true,
    );
    if (!m && adenaMatch) {
      // Also check full bottom bar right half in case Coins sits right of Adena on a custom HUD
      m = findTemplateInFrame(
        frame,
        coinsRef,
        { ...COINS_ICON_TEMPLATE, preferredRegions: [bottomBarRight] },
        getScales(),
        true,
      );
    }
    if (!m) {
      // Strict fallback only if bottom bar is hidden (requires high ZNCC to avoid 3D mobs/effects)
      m = findTemplateInFrame(
        frame,
        coinsRef,
        {
          ...COINS_ICON_TEMPLATE,
          preferredRegions: [{ x: 0.30, y: 0.50, w: 0.70, h: 0.50 }],
          minScore: 0.76,
        },
        getScales(),
      );
    }
    if (m) {
      zones.coins = clampRect(
        m.x + m.w * 1.22,
        m.y,
        m.w * 4.25,
        m.h * 1.05,
        fw,
        fh,
      );
      scores.coins = Number(m.score.toFixed(2));
      foundLabels.push('Монеты');
    }
  }

  // 5. Soulshots (left) & Spiritshots (right) anchored to diamond sword emblem
  if (swordRef && (options.showSoulshots || options.showSpiritshots)) {
    let m = findTemplateInFrame(frame, swordRef, SHOT_SWORD_ANCHOR_TEMPLATE, getScales());
    if (!m) {
      m = findTemplateInFrame(
        frame,
        swordRef,
        { ...SHOT_SWORD_ANCHOR_TEMPLATE, preferredRegions: undefined, minScore: 0.68 },
        getScales(),
      );
    }
    if (m) {
      const slotW = m.w * 1.42;
      const slotH = m.h * 1.24;
      const slotY = m.y - m.h * 0.12;
      if (options.showSoulshots) {
        zones.soulshots = clampRect(m.x + m.w * 1.56, slotY, slotW, slotH, fw, fh);
        scores.soulshots = Number(m.score.toFixed(2));
        foundLabels.push('Заряды Души');
      }
      if (options.showSpiritshots) {
        zones.spiritshots = clampRect(m.x + m.w * 2.98, slotY, slotW, slotH, fw, fh);
        scores.spiritshots = Number(m.score.toFixed(2));
        foundLabels.push('Заряды Духа');
      }
    }
  }

  // 6. ArcaneWorld quickbar consumables
  for (let i = 0; i < matchedConsumableDefs.length; i += 1) {
    const refImg = cnsRefs[i];
    if (!refImg) continue;
    const { item, matcher } = matchedConsumableDefs[i];
    const m = findTemplateInFrame(frame, refImg, matcher.def, getScales());
    if (m) {
      consumableZones[item.id] = clampRect(m.x, m.y, m.w, m.h, fw, fh);
      scores[`cns:${item.id}`] = Number(m.score.toFixed(2));
      foundLabels.push(item.name);
    }
  }

  return {
    zones: zones as Record<TrackerScanField, NormalizedRect>,
    consumableZones,
    foundLabels,
    scores,
  };
}
