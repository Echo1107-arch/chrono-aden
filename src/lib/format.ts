import { BUILT_IN_SOUNDS } from '../constants';
import type {
  AppSettings,
  Character,
  CharacterBoostStatus,
  CustomAudioMeta,
  TimerItem,
  TimerSoundSetting,
} from '../types';

export function createId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function formatCountdown(remainingMs: number): string {
  const isNegative = remainingMs < 0;
  const totalSec = Math.floor(Math.abs(remainingMs) / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;

  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');

  const prefix = isNegative ? '-' : '';
  if (days > 0) {
    return `${prefix}${days}д ${hh}:${mm}:${ss}`;
  }
  return `${prefix}${hh}:${mm}:${ss}`;
}

export function formatDurationCompact(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const parts: string[] = [];
  if (days > 0) parts.push(`${days} д`);
  if (hours > 0) parts.push(`${hours} ч`);
  if (minutes > 0 && days === 0) parts.push(`${minutes} мин`);
  if (parts.length === 0) parts.push(`${s % 60} с`);
  return parts.join(' ');
}

export function formatLeadMinutes(minutes: number): string {
  if (minutes >= 1440 && minutes % 1440 === 0) {
    return `${minutes / 1440} дн`;
  }
  if (minutes >= 60 && minutes % 60 === 0) {
    return `${minutes / 60} ч`;
  }
  return `${minutes} мин`;
}

export function formatDateTimeLocal(ms: number): string {
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
}

export function formatClockRu(ms: number): string {
  return new Date(ms).toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatDateTimeRu(ms: number): string {
  return new Date(ms).toLocaleString('ru-RU', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
}

export function getRemainingMs(timer: TimerItem, nowMs: number): number {
  if (timer.status === 'paused') {
    return timer.pausedRemainingSec * 1000;
  }
  return timer.targetTimeMs - nowMs;
}

export function getTimerUrgency(
  timer: TimerItem,
  nowMs: number,
): 'paused' | 'expired' | 'critical' | 'warning' | 'nominal' {
  if (timer.status === 'paused') return 'paused';
  const remainingMs = getRemainingMs(timer, nowMs);
  if (remainingMs <= 0 || timer.status === 'completed') return 'expired';
  if (remainingMs <= 5 * 60 * 1000) return 'critical';
  if (remainingMs <= 60 * 60 * 1000) return 'warning';
  return 'nominal';
}

export interface BoostThresholds {
  warningHours: number;
  urgentHours: number;
  criticalHours: number;
}

export const DEFAULT_BOOST_THRESHOLDS: BoostThresholds = {
  warningHours: 72,
  urgentHours: 24,
  criticalHours: 1,
};

export function extractBoostThresholds(
  settings?: Partial<Pick<AppSettings, 'boostWarningHours' | 'boostUrgentHours' | 'boostCriticalHours'>>,
): BoostThresholds {
  const critical =
    typeof settings?.boostCriticalHours === 'number' && settings.boostCriticalHours > 0
      ? Math.max(0.25, settings.boostCriticalHours)
      : DEFAULT_BOOST_THRESHOLDS.criticalHours;
  const urgent =
    typeof settings?.boostUrgentHours === 'number' && settings.boostUrgentHours > 0
      ? Math.max(critical, settings.boostUrgentHours)
      : Math.max(critical, DEFAULT_BOOST_THRESHOLDS.urgentHours);
  const warning =
    typeof settings?.boostWarningHours === 'number' && settings.boostWarningHours > 0
      ? Math.max(urgent, settings.boostWarningHours)
      : Math.max(urgent, DEFAULT_BOOST_THRESHOLDS.warningHours);
  return { warningHours: warning, urgentHours: urgent, criticalHours: critical };
}

export function formatThresholdLabel(hours: number): string {
  if (hours >= 24 && hours % 24 === 0) {
    const days = hours / 24;
    return `${days} дн.`;
  }
  return `${hours} ч`;
}

export function getCharacterBoost(
  character: Character,
  bonusId: string,
): CharacterBoostStatus | undefined {
  if (character.customBoosts && Object.prototype.hasOwnProperty.call(character.customBoosts, bonusId)) {
    return character.customBoosts[bonusId];
  }
  if (bonusId === 'king_rune') return character.kingRune;
  return undefined;
}

export function getBoostUrgency(
  boost: CharacterBoostStatus | undefined,
  nowMs: number,
  thresholds: BoostThresholds = DEFAULT_BOOST_THRESHOLDS,
): 'none' | 'expired' | 'critical' | 'urgent' | 'warning' | 'active' {
  if (!boost || !boost.active) return 'none';
  if (boost.expiresAtMs === null) return 'active';
  const remainingMs = boost.expiresAtMs - nowMs;
  if (remainingMs <= 0) return 'expired';
  const hourMs = 60 * 60 * 1000;
  if (remainingMs < thresholds.criticalHours * hourMs) return 'critical';
  if (remainingMs < thresholds.urgentHours * hourMs) return 'urgent';
  if (remainingMs < thresholds.warningHours * hourMs) return 'warning';
  return 'active';
}

export function getTimerProgressPct(timer: TimerItem, nowMs: number): number {
  if (timer.durationSec <= 0) return 0;
  const remainingMs = Math.max(0, getRemainingMs(timer, nowMs));
  const totalMs = timer.durationSec * 1000;
  const pct = ((totalMs - remainingMs) / totalMs) * 100;
  return Math.max(0, Math.min(100, pct));
}

export function isWithinQuietHours(
  enabled: boolean,
  startHHMM: string,
  endHHMM: string,
  nowMs: number,
): boolean {
  if (!enabled) return false;
  const parse = (hhmm: string): number | null => {
    const match = /^(\d{2}):(\d{2})$/.exec(hhmm);
    if (!match) return null;
    return Number(match[1]) * 60 + Number(match[2]);
  };
  const start = parse(startHHMM);
  const end = parse(endHHMM);
  if (start === null || end === null || start === end) return false;
  const d = new Date(nowMs);
  const current = d.getHours() * 60 + d.getMinutes();
  if (start < end) {
    return current >= start && current < end;
  }
  return current >= start || current < end;
}

export function resolveSoundLabel(
  sound: TimerSoundSetting,
  customSounds: CustomAudioMeta[],
): string {
  if (sound === 'inherit') return 'Как у персонажа';
  if (sound.startsWith('custom:')) {
    const id = sound.slice(7);
    const found = customSounds.find((s) => s.id === id);
    return found ? found.name : 'Свой файл (не найден)';
  }
  const builtIn = BUILT_IN_SOUNDS.find((s) => s.id === sound);
  return builtIn ? builtIn.label : 'Перезвон';
}

export function getAssignedCharacters(
  timer: TimerItem,
  characters: Character[],
): Character[] {
  if (timer.scope === 'global') return characters;
  return characters.filter((c) => timer.characterIds.includes(c.id));
}

export function getRepeatIntervalSec(timer: TimerItem): number {
  switch (timer.repeatMode) {
    case 'hourly':
      return 3600;
    case 'daily':
      return 86400;
    case 'weekly':
      return 7 * 86400;
    case 'custom':
      return Math.max(60, timer.repeatIntervalSec || 3600);
    default:
      return 0;
  }
}
