import { COIN_LABELS, COIN_SHORT_LABELS } from '../constants';
import type {
  Character,
  CharacterCombatType,
  CharacterConsumableEntry,
  CharacterTrackerSnapshot,
  CharacterTrackerState,
  FarmItemEntry,
  ServerChronicle,
  TimerItem,
} from '../types';
import { createId } from './format';

const MAGIC_CLASS_PATTERNS = [
  /архимаг/i,
  /пожиратель душ/i,
  /магистр магии/i,
  /повелитель бури/i,
  /инквизитор/i,
  /feoh/i,
  /archmage/i,
  /soultaker/i,
  /mystic muse/i,
  /storm screamer/i,
  /soul hound/i,
  /кардинал/i,
  /жрец/i,
  /aeore/i,
  /cardinal/i,
  /saint/i,
  /чернокнижник/i,
  /мастер стихий/i,
  /владыка теней/i,
  /wynn/i,
  /arcana lord/i,
  /elemental master/i,
  /elemental weaver/i,
  /spectral master/i,
  /громовержец/i,
  /sayha/i,
  /storm blaster/i,
  /деспот/i,
  /глас судьбы/i,
  /dominator/i,
  /doomcryer/i,
  /апостол/i,
  /hierophant/i,
  /маг/i,
  /волшебник/i,
  /некромант/i,
  /колдун/i,
  /бишоп/i,
  /епископ/i,
  /пророк/i,
  /овер/i,
  /варк/i,
  /wizard/i,
  /sorcerer/i,
  /spellsinger/i,
  /spellhowler/i,
  /bishop/i,
  /prophet/i,
  /warlock/i,
];

const HYBRID_CLASS_PATTERNS = [
  /виртуоз/i,
  /sword muse/i,
  /призрачный танцор/i,
  /spectral dancer/i,
  /мастер иллюзий/i,
  /ertias/i,
];

export function inferCombatType(character: Pick<Character, 'charClass' | 'crest'>): CharacterCombatType {
  const cls = (character.charClass || '').trim();
  if (cls) {
    if (MAGIC_CLASS_PATTERNS.some((re) => re.test(cls))) return 'magic';
    if (HYBRID_CLASS_PATTERNS.some((re) => re.test(cls))) return 'hybrid';
  }
  if (character.crest === 'mage') return 'magic';
  return 'physical';
}

export function getEffectiveCombatType(character: Character): CharacterCombatType {
  return character.tracker?.combatType ?? inferCombatType(character);
}

export function showsSoulshots(combatType: CharacterCombatType): boolean {
  return combatType === 'physical' || combatType === 'hybrid';
}

export function showsSpiritshots(combatType: CharacterCombatType): boolean {
  return combatType === 'magic' || combatType === 'hybrid';
}

export function getCoinLabel(chronicle?: ServerChronicle): string {
  return COIN_LABELS[chronicle === 'essence' ? 'essence' : 'main'];
}

export function getCoinShortLabel(chronicle?: ServerChronicle): string {
  return COIN_SHORT_LABELS[chronicle === 'essence' ? 'essence' : 'main'];
}

export function getOrCreateTracker(character: Character): CharacterTrackerState {
  if (character.tracker) {
    return character.tracker;
  }
  return {
    expPercent: 0,
    expRaw: null,
    adena: 0,
    coins: 0,
    soulshots: 0,
    spiritshots: 0,
    consumables: [],
    history: [],
    updatedAtMs: Date.now(),
  };
}

export function countLowStockItems(character: Character): number {
  const tracker = character.tracker;
  if (!tracker) return 0;
  const combatType = getEffectiveCombatType(character);
  let low = 0;
  if (
    showsSoulshots(combatType) &&
    typeof tracker.soulshotsLowThreshold === 'number' &&
    tracker.soulshotsLowThreshold > 0 &&
    tracker.soulshots <= tracker.soulshotsLowThreshold
  ) {
    low += 1;
  }
  if (
    showsSpiritshots(combatType) &&
    typeof tracker.spiritshotsLowThreshold === 'number' &&
    tracker.spiritshotsLowThreshold > 0 &&
    tracker.spiritshots <= tracker.spiritshotsLowThreshold
  ) {
    low += 1;
  }
  for (const item of tracker.consumables) {
    if (
      typeof item.lowThreshold === 'number' &&
      item.lowThreshold > 0 &&
      item.count <= item.lowThreshold
    ) {
      low += 1;
    }
  }
  return low;
}

export function isShotLow(count: number, threshold?: number): boolean {
  return typeof threshold === 'number' && threshold > 0 && count <= threshold;
}

export function formatFullNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Math.round(value).toLocaleString('ru-RU');
}

