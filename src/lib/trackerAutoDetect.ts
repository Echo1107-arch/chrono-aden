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

/**
 * Multi-peak coarse-to-fine matcher that returns up to `maxResults` spatially distinct refined matches
 * across all candidate scales. Used when a small anchor (like the diamond sword emblem) needs
 * secondary structural verification (e.g. confirming the two metallic shot slot frames to its right).
 */
function findTemplateTopPeaks(
  frame: RawPatch,
  refImg: HTMLImageElement,
  def: TemplateCropDef,
  scales: number[],
  maxResults = 16,
): MatchResult[] {
  const regions: NormalizedRect[] = def.preferredRegions?.length
    ? def.preferredRegions
    : [{ x: 0, y: 0, w: 1, h: 1 }];

  const allMatches: MatchResult[] = [];

  for (const scale of scales) {
    const tw = Math.max(8, Math.round(def.w * scale));
    const th = Math.max(8, Math.round(def.h * scale));
    if (tw >= frame.w || th >= frame.h) continue;

    const patch = extractPatch(refImg, def.x, def.y, def.w, def.h, tw, th);
    if (!patch) continue;

    // Never subsample small masked anchors like the 23x26 diamond sword
    const coarseStride = def.mask
      ? tw >= 44 && th >= 44
        ? 2
        : 1
      : tw >= 28 && th >= 28
        ? 2
        : 1;
    const coarseTpl = compileTemplate(patch, def.mask, coarseStride);
    const fineTpl = coarseStride === 1 ? coarseTpl : compileTemplate(patch, def.mask, 1);
    if (!coarseTpl || !fineTpl) continue;

    const minPeakDist = Math.max(8, Math.round(Math.min(tw, th) * 0.6));
    const maxScalePeaks = 12;

    for (const region of regions) {
      const startX = Math.max(0, Math.floor(region.x * frame.w));
      const startY = Math.max(0, Math.floor(region.y * frame.h));
      const endX = Math.min(frame.w - tw, Math.ceil((region.x + region.w) * frame.w) - tw);
      const endY = Math.min(frame.h - th, Math.ceil((region.y + region.h) * frame.h) - th);
      if (endX < startX || endY < startY) continue;

      const step = 2;
      const coarseFloor = Math.max(0.28, def.minScore - 0.22);
      const peaks: Array<{ x: number; y: number; s: number }> = [];

      for (let y = startY; y <= endY; y += step) {
        for (let x = startX; x <= endX; x += step) {
          const s = scoreAt(frame, coarseTpl, x, y);
          if (s < coarseFloor) continue;
          if (peaks.length >= maxScalePeaks && s <= peaks[peaks.length - 1].s) continue;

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
            if (peaks.length > maxScalePeaks) peaks.length = maxScalePeaks;
          }
        }
      }

      for (const peak of peaks) {
        const rx0 = Math.max(startX, peak.x - step);
        const ry0 = Math.max(startY, peak.y - step);
        const rx1 = Math.min(endX, peak.x + step);
        const ry1 = Math.min(endY, peak.y + step);

        let localBestS = -1;
        let localBestX = peak.x;
        let localBestY = peak.y;
        for (let y = ry0; y <= ry1; y += 1) {
          for (let x = rx0; x <= rx1; x += 1) {
            const s = scoreAt(frame, fineTpl, x, y);
            if (s > localBestS) {
              localBestS = s;
              localBestX = x;
              localBestY = y;
            }
          }
        }

        if (localBestS < def.minScore) continue;

        let mergedGlobal = false;
        for (let i = 0; i < allMatches.length; i += 1) {
          const cur = allMatches[i];
          if (
            Math.abs(cur.x - localBestX) <= minPeakDist &&
            Math.abs(cur.y - localBestY) <= minPeakDist
          ) {
            if (localBestS > cur.score) {
              allMatches[i] = {
                x: localBestX,
                y: localBestY,
                w: tw,
                h: th,
                scale,
                score: localBestS,
              };
            }
            mergedGlobal = true;
            break;
          }
        }
        if (!mergedGlobal) {
          allMatches.push({
            x: localBestX,
            y: localBestY,
            w: tw,
            h: th,
            scale,
            score: localBestS,
          });
        }
      }
    }
  }

  allMatches.sort((a, b) => b.score - a.score);
  return allMatches.slice(0, maxResults);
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
 * Refines a bottom HUD status bar numeric zone (EXP %, Einhasad Coins, Adena) using actual
 * structural UI chrome: detects the top/bottom horizontal bar borders and the exact 1px vertical
 * divider line separating adjacent cells so numbers of any length (e.g. 12-digit Adena) are
 * captured completely without clipping digits or leaking into icons/borders.
 */
