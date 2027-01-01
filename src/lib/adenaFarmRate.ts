import type { Character } from '../types';

export interface AdenaRateSample {
  tsMs: number;
  byCharId: Record<string, number>;
}

export interface AdenaFarmRateStats {
  /** Estimated Adena/hour across unique requested characters, or null while collecting (< 15s) */
  adenaPerHour: number | null;
  /** Net cleaned Adena farmed over the observed window */
  totalFarmedInWindow: number;
  /** Observed window duration in seconds */
  windowSeconds: number;
  /** Observed window duration in minutes */
  windowMinutes: number;
  /** Number of characters with positive cleaned farm in the window */
  activeFarmingChars: number;
  /** Number of paired inter-character transfers neutralized */
  filteredTransfersCount: number;
  /** Number of negative spend/expense steps ignored */
  filteredExpensesCount: number;
  /** Number of unpaired sudden spikes (sales/mail) ignored */
  filteredSpikesCount: number;
  /** Timestamp of the latest recorded sample */
  lastSampleAtMs: number | null;
}

const STORAGE_KEY_PREFIX = 'aden_adena_rate_samples_v1:';
export const ADENA_RATE_SAMPLE_INTERVAL_MS = 15_000;
const MAX_WINDOW_MS = 60 * 60 * 1000; // 60-minute rolling window
const MAX_SAMPLES = 260;
const MIN_ELAPSED_MS = 14_000;

// Thresholds for transfer, expense, and windfall filtering
const TRANSFER_MIN_AMOUNT = 50_000;
const TRANSFER_TIME_WINDOW_MS = 2 * 60 * 1000; // ±2 minutes (handles mail pickup & cloud sync lag)
const TRANSFER_RATIO_MIN = 0.84; // allows mail fee + concurrent mob farm during the same window
const EXPENSE_REPORT_THRESHOLD = 10_000;
const SPIKE_MIN_ABSOLUTE_PER_MIN = 5_000_000; // 5M/min (~300M/hr on one window) floor before ratio spike triggers
const SPIKE_MIN_STEP_DELTA = 3_000_000; // require at least 3M in a single step so normal 15s drops aren't flagged
const SPIKE_MEDIAN_MULTIPLIER = 6;
const COLD_START_SPIKE_DELTA = 15_000_000; // >=15M in a single step without baseline -> likely trade/mail

function getStorageKey(serverId: string): string {
  return `${STORAGE_KEY_PREFIX}${serverId}`;
}

function pruneSamples(samples: AdenaRateSample[], nowMs: number): AdenaRateSample[] {
  const cutoff = nowMs - (MAX_WINDOW_MS + 5 * 60 * 1000);
  const valid = samples
    .filter(
      (s) =>
        s &&
        typeof s.tsMs === 'number' &&
        Number.isFinite(s.tsMs) &&
        s.tsMs >= cutoff &&
        s.tsMs <= nowMs + 60_000 &&
        s.byCharId &&
        typeof s.byCharId === 'object',
    )
    .sort((a, b) => a.tsMs - b.tsMs);
  return valid.length > MAX_SAMPLES ? valid.slice(valid.length - MAX_SAMPLES) : valid;
}