export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000_000_000) {
    return `${sign}${(abs / 1_000_000_000_000).toFixed(abs >= 10_000_000_000_000 ? 1 : 2).replace(/\.0+$/, '').replace(/(\.\d)0$/, '$1')} трлн`;
  }
  if (abs >= 1_000_000_000) {
    return `${sign}${(abs / 1_000_000_000).toFixed(abs >= 10_000_000_000 ? 1 : 2).replace(/\.0+$/, '').replace(/(\.\d)0$/, '$1')} млрд`;
  }
  if (abs >= 1_000_000) {
    return `${sign}${(abs / 1_000_000).toFixed(abs >= 10_000_000 ? 1 : 2).replace(/\.0+$/, '').replace(/(\.\d)0$/, '$1')} млн`;
  }
  if (abs >= 10_000) {
    return `${sign}${(abs / 1_000).toFixed(abs >= 100_000 ? 0 : 1).replace(/\.0$/, '')} тыс`;
  }
  return `${sign}${Math.round(abs).toLocaleString('ru-RU')}`;
}

export function formatExpPercent(pct: number): string {
  if (!Number.isFinite(pct)) return '0.00%';
  const clamped = Math.max(0, Math.min(100, pct));
  return `${clamped.toFixed(2)}%`;
}

export function formatSignedDelta(value: number, compact = true): string {
  if (!Number.isFinite(value) || value === 0) return '0';
  const prefix = value > 0 ? '+' : '';
  return `${prefix}${compact ? formatCompactNumber(value) : formatFullNumber(value)}`;
}

/**
 * Parses flexible L2 numeric inputs like "1 500 000", "25кк", "1.5kkk", "500k", "-10к".
 */
export function parseFlexibleNumber(input: string, allowNegative = false): number | null {
  const cleaned = input.trim().toLowerCase().replace(/\s+/g, '').replace(/,/g, '.');
  if (!cleaned) return null;
  const match = /^([+-]?\d+(?:\.\d+)?)(ккк|kkk|b|кк|kk|m|к|k)?$/.exec(cleaned);
  if (!match) return null;
  const num = Number(match[1]);
  if (!Number.isFinite(num)) return null;
  const suffix = match[2];
  let multiplier = 1;
  if (suffix === 'ккк' || suffix === 'kkk' || suffix === 'b') multiplier = 1_000_000_000;
  else if (suffix === 'кк' || suffix === 'kk' || suffix === 'm') multiplier = 1_000_000;
  else if (suffix === 'к' || suffix === 'k') multiplier = 1_000;
  const result = Math.round(num * multiplier);
  if (!allowNegative && result < 0) return 0;
  return result;
}

export function parseExpPercent(input: string): number | null {
  const cleaned = input.trim().replace(/%/g, '').replace(/\s+/g, '').replace(/,/g, '.');
  if (!cleaned) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;
  return Math.max(0, Math.min(100, Number(num.toFixed(4))));
}

export function createTrackerSnapshot(
  character: Character,
  note?: string,
): CharacterTrackerSnapshot {
  const tracker = getOrCreateTracker(character);
  const combatType = getEffectiveCombatType(character);
  return {
    id: createId('snap'),
    recordedAtMs: Date.now(),
    level: character.level,
    expPercent: tracker.expPercent,
    expRaw: tracker.expRaw ?? null,
    adena: tracker.adena,
    coins: tracker.coins,
    soulshots: showsSoulshots(combatType) ? tracker.soulshots : null,
    spiritshots: showsSpiritshots(combatType) ? tracker.spiritshots : null,
    ...(note && note.trim() ? { note: note.trim().slice(0, 140) } : {}),
  };
}

export interface TrackerDelta {
  level: number;
  expPercent: number;
  adena: number;
  coins: number;
  soulshots: number | null;
  spiritshots: number | null;
}

export function computeDelta(
  current: {
    level: number;
    expPercent: number;
    adena: number;
    coins: number;
    soulshots?: number | null;
    spiritshots?: number | null;
  },
  previous: CharacterTrackerSnapshot | undefined,
): TrackerDelta | null {
  if (!previous) return null;
  return {
    level: current.level - previous.level,
    expPercent: Number((current.expPercent - previous.expPercent).toFixed(2)),
    adena: current.adena - previous.adena,
    coins: current.coins - previous.coins,
    soulshots:
      typeof current.soulshots === 'number' && typeof previous.soulshots === 'number'
        ? current.soulshots - previous.soulshots
        : null,
    spiritshots:
      typeof current.spiritshots === 'number' && typeof previous.spiritshots === 'number'
        ? current.spiritshots - previous.spiritshots
        : null,
  };
}