function refineHudBarCellRect(
  frame: RawPatch,
  anchor: MatchResult,
  greenBarY: number | null,
  opts: {
    iconGapRatio: number;
    minWidthMult: number;
    defaultWidthMult: number;
    maxWidthMult: number;
    hardMaxRightX?: number;
  },
): NormalizedRect {
  const { rgba, w: fw, h: fh } = frame;
  const pxLum = (x: number, y: number): number => {
    const i = (y * fw + x) * 4;
    return 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
  };
  const pxChroma = (x: number, y: number): number => {
    const i = (y * fw + x) * 4;
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const mx = r >= g ? (r >= b ? r : b) : (g >= b ? g : b);
    const mn = r <= g ? (r <= b ? r : b) : (g <= b ? g : b);
    return mx - mn;
  };
  const isGreenPx = (x: number, y: number): boolean => {
    const i = (y * fw + x) * 4;
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    return g >= 120 && g - r >= 35 && g - b >= 35;
  };

  const cellLeftX = Math.min(
    fw - 8,
    Math.round(anchor.x + anchor.w + Math.max(4, anchor.w * opts.iconGapRatio)),
  );
  const sampleX0 = Math.max(0, cellLeftX);
  const sampleX1 = Math.min(
    fw - 1,
    opts.hardMaxRightX ? Math.min(opts.hardMaxRightX - 2, cellLeftX + Math.round(anchor.w * 4.5)) : cellLeftX + Math.round(anchor.w * 4.5),
  );
  const sampleY0 = Math.max(0, Math.round(anchor.y));
  const sampleY1 = Math.min(fh - 1, Math.round(anchor.y + anchor.h));

  // Estimate dark HUD background luminance (25th percentile inside the cell so white digits don't bias it)
  const bgSamples: number[] = [];
  for (let y = sampleY0; y <= sampleY1; y += 1) {
    for (let x = sampleX0; x <= sampleX1; x += 2) {
      bgSamples.push(pxLum(x, y));
    }
  }
  bgSamples.sort((a, b) => a - b);
  const bgLum = bgSamples.length > 0 ? bgSamples[Math.floor(bgSamples.length * 0.25)] : 32;

  // 1. Detect top horizontal bevel line above the anchor
  let innerTopY = Math.max(0, Math.round(anchor.y - anchor.h * 0.12));
  const topScanStart = Math.max(0, Math.round(anchor.y + anchor.h * 0.2));
  const topScanEnd = Math.max(0, Math.round(anchor.y - Math.max(12, anchor.h * 0.95)));
  const spanX = Math.max(1, sampleX1 - sampleX0 + 1);
  for (let y = topScanStart; y >= topScanEnd; y -= 1) {
    let borderHits = 0;
    let total = 0;
    for (let x = sampleX0; x <= sampleX1; x += 2) {
      total += 1;
      if (pxLum(x, y) >= bgLum + 14 && pxChroma(x, y) <= 28) borderHits += 1;
    }
    if (total >= 8 && borderHits / total >= 0.58) {
      innerTopY = Math.min(fh - 8, y + 2);
      break;
    }
  }

  // 2. Detect bottom edge (green EXP bar or bottom border)
  let innerBottomY = Math.min(fh - 1, Math.round(anchor.y + anchor.h * 1.18));
  if (greenBarY !== null && greenBarY > innerTopY + 8 && greenBarY <= anchor.y + anchor.h + Math.max(18, anchor.h * 1.2)) {
    innerBottomY = Math.min(innerBottomY, greenBarY - 2);
  }
  const botScanStart = Math.min(fh - 1, Math.round(anchor.y + anchor.h * 0.78));
  const botScanEnd = Math.min(fh - 1, Math.round(anchor.y + anchor.h + Math.max(14, anchor.h * 0.95)));
  for (let y = botScanStart; y <= botScanEnd; y += 1) {
    let greenHits = 0;
    let borderHits = 0;
    let total = 0;
    for (let x = sampleX0; x <= sampleX1; x += 2) {
      total += 1;
      if (isGreenPx(x, y)) greenHits += 1;
      else if (pxLum(x, y) >= bgLum + 14 && pxChroma(x, y) <= 28) borderHits += 1;
    }
    if (total >= 8 && (greenHits / total >= 0.35 || borderHits / total >= 0.62)) {
      innerBottomY = Math.max(innerTopY + 10, y - 2);
      break;
    }
  }

  // Ensure sensible inner bar height
  const minH = Math.max(14, Math.round(anchor.h * 0.95));
  const maxH = Math.max(22, Math.round(anchor.h * 1.65));
  if (innerBottomY - innerTopY + 1 < minH) {
    const mid = Math.round(anchor.y + anchor.h * 0.5);
    innerTopY = Math.max(0, mid - Math.ceil(minH / 2));
    innerBottomY = Math.min(fh - 1, innerTopY + minH - 1);
  } else if (innerBottomY - innerTopY + 1 > maxH) {
    const mid = Math.round(anchor.y + anchor.h * 0.5);
    innerTopY = Math.max(0, mid - Math.ceil(maxH / 2));
    innerBottomY = Math.min(fh - 1, innerTopY + maxH - 1);
  }

  const innerH = Math.max(1, innerBottomY - innerTopY + 1);

  // 3. Detect crisp 1px (or scaled 2px) vertical cell divider to the right of the numeric area
  // Uses a local vertical ridge + uniformity check so it works on both sharp 1080p HUDs and
  // scaled / semi-transparent HUD bars over warm or colorful 3D terrain.
  const searchRightMin = Math.min(
    fw - 3,
    Math.round(cellLeftX + Math.max(24, anchor.w * opts.minWidthMult)),
  );
  const searchRightMax = Math.min(
    fw - 3,
    opts.hardMaxRightX !== undefined ? Math.max(searchRightMin, Math.round(opts.hardMaxRightX)) : fw - 3,
    Math.round(cellLeftX + Math.max(64, anchor.w * opts.maxWidthMult)),
  );

  const ridgeY0 = innerH >= 8 ? innerTopY + 1 : innerTopY;
  const ridgeY1 = innerH >= 8 ? innerBottomY - 1 : innerBottomY;
  const ridgeRows = Math.max(1, ridgeY1 - ridgeY0 + 1);

  let dividerX: number | null = null;
  for (let x = searchRightMin; x <= searchRightMax; x += 1) {
    let matchedRidge = false;
    for (const nbrOff of [2, 3]) {
      if (x - nbrOff < 0 || x + nbrOff >= fw) continue;
      let ridgeHits = 0;
      let minL = 255;
      let maxL = 0;
      let sumL = 0;
      let sumLeftL = 0;
      let sumRightL = 0;
      let sumChroma = 0;
      let sumNbrChroma = 0;

      for (let y = ridgeY0; y <= ridgeY1; y += 1) {
        const l = pxLum(x, y);
        const ll = pxLum(x - nbrOff, y);
        const lr = pxLum(x + nbrOff, y);
        const d = l - 0.5 * (ll + lr);
        if (d >= 4.5) ridgeHits += 1;
        if (l < minL) minL = l;
        if (l > maxL) maxL = l;
        sumL += l;
        sumLeftL += ll;
        sumRightL += lr;
        sumChroma += pxChroma(x, y);
        sumNbrChroma += 0.5 * (pxChroma(x - nbrOff, y) + pxChroma(x + nbrOff, y));
      }

      const meanL = sumL / ridgeRows;
      const meanLeftL = sumLeftL / ridgeRows;
      const meanRightL = sumRightL / ridgeRows;
      const meanChroma = sumChroma / ridgeRows;
      const meanNbrChroma = sumNbrChroma / ridgeRows;
      const verticalSpan = maxL - minL;

      if (
        ridgeHits / ridgeRows >= 0.72 &&
        verticalSpan <= 32 &&
        meanL - meanLeftL >= 5.5 &&
        meanL - meanRightL >= 5.5 &&
        meanL <= 165 &&
        Math.abs(meanChroma - meanNbrChroma) <= 22
      ) {
        matchedRidge = true;
        break;
      }
    }

    if (matchedRidge) {
      dividerX = x;
      break;
    }
  }

  let cellRightX: number;
  if (dividerX !== null) {
    cellRightX = Math.max(cellLeftX + 16, dividerX - 3);
  } else {
    // Fallback when HUD theme has no visible divider: stay within default width and stop before any next-cell icon/gap
    const defaultRight = Math.min(
      searchRightMax,
      Math.round(cellLeftX + anchor.w * opts.defaultWidthMult),
    );
    let rightmostDigitX = -1;
    let emptyColsAfterDigits = 0;
    const maxGapCols = Math.max(9, Math.round(anchor.w * 0.58));
    const digitScanEnd = Math.min(
      searchRightMax,
      Math.round(cellLeftX + anchor.w * (opts.defaultWidthMult + 1.0)),
    );
    for (let x = cellLeftX; x <= digitScanEnd; x += 1) {
      let brightNeutral = 0;
      let colorful = 0;
      for (let y = innerTopY; y <= innerBottomY; y += 1) {
        const l = pxLum(x, y);
        const c = pxChroma(x, y);
        if (l >= bgLum + 48 && c <= 38) brightNeutral += 1;
        else if (c >= 42 && l >= bgLum + 25) colorful += 1;
      }
      // Stop if we hit a colorful icon of the next HUD cell
      if (x > searchRightMin && colorful >= Math.max(4, Math.floor(innerH * 0.3))) {
        if (rightmostDigitX >= 0) break;
      }
      if (brightNeutral >= 2) {
        if (rightmostDigitX >= 0 && emptyColsAfterDigits >= maxGapCols && x > searchRightMin) {
          // Wide empty gap after digits -> this is the next HUD cell (e.g. bag icon / 88/254), stop!
          break;
        }
        rightmostDigitX = x;
        emptyColsAfterDigits = 0;
      } else if (rightmostDigitX >= 0) {
        emptyColsAfterDigits += 1;
      }
    }
    const digitBound =
      rightmostDigitX >= 0 ? Math.min(searchRightMax, rightmostDigitX + 6) : defaultRight;
    cellRightX =
      rightmostDigitX >= 0 && emptyColsAfterDigits >= maxGapCols
        ? Math.max(cellLeftX + 16, Math.min(defaultRight, digitBound))
        : Math.max(cellLeftX + 16, Math.max(defaultRight, digitBound));
  }

  if (opts.hardMaxRightX !== undefined) {
    cellRightX = Math.min(cellRightX, Math.max(cellLeftX + 16, Math.round(opts.hardMaxRightX) - 3));
  }

  // Silence unused var lint
  void spanX;

  return clampRect(
    cellLeftX,
    innerTopY,
    Math.max(16, cellRightX - cellLeftX + 1),
    innerH,
    fw,
    fh,
  );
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

/**
 * Inventory Bag icon sitting immediately to the right of Adena on the L2 bottom status bar
 * (used as a hard right boundary cap so Adena never leaks into inventory slots like "88/254").
 */
const INVENTORY_BAG_ICON_TEMPLATE: TemplateCropDef = {
  id: 'inventory_bag',
  src: '/assets/aistudio/hud_inventory_bag.png',
  x: 0,
  y: 0,
  w: 20,
  h: 18,
  preferredRegions: [{ x: 0.60, y: 0.88, w: 0.40, h: 0.12 }],
  minScore: 0.56,
};

/**
 * Diamond sword emblem on the left of the L2 Soulshot/Spiritshot bar (image_ed718bad.png, 98x34).
 * Masked strictly to the diamond outline + inner blade so 3D game scenery in the 4 corners never degrades ZNCC.
 */
const SHOT_SWORD_ANCHOR_TEMPLATE: TemplateCropDef = {
  id: 'shots_anchor',
  src: '/assets/aistudio/image_ed718bad.png',
  x: 0,
  y: 4,
  w: 23,
  h: 26,
  mask: (nx, ny) => Math.abs((nx - 0.48) / 0.49) + Math.abs((ny - 0.50) / 0.49) <= 1.06,
  preferredRegions: [{ x: 0.0, y: 0.35, w: 0.96, h: 0.65 }],
  minScore: 0.48,
};

/**
 * Full structural shot-bar template (x=0..97, y=2..29, 98x28) matching ONLY invariant HUD chrome:
 * diamond sword emblem + horizontal connectors + the 2px metallic outer borders of Slot 1 & Slot 2.
 * Both 3D background and inner shot icons/digits are masked out so matching works whether shots are
 * full, 99+, low, dimmed, purple, blue, orange, or completely empty.
 */
const SHOT_PANEL_FRAME_TEMPLATE: TemplateCropDef = {
  id: 'shots_panel_frame',
  src: '/assets/aistudio/image_ed718bad.png',
  x: 0,
  y: 2,
  w: 98,
  h: 28,
  mask: (nx, ny) => {
    const px = nx * 98;
    const py = ny * 28;
    // Diamond sword emblem (x=0..22, y=2..27 inside crop)
    if (px <= 22.5) {
      const dx = Math.abs((px - 10.8) / 11.2);
      const dy = Math.abs((py - 14.2) / 12.2);
      return dx + dy <= 1.06;
    }
    // Connector line between diamond and Slot 1 (x=22..36, y=13..17)
    if (px > 22.5 && px < 36) {
      return py >= 12.5 && py <= 16.8;
    }
    // Slot 1 outer metallic frame ONLY (x=36..64, y=0..27; inner x=39..61, y=3..24 masked out)
    if (px >= 36 && px <= 64.5) {
      const inInner = px >= 39 && px <= 61.5 && py >= 3.2 && py <= 24.5;
      return !inInner;
    }
    // Connector line between Slot 1 and Slot 2 (x=64.5..68, y=13..17)
    if (px > 64.5 && px < 68) {
      return py >= 12.5 && py <= 16.8;
    }
    // Slot 2 outer metallic frame ONLY (x=68..96.5, y=0..27; inner x=71..93.5, y=3..24 masked out)
    if (px >= 68 && px <= 96.8) {
      const inInner = px >= 71 && px <= 93.5 && py >= 3.2 && py <= 24.5;
      return !inInner;
    }
    return false;
  },
  minScore: 0.50,
};

/**
 * Dual metallic square slot frames ONLY (x=36..96, y=2..29, 61x28) — used both to confirm
 * diamond candidates and as a fallback if the left sword emblem is clipped or overlapped.
 */
const SHOT_DUAL_SLOTS_FRAME_TEMPLATE: TemplateCropDef = {
  id: 'shots_dual_slots',
  src: '/assets/aistudio/image_ed718bad.png',
  x: 36,
  y: 2,
  w: 61,
  h: 28,
  mask: (nx, ny) => {
    const px = nx * 61;
    const py = ny * 28;
    // Slot 1 border (0..28.5)
    if (px <= 28.5) {
      const inInner = px >= 3 && px <= 25.5 && py >= 3.2 && py <= 24.5;
      return !inInner;
    }
    // Connector (28.5..32)
    if (px > 28.5 && px < 32) {
      return py >= 12.5 && py <= 16.8;
    }
    // Slot 2 border (32..60.8)
    const inInner = px >= 35 && px <= 57.5 && py >= 3.2 && py <= 24.5;
    return !inInner;
  },
  preferredRegions: [{ x: 0.0, y: 0.48, w: 1.0, h: 0.52 }],
  minScore: 0.62,
};

interface ShotBarDetection {
  panelX: number;
  panelY: number;
  scale: number;
  score: number;
}

function detectShotBarSlots(
  frame: RawPatch,
  swordRef: HTMLImageElement,
  baseScales: number[],
  detectedHudScale: number | null,
): ShotBarDetection | null {
  // Build dense scale list prioritizing detected HUD scale (±5%) + common L2 UI scales
  const rawScales: number[] = [];
  if (detectedHudScale !== null) {
    rawScales.push(
      detectedHudScale,
      Number((detectedHudScale * 0.96).toFixed(2)),
      Number((detectedHudScale * 1.04).toFixed(2)),
      Number((detectedHudScale * 0.91).toFixed(2)),
      Number((detectedHudScale * 1.09).toFixed(2)),
    );
  }
  rawScales.push(
    ...baseScales,
    1.0,
    0.92,
    1.08,
    0.85,
    0.78,
    1.15,
    1.25,
    0.70,
    0.64,
    1.35,
  );
  const candidateScales = Array.from(
    new Set(rawScales.map((s) => Number(s.toFixed(2)))),
  ).filter((s) => s >= 0.50 && s <= 1.65);

  const panelTplCache = new Map<number, CompiledTemplate | null>();
  const dualTplCache = new Map<number, CompiledTemplate | null>();

  const getPanelTpl = (scale: number): CompiledTemplate | null => {
    const key = Math.round(scale * 100);
    if (panelTplCache.has(key)) return panelTplCache.get(key) ?? null;
    const tw = Math.max(24, Math.round(SHOT_PANEL_FRAME_TEMPLATE.w * scale));
    const th = Math.max(10, Math.round(SHOT_PANEL_FRAME_TEMPLATE.h * scale));
    const patch = extractPatch(
      swordRef,
      SHOT_PANEL_FRAME_TEMPLATE.x,
      SHOT_PANEL_FRAME_TEMPLATE.y,
      SHOT_PANEL_FRAME_TEMPLATE.w,
      SHOT_PANEL_FRAME_TEMPLATE.h,
      tw,
      th,
    );
    const tpl = patch ? compileTemplate(patch, SHOT_PANEL_FRAME_TEMPLATE.mask, 1) : null;
    panelTplCache.set(key, tpl);
    return tpl;
  };

  const getDualTpl = (scale: number): CompiledTemplate | null => {
    const key = Math.round(scale * 100);
    if (dualTplCache.has(key)) return dualTplCache.get(key) ?? null;
    const tw = Math.max(18, Math.round(SHOT_DUAL_SLOTS_FRAME_TEMPLATE.w * scale));
    const th = Math.max(10, Math.round(SHOT_DUAL_SLOTS_FRAME_TEMPLATE.h * scale));
    const patch = extractPatch(
      swordRef,
      SHOT_DUAL_SLOTS_FRAME_TEMPLATE.x,
      SHOT_DUAL_SLOTS_FRAME_TEMPLATE.y,
      SHOT_DUAL_SLOTS_FRAME_TEMPLATE.w,
      SHOT_DUAL_SLOTS_FRAME_TEMPLATE.h,
      tw,
      th,
    );
    const tpl = patch ? compileTemplate(patch, SHOT_DUAL_SLOTS_FRAME_TEMPLATE.mask, 1) : null;
    dualTplCache.set(key, tpl);
    return tpl;
  };

  const verifyPeaks = (peaks: MatchResult[]): ShotBarDetection | null => {
    let bestDet: ShotBarDetection | null = null;
    let bestCombined = -1;

    for (const peak of peaks) {
      const fineScales = [
        peak.scale,
        Number((peak.scale * 0.96).toFixed(2)),
        Number((peak.scale * 1.04).toFixed(2)),
      ];

      for (const s of fineScales) {
        if (s < 0.50 || s > 1.65) continue;
        const panelTpl = getPanelTpl(s);
        const dualTpl = getDualTpl(s);
        if (!panelTpl || !dualTpl) continue;

        const approxPanelX = Math.round(peak.x);
        const approxPanelY = Math.round(peak.y - 2 * s);
        const maxPx = frame.w - panelTpl.w;
        const maxPy = frame.h - panelTpl.h;
        if (maxPx < 0 || maxPy < 0) continue;

        const rx0 = Math.max(0, approxPanelX - 3);
        const ry0 = Math.max(0, approxPanelY - 3);
        const rx1 = Math.min(maxPx, approxPanelX + 3);
        const ry1 = Math.min(maxPy, approxPanelY + 3);
        if (rx1 < rx0 || ry1 < ry0) continue;

        let localBestPanel = -1;
        let localBestDual = -1;
        let localBestX = approxPanelX;
        let localBestY = approxPanelY;

        for (let py = ry0; py <= ry1; py += 1) {
          for (let px = rx0; px <= rx1; px += 1) {
            const ps = scoreAt(frame, panelTpl, px, py);
            if (ps > localBestPanel) {
              localBestPanel = ps;
              localBestX = px;
              localBestY = py;
            }
          }
        }

        const dualX = Math.round(localBestX + 36 * s);
        if (dualX >= 0 && dualX + dualTpl.w <= frame.w && localBestY + dualTpl.h <= frame.h) {
          localBestDual = scoreAt(frame, dualTpl, dualX, localBestY);
        }

        const confirmed =
          (peak.score >= 0.48 && (localBestPanel >= 0.49 || localBestDual >= 0.48)) ||
          localBestPanel >= 0.64 ||
          peak.score >= 0.80;

        if (!confirmed) continue;

        const combined =
          0.40 * peak.score +
          0.38 * Math.max(0, localBestPanel) +
          0.22 * Math.max(0, localBestDual);

        if (combined > bestCombined) {
          bestCombined = combined;
          bestDet = {
            panelX: localBestX,
            panelY: localBestY,
            scale: s,
            score: combined,
          };
        }
      }
    }

    return bestDet;
  };

  // Stage 1 + 2: Search bottom & mid HUD first (fast, covers 95%+ of L2 HUD placements)
  const primaryPeaks = findTemplateTopPeaks(
    frame,
    swordRef,
    SHOT_SWORD_ANCHOR_TEMPLATE,
    candidateScales,
    18,
  );
  const verifiedPrimary = verifyPeaks(primaryPeaks);
  if (verifiedPrimary && verifiedPrimary.score >= 0.56) {
    return verifiedPrimary;
  }

  // Stage 3: Full-screen fallback in case the player dragged the shot bar to the top of the screen
  const fullPeaks = findTemplateTopPeaks(
    frame,
    swordRef,
    {
      ...SHOT_SWORD_ANCHOR_TEMPLATE,
      preferredRegions: [{ x: 0.0, y: 0.0, w: 0.96, h: 0.42 }],
      minScore: 0.52,
    },
    candidateScales,
    12,
  );
  const verifiedFull = verifyPeaks(fullPeaks);
  if (verifiedFull && (!verifiedPrimary || verifiedFull.score > verifiedPrimary.score)) {
    return verifiedFull;
  }
  if (verifiedPrimary) {
    return verifiedPrimary;
  }

  // Stage 4: Direct dual-slot border fallback (works even if the diamond sword is clipped/covered)
  const dualMatch = findTemplateInFrame(
    frame,
    swordRef,
    SHOT_DUAL_SLOTS_FRAME_TEMPLATE,
    candidateScales.slice(0, 8),
  );
  if (dualMatch) {
    return {
      panelX: dualMatch.x - 36 * dualMatch.scale,
      panelY: dualMatch.y,
      scale: dualMatch.scale,
      score: dualMatch.score,
    };
  }

  return null;
}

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
      Number((baseScale * 0.85).toFixed(2)),
      Number((baseScale * 0.78).toFixed(2)),
      Number((baseScale * 0.72).toFixed(2)),
      Number((baseScale * 0.67).toFixed(2)),
      Number((baseScale * 0.92).toFixed(2)),
      Number((baseScale * 1.12).toFixed(2)),
      Number((baseScale * 1.25).toFixed(2)),
      Number((baseScale * 0.60).toFixed(2)),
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

  const [levelRef, expRef, adenaRef, coinsRef, bagRef, swordRef, ...cnsRefs] = await Promise.all([
    loadRefImage(LEVEL_TEMPLATE.src),
    loadRefImage(EXP_LABEL_TEMPLATE.src),
    loadRefImage(ADENA_ICON_TEMPLATE.src),
    loadRefImage(COINS_ICON_TEMPLATE.src),
    loadRefImage(INVENTORY_BAG_ICON_TEMPLATE.src),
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
      // Use structural HUD divider detection so EXP % stops cleanly before the next bar cell (e.g. bonus %)
      zones.expPercent = refineHudBarCellRect(frame, m, greenBarY, {
        iconGapRatio: 0.18,
        minWidthMult: 2.4,
        defaultWidthMult: 4.1,
        maxWidthMult: 5.8,
      });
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
      // Crop full inner dark shield area (gives breathing room for 2-3 digit levels & small windows;
      // preprocessLevelZone's border BFS cleanly strips any gold corner brackets on the perimeter)
      zones.level = clampRect(
        m.x + m.w * 0.16,
        m.y + m.h * 0.20,
        m.w * 0.68,
        m.h * 0.60,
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

      // Detect Inventory Bag icon right of Adena on the same bar to hard-cap Adena before "88/254"
      let bagRightCap: number | undefined;
      if (bagRef) {
        const bagSearchX0 = Math.min(fw - 16, m.x + Math.round(m.w * 2.6));
        const bagSearchX1 = Math.min(fw, m.x + Math.round(m.w * 8.2));
        const bagSearchY0 = Math.max(0, m.y - Math.max(12, Math.round(m.h * 0.9)));
        const bagSearchY1 = Math.min(fh, m.y + Math.max(24, Math.round(m.h * 1.9)));
        if (bagSearchX1 - bagSearchX0 >= 16 && bagSearchY1 - bagSearchY0 >= 12) {
          const bagRegion: NormalizedRect = {
            x: bagSearchX0 / fw,
            y: bagSearchY0 / fh,
            w: (bagSearchX1 - bagSearchX0) / fw,
            h: (bagSearchY1 - bagSearchY0) / fh,
          };
          const bagScales = Array.from(
            new Set([
              Number(m.scale.toFixed(2)),
              Number((m.scale * 0.94).toFixed(2)),
              Number((m.scale * 1.06).toFixed(2)),
              ...getScales(),
            ]),
          ).filter((s) => s >= 0.45 && s <= 2.0);
          const bagMatch = findTemplateInFrame(
            frame,
            bagRef,
            { ...INVENTORY_BAG_ICON_TEMPLATE, preferredRegions: [bagRegion] },
            bagScales,
            true,
          );
          if (bagMatch && bagMatch.x > m.x + m.w * 2.4) {
            bagRightCap = bagMatch.x - 2;
          }
        }
      }

      // Detect exact vertical cell divider after Adena (capped strictly before Inventory Bag)
      zones.adena = refineHudBarCellRect(frame, m, greenBarY, {
        iconGapRatio: 0.20,
        minWidthMult: 2.8,
        defaultWidthMult: 4.4,
        maxWidthMult: 6.2,
        hardMaxRightX: bagRightCap,
      });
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
      // If Adena sits to the right on the same bar, cap Coins strictly before the divider left of Adena
      const adenaRightCap =
        adenaMatch &&
        adenaMatch.x > m.x + m.w &&
        Math.abs(adenaMatch.y - m.y) <= Math.max(24, m.h * 1.5)
          ? adenaMatch.x - 2
          : undefined;
      zones.coins = refineHudBarCellRect(frame, m, greenBarY, {
        iconGapRatio: 0.26,
        minWidthMult: 2.8,
        defaultWidthMult: 5.2,
        maxWidthMult: 7.8,
        hardMaxRightX: adenaRightCap,
      });
      scores.coins = Number(m.score.toFixed(2));
      foundLabels.push('Монеты');
    }
  }

  // 5. Soulshots (left) & Spiritshots (right) via diamond-masked anchor + full dual-slot frame verification
  if (swordRef && (options.showSoulshots || options.showSpiritshots)) {
    const shotBar = detectShotBarSlots(frame, swordRef, getScales(), detectedHudScale);
    if (shotBar) {
      const s = shotBar.scale;
      // Exact slot frames in image_ed718bad.png (panel origin x=0, y=2):
      // Slot 1 (Soulshots): x=36..64 (w=29), y=2..29 (h=28)
      // Slot 2 (Spiritshots): x=68..96 (w=29), y=2..29 (h=28)
      const slotW = 29 * s;
      const slotH = 28 * s;
      const slotY = shotBar.panelY;
      if (options.showSoulshots) {
        zones.soulshots = clampRect(shotBar.panelX + 36 * s, slotY, slotW, slotH, fw, fh);
        scores.soulshots = Number(shotBar.score.toFixed(2));
        foundLabels.push('Заряды Души');
      }
      if (options.showSpiritshots) {
        zones.spiritshots = clampRect(shotBar.panelX + 68 * s, slotY, slotW, slotH, fw, fh);
        scores.spiritshots = Number(shotBar.score.toFixed(2));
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