export function loadAdenaRateSamples(serverId: string, nowMs = Date.now()): AdenaRateSample[] {
  if (typeof window === 'undefined' || !serverId) return [];
  try {
    const raw = window.localStorage.getItem(getStorageKey(serverId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return pruneSamples(parsed as AdenaRateSample[], nowMs);
  } catch {
    return [];
  }
}

function saveAdenaRateSamples(serverId: string, samples: AdenaRateSample[]): void {
  if (typeof window === 'undefined' || !serverId) return;
  try {
    window.localStorage.setItem(getStorageKey(serverId), JSON.stringify(samples));
  } catch {
    // Ignore storage quota errors
  }
}

function buildSnapshotMap(characters: Character[]): Record<string, number> {
  const byCharId: Record<string, number> = {};
  for (const ch of characters) {
    const val = ch.tracker?.adena;
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      byCharId[ch.id] = Math.round(val);
    }
  }
  return byCharId;
}

/**
 * Appends a 15-second Adena snapshot for all characters on the server (if at least ~13s elapsed
 * since the previous sample, or if this is the initial baseline sample).
 */
export function recordAdenaRateSample(
  serverId: string,
  characters: Character[],
  nowMs = Date.now(),
  existing?: AdenaRateSample[],
): AdenaRateSample[] {
  if (!serverId) return [];
  const base = pruneSamples(existing ?? loadAdenaRateSamples(serverId, nowMs), nowMs);
  const byCharId = buildSnapshotMap(characters);
  if (Object.keys(byCharId).length === 0) return base;

  const last = base[base.length - 1];
  if (last && nowMs - last.tsMs < ADENA_RATE_SAMPLE_INTERVAL_MS - 2000) {
    return base;
  }

  const next = pruneSamples([...base, { tsMs: nowMs, byCharId }], nowMs);
  saveAdenaRateSamples(serverId, next);
  return next;
}

/** Resets the rolling Adena/hour measurement baseline to current character balances right now. */
export function resetAdenaRateSamples(
  serverId: string,
  characters: Character[],
  nowMs = Date.now(),
): AdenaRateSample[] {
  if (!serverId) return [];
  const byCharId = buildSnapshotMap(characters);
  const next: AdenaRateSample[] = Object.keys(byCharId).length > 0 ? [{ tsMs: nowMs, byCharId }] : [];
  saveAdenaRateSamples(serverId, next);
  return next;
}

interface StepDelta {
  stepIdx: number;
  tsMs: number;
  charId: string;
  dtMs: number;
  delta: number;
}

/**
 * Computes robust Adena/hour for a set of characters while filtering out:
 * 1) Paired inter-character transfers across ALL characters on the server (within ±2 min),
 * 2) Large & small expenses (negative deltas),
 * 3) Unpaired one-off windfalls (market sales / mail from untracked alts).
 */
export function computeAdenaFarmRateForCharacters(
  allServerSamples: AdenaRateSample[],
  targetCharIds: Iterable<string>,
  nowMs = Date.now(),
): AdenaFarmRateStats {
  const targetSet = new Set(targetCharIds);
  const samples = pruneSamples(allServerSamples, nowMs).filter(
    (s) => nowMs - s.tsMs <= MAX_WINDOW_MS + 60_000,
  );
  const lastSampleAtMs = samples.length > 0 ? samples[samples.length - 1].tsMs : null;

  if (samples.length < 2 || targetSet.size === 0) {
    return {
      adenaPerHour: null,
      totalFarmedInWindow: 0,
      windowSeconds: 0,
      windowMinutes: 0,
      activeFarmingChars: 0,
      filteredTransfersCount: 0,
      filteredExpensesCount: 0,
      filteredSpikesCount: 0,
      lastSampleAtMs,
    };
  }

  // 1. Collect all step-to-step deltas across ALL characters on the server (needed to pair cross-group transfers)
  const allSteps: StepDelta[] = [];
  const charTimeBounds = new Map<string, { firstTs: number; lastTs: number }>();

  for (let i = 0; i < samples.length; i += 1) {
    const cur = samples[i];
    for (const [charId, val] of Object.entries(cur.byCharId)) {
      const bounds = charTimeBounds.get(charId);
      if (!bounds) {
        charTimeBounds.set(charId, { firstTs: cur.tsMs, lastTs: cur.tsMs });
      } else {
        bounds.lastTs = cur.tsMs;
      }
      if (i > 0) {
        const prev = samples[i - 1];
        const prevVal = prev.byCharId[charId];
        const dtMs = cur.tsMs - prev.tsMs;
        // Skip huge offline gaps (> 15 min without samples) so returning next day doesn't distort rate
        if (typeof prevVal === 'number' && dtMs >= 5_000 && dtMs <= 15 * 60 * 1000) {
          allSteps.push({
            stepIdx: i,
            tsMs: cur.tsMs,
            charId,
            dtMs,
            delta: val - prevVal,
          });
        }
      }
    }
  }

  // 2. Neutralize paired inter-character transfers (A sends -X, B receives +X within ±2 min)
  let filteredTransfersCount = 0;
  const negIndices: number[] = [];
  for (let i = 0; i < allSteps.length; i += 1) {
    if (allSteps[i].delta <= -TRANSFER_MIN_AMOUNT) {
      negIndices.push(i);
    }
  }
  // Match largest negative drops first
  negIndices.sort((a, b) => allSteps[a].delta - allSteps[b].delta);

  for (const negIdx of negIndices) {
    const neg = allSteps[negIdx];
    const absNeg = Math.abs(neg.delta);
    if (absNeg < TRANSFER_MIN_AMOUNT) continue;

    let bestPosIdx = -1;
    let bestScore = -1;

    for (let j = 0; j < allSteps.length; j += 1) {
      const pos = allSteps[j];
      if (pos.charId === neg.charId) continue;
      if (pos.delta < TRANSFER_MIN_AMOUNT) continue;
      const timeDistMs = Math.abs(pos.tsMs - neg.tsMs);
      if (timeDistMs > TRANSFER_TIME_WINDOW_MS) continue;

      const lo = Math.min(absNeg, pos.delta);
      const hi = Math.max(absNeg, pos.delta);
      const ratio = lo / hi;
      if (ratio < TRANSFER_RATIO_MIN) continue;

      // Prefer closer in time and closer in exact amount
      const score = ratio - (timeDistMs / 60_000) * 0.03;
      if (score > bestScore) {
        bestScore = score;
        bestPosIdx = j;
      }
    }

    if (bestPosIdx >= 0) {
      const pos = allSteps[bestPosIdx];
      const transferAmt = Math.min(Math.abs(neg.delta), pos.delta);
      neg.delta += transferAmt;
      pos.delta -= transferAmt;
      if (targetSet.has(neg.charId) || targetSet.has(pos.charId)) {
        filteredTransfersCount += 1;
      }
    }
  }

  // 3. Per-character expense filtering & unpaired spike rejection for target characters
  const stepsByChar = new Map<string, StepDelta[]>();
  for (const st of allSteps) {
    if (!targetSet.has(st.charId)) continue;
    const list = stepsByChar.get(st.charId);
    if (list) list.push(st);
    else stepsByChar.set(st.charId, [st]);
  }

  let filteredExpensesCount = 0;
  let filteredSpikesCount = 0;
  let totalAdenaPerHour = 0;
  let totalFarmedInWindow = 0;
  let activeFarmingChars = 0;
  let hasValidElapsedChar = false;
  let maxObservedMs = 0;

  for (const charId of targetSet) {
    const bounds = charTimeBounds.get(charId);
    const charSteps = stepsByChar.get(charId) ?? [];
    let charElapsedMs = 0;
    for (const st of charSteps) {
      charElapsedMs += st.dtMs;
    }
    if (charElapsedMs === 0 && bounds) {
      const rawSpan = bounds.lastTs - bounds.firstTs;
      if (rawSpan >= MIN_ELAPSED_MS && rawSpan <= MAX_WINDOW_MS + 60_000) {
        charElapsedMs = rawSpan;
      }
    }

    if (charElapsedMs < MIN_ELAPSED_MS) continue;
    hasValidElapsedChar = true;
    if (charElapsedMs > maxObservedMs) maxObservedMs = charElapsedMs;

    // Collect moderate positive per-minute rates to estimate the character's normal median farm pace
    const positiveRatesPerMin: number[] = [];
    for (const st of charSteps) {
      if (st.delta > 0 && st.delta < COLD_START_SPIKE_DELTA) {
        const perMin = (st.delta / st.dtMs) * 60_000;
        positiveRatesPerMin.push(perMin);
      }
    }
    positiveRatesPerMin.sort((a, b) => a - b);
    const medianPerMin =
      positiveRatesPerMin.length > 0
        ? positiveRatesPerMin[Math.floor(positiveRatesPerMin.length / 2)]
        : 0;

    let charFarmed = 0;
    let charEffectiveMs = 0;
    let charCleanMs = 0;

    for (const st of charSteps) {
      if (st.delta < 0) {
        // Expense / spend — ignore negative delta; also exclude major spend intervals from clean denominator
        if (Math.abs(st.delta) >= EXPENSE_REPORT_THRESHOLD) {
          filteredExpensesCount += 1;
        } else {
          charCleanMs += st.dtMs;
        }
        charEffectiveMs += st.dtMs;
        continue;
      }

      if (st.delta === 0) {
        charEffectiveMs += st.dtMs;
        charCleanMs += st.dtMs;
        continue;
      }

      const perMin = (st.delta / st.dtMs) * 60_000;
      const isSpike =
        positiveRatesPerMin.length >= 3 && medianPerMin > 0
          ? st.delta >= SPIKE_MIN_STEP_DELTA &&
            perMin > Math.max(medianPerMin * SPIKE_MEDIAN_MULTIPLIER, SPIKE_MIN_ABSOLUTE_PER_MIN)
          : st.delta >= COLD_START_SPIKE_DELTA;

      if (isSpike) {
        filteredSpikesCount += 1;
        charEffectiveMs += st.dtMs;
        continue;
      }

      charFarmed += st.delta;
      charEffectiveMs += st.dtMs;
      charCleanMs += st.dtMs;
    }

    const denomMs = charCleanMs >= MIN_ELAPSED_MS ? charCleanMs : charEffectiveMs;
    if (denomMs >= MIN_ELAPSED_MS) {
      const rate = Math.round((charFarmed / denomMs) * 3_600_000);
      totalAdenaPerHour += rate;
      totalFarmedInWindow += charFarmed;
      if (charFarmed > 0) activeFarmingChars += 1;
    }
  }

  return {
    adenaPerHour: hasValidElapsedChar ? totalAdenaPerHour : null,
    totalFarmedInWindow: Math.round(totalFarmedInWindow),
    windowSeconds: maxObservedMs > 0 ? Math.max(1, Math.round(maxObservedMs / 1000)) : 0,
    windowMinutes: maxObservedMs > 0 ? Math.max(1, Math.round(maxObservedMs / 60_000)) : 0,
    activeFarmingChars,
    filteredTransfersCount,
    filteredExpensesCount,
    filteredSpikesCount,
    lastSampleAtMs,
  };
}