export interface TimerDeductionEvent {
  charId: string;
  charName: string;
  consumableName: string;
  deducted: number;
  remaining: number;
  isLow: boolean;
  timerTitle: string;
}

/**
 * Deducts consumables linked to any of the provided timer IDs.
 * Applies to characters matching the timer's scope (global on same server, or explicitly assigned).
 */
export function applyTimerDeductionsToCharacters(
  characters: Character[],
  timers: TimerItem[],
  triggeredTimerIds: Iterable<string>,
  nowMs: number,
): { characters: Character[]; events: TimerDeductionEvent[]; changed: boolean } {
  const idSet = new Set(triggeredTimerIds);
  if (idSet.size === 0) return { characters, events: [], changed: false };

  const timerById = new Map<string, TimerItem>();
  for (const t of timers) {
    if (idSet.has(t.id)) timerById.set(t.id, t);
  }
  if (timerById.size === 0) return { characters, events: [], changed: false };

  let changed = false;
  const events: TimerDeductionEvent[] = [];

  const nextCharacters = characters.map((ch) => {
    const tracker = ch.tracker;
    if (!tracker || tracker.consumables.length === 0) return ch;

    let charChanged = false;
    const nextConsumables = tracker.consumables.map((item) => {
      if (!item.linkedTimerId) return item;
      const timer = timerById.get(item.linkedTimerId);
      if (!timer) return item;

      // Respect server isolation & timer assignment scope
      if (timer.serverId && ch.serverId && timer.serverId !== ch.serverId) return item;
      if (timer.scope !== 'global' && !timer.characterIds.includes(ch.id)) return item;

      // Skip if user explicitly set pure manual mode
      if (item.trackingMode === 'manual') return item;

      const qty = Math.max(1, Math.round(item.consumePerCycle ?? 1));
      const nextCount = Math.max(0, item.count - qty);
      const actualDeducted = item.count - nextCount;

      charChanged = true;
      changed = true;
      events.push({
        charId: ch.id,
        charName: ch.name,
        consumableName: item.name,
        deducted: actualDeducted,
        remaining: nextCount,
        isLow: isShotLow(nextCount, item.lowThreshold),
        timerTitle: timer.title,
      });

      return {
        ...item,
        count: nextCount,
        lastSyncedAtMs: nowMs,
        lastSyncedSource: 'timer' as const,
      };
    });

    if (!charChanged) return ch;
    return {
      ...ch,
      tracker: {
        ...tracker,
        consumables: nextConsumables,
        updatedAtMs: nowMs,
      },
    };
  });

  return { characters: changed ? nextCharacters : characters, events, changed };
}

function simplifyConsumableKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^a-zа-я0-9\s]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function nameMatchScore(a: string, b: string): number {
  const na = simplifyConsumableKey(a);
  const nb = simplifyConsumableKey(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) {
    const ratio = Math.min(na.length, nb.length) / Math.max(na.length, nb.length);
    return 0.65 + ratio * 0.3;
  }
  const ta = new Set(na.split(' ').filter((w) => w.length >= 2));
  const tb = new Set(nb.split(' ').filter((w) => w.length >= 2));
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const w of ta) {
    if (tb.has(w)) shared += 1;
  }
  if (shared === 0) return 0;
  return shared / Math.max(ta.size, tb.size);
}

export interface InventoryMatchResult {
  matchedUpdates: Record<string, { count: number; matchedName: string; score: number }>;
  unmatchedItems: FarmItemEntry[];
}

/**
 * Matches OCR-scanned inventory/items rows against a character's consumables list.
 */
export function matchInventoryItemsToConsumables(
  consumables: CharacterConsumableEntry[],
  scannedItems: FarmItemEntry[],
): InventoryMatchResult {
  const matchedUpdates: Record<string, { count: number; matchedName: string; score: number }> = {};
  const usedScanIdx = new Set<number>();

  for (const cns of consumables) {
    // Skip items explicitly locked to manual or timer-only mode
    if (cns.trackingMode === 'manual' || cns.trackingMode === 'timer') continue;
    let bestIdx = -1;
    let bestScore = 0;
    for (let i = 0; i < scannedItems.length; i += 1) {
      if (usedScanIdx.has(i)) continue;
      const sc = nameMatchScore(cns.name, scannedItems[i].name);
      if (sc > bestScore) {
        bestScore = sc;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0 && bestScore >= 0.6) {
      usedScanIdx.add(bestIdx);
      matchedUpdates[cns.id] = {
        count: scannedItems[bestIdx].count,
        matchedName: scannedItems[bestIdx].name,
        score: bestScore,
      };
    }
  }

  const unmatchedItems = scannedItems.filter((_, idx) => !usedScanIdx.has(idx));
  return { matchedUpdates, unmatchedItems };
}

