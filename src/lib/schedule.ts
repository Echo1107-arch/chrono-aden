import type { ScheduleSkipRange, WeeklySchedule, WeeklySlot } from '../types';

/** Day indices follow JS Date convention: 0 = Sun, 1 = Mon, ..., 6 = Sat */
export const WEEKDAYS_MON_FIRST: { value: number; short: string; full: string }[] = [
  { value: 1, short: 'Пн', full: 'Понедельник' },
  { value: 2, short: 'Вт', full: 'Вторник' },
  { value: 3, short: 'Ср', full: 'Среда' },
  { value: 4, short: 'Чт', full: 'Четверг' },
  { value: 5, short: 'Пт', full: 'Пятница' },
  { value: 6, short: 'Сб', full: 'Суббота' },
  { value: 0, short: 'Вс', full: 'Воскресенье' },
];

export const SERVER_TIMEZONES: { value: string; label: string; offsetMinutes: number | null }[] = [
  { value: 'local', label: 'Локальное время ПК', offsetMinutes: null },
  { value: 'utc+0', label: 'UTC+0 (GMT)', offsetMinutes: 0 },
  { value: 'utc+1', label: 'UTC+1 (CET)', offsetMinutes: 60 },
  { value: 'utc+2', label: 'UTC+2 (EET / Киев)', offsetMinutes: 120 },
  { value: 'utc+3', label: 'UTC+3 (МСК / GMT+3)', offsetMinutes: 180 },
  { value: 'utc+4', label: 'UTC+4 (Самара / Баку)', offsetMinutes: 240 },
  { value: 'utc+5', label: 'UTC+5 (Екатеринбург / Астана)', offsetMinutes: 300 },
  { value: 'utc+6', label: 'UTC+6 (Омск)', offsetMinutes: 360 },
  { value: 'utc+7', label: 'UTC+7 (Красноярск / Новосибирск)', offsetMinutes: 420 },
  { value: 'utc+8', label: 'UTC+8 (Иркутск)', offsetMinutes: 480 },
  { value: 'utc-5', label: 'UTC-5 (EST)', offsetMinutes: -300 },
];

/** Returns the browser/PC current UTC offset in minutes (e.g. UTC+02:00 => +120). */
export function getLocalUtcOffsetMinutes(): number {
  if (typeof Date === 'undefined') return 0;
  return -new Date().getTimezoneOffset();
}

export function formatUtcOffsetLabel(offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `UTC${sign}${hh}:${mm}`;
}

export function getLocalTimezoneLabel(): string {
  return formatUtcOffsetLabel(getLocalUtcOffsetMinutes());
}

export function getTimezoneOffsetMinutes(tzKey: string | undefined): number | null {
  if (!tzKey || tzKey === 'local') return null;
  const found = SERVER_TIMEZONES.find((tz) => tz.value === tzKey);
  return found ? found.offsetMinutes : null;
}

export function getEffectiveOffsetMinutes(tzKey: string | undefined): number {
  const explicit = getTimezoneOffsetMinutes(tzKey);
  return explicit === null ? getLocalUtcOffsetMinutes() : explicit;
}

export function getTimezoneLabel(tzKey: string | undefined): string {
  if (!tzKey || tzKey === 'local') {
    return `Локальное ПК (${getLocalTimezoneLabel()})`;
  }
  const found = SERVER_TIMEZONES.find((tz) => tz.value === tzKey);
  return found ? found.label : `Локальное ПК (${getLocalTimezoneLabel()})`;
}

export function getTimezoneShortLabel(tzKey: string | undefined): string {
  if (!tzKey || tzKey === 'local') {
    return getLocalTimezoneLabel();
  }
  const offset = getTimezoneOffsetMinutes(tzKey);
  if (offset === null) return getLocalTimezoneLabel();
  return formatUtcOffsetLabel(offset);
}

export function isTimezoneDifferentFromLocal(tzKey: string | undefined): boolean {
  if (!tzKey || tzKey === 'local') return false;
  const offset = getTimezoneOffsetMinutes(tzKey);
  if (offset === null) return false;
  return offset !== getLocalUtcOffsetMinutes();
}

export function areTimezonesDifferent(
  tzA: string | undefined,
  tzB: string | undefined,
): boolean {
  return getEffectiveOffsetMinutes(tzA) !== getEffectiveOffsetMinutes(tzB);
}

export function parseTimeHHMM(time: string): { hour: number; minute: number } | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time.trim());
  if (!match) return null;
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

export function normalizeTimeHHMM(time: string): string {
  const parsed = parseTimeHHMM(time);
  if (!parsed) return '20:00';
  return `${String(parsed.hour).padStart(2, '0')}:${String(parsed.minute).padStart(2, '0')}`;
}

export function normalizeWeeklySlots(slots: WeeklySlot[]): WeeklySlot[] {
  const seen = new Set<string>();
  const clean: WeeklySlot[] = [];
  for (const s of slots) {
    if (typeof s.weekday !== 'number' || s.weekday < 0 || s.weekday > 6) continue;
    const normTime = normalizeTimeHHMM(s.time);
    const key = `${s.weekday}_${normTime}`;
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push({ weekday: Math.floor(s.weekday), time: normTime });
  }
  // Sort Mon..Sun then by time ascending
  const dayOrder = (d: number) => (d === 0 ? 7 : d);
  return clean.sort((a, b) => {
    const diff = dayOrder(a.weekday) - dayOrder(b.weekday);
    if (diff !== 0) return diff;
    return a.time.localeCompare(b.time);
  });
}

/**
 * Converts a weekly (weekday, HH:MM) slot from one UTC offset (minutes) to another,
 * properly shifting the weekday across midnight boundaries.
 */
export function convertWeeklySlot(
  slot: WeeklySlot,
  fromTzKey: string | undefined,
  toTzKey: string | undefined,
): WeeklySlot {
  const parsed = parseTimeHHMM(slot.time);
  if (!parsed) return slot;
  const fromOffset = getEffectiveOffsetMinutes(fromTzKey);
  const toOffset = getEffectiveOffsetMinutes(toTzKey);
  const deltaMin = toOffset - fromOffset;
  if (deltaMin === 0) return { weekday: slot.weekday, time: normalizeTimeHHMM(slot.time) };

  const totalMinutesInWeek = 7 * 1440;
  const rawMinutes = slot.weekday * 1440 + parsed.hour * 60 + parsed.minute + deltaMin;
  const wrapped = ((rawMinutes % totalMinutesInWeek) + totalMinutesInWeek) % totalMinutesInWeek;
  const nextWeekday = Math.floor(wrapped / 1440);
  const rem = wrapped % 1440;
  const hh = String(Math.floor(rem / 60)).padStart(2, '0');
  const mm = String(rem % 60).padStart(2, '0');
  return { weekday: nextWeekday, time: `${hh}:${mm}` };
}

/**
 * Returns the epoch ms corresponding to (year, month, day, hour, minute)
 * interpreted either in the browser's local timezone (offsetMinutes === null)
 * or in a fixed UTC offset (e.g., +180 for Moscow UTC+3).
 */
function zonedWallToEpochMs(
  year: number,
  month0: number,
  day: number,
  hour: number,
  minute: number,
  offsetMinutes: number | null,
): number {
  if (offsetMinutes === null) {
    return new Date(year, month0, day, hour, minute, 0, 0).getTime();
  }
  return Date.UTC(year, month0, day, hour, minute, 0, 0) - offsetMinutes * 60 * 1000;
}

/**
 * Returns the wall-clock calendar components for a given epoch ms
 * in either local time or fixed UTC offset.
 */
export function getZonedParts(
  epochMs: number,
  offsetMinutes: number | null,
): { year: number; month0: number; day: number; weekday: number; hour: number; minute: number; second: number } {
  if (offsetMinutes === null) {
    const d = new Date(epochMs);
    return {
      year: d.getFullYear(),
      month0: d.getMonth(),
      day: d.getDate(),
      weekday: d.getDay(),
      hour: d.getHours(),
      minute: d.getMinutes(),
      second: d.getSeconds(),
    };
  }
  const shifted = new Date(epochMs + offsetMinutes * 60 * 1000);
  return {
    year: shifted.getUTCFullYear(),
    month0: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
  };
}

export function formatClockInTz(epochMs: number, tzKey: string | undefined): string {
  const offset = getTimezoneOffsetMinutes(tzKey);
  const p = getZonedParts(epochMs, offset);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}:${String(p.second).padStart(2, '0')}`;
}

export function formatDateTimeInTz(epochMs: number, tzKey: string | undefined): string {
  const offset = getTimezoneOffsetMinutes(tzKey);
  const p = getZonedParts(epochMs, offset);
  const months = [
    'янв',
    'фев',
    'мар',
    'апр',
    'мая',
    'июн',
    'июл',
    'авг',
    'сен',
    'окт',
    'ноя',
    'дек',
  ];
  const dd = String(p.day).padStart(2, '0');
  const hh = String(p.hour).padStart(2, '0');
  const mm = String(p.minute).padStart(2, '0');
  return `${dd} ${months[p.month0]}., ${hh}:${mm}`;
}

export function resolveScheduleEffectiveTz(
  schedule: WeeklySchedule | undefined,
  defaultTzKey?: string,
): string {
  if (!schedule) return defaultTzKey || 'utc+3';
  if (schedule.timezoneMode === 'local') return 'local';
  if (typeof schedule.sourceTimezone === 'string' && schedule.sourceTimezone) {
    return schedule.sourceTimezone;
  }
  return defaultTzKey || 'utc+3';
}

/** Returns the next top-of-hour (:00) epoch ms strictly after afterMs (e.g. 23:56 -> 00:00). */
export function getNextTopOfHourMs(afterMs: number): number {
  const hourMs = 60 * 60 * 1000;
  return Math.floor(afterMs / hourMs) * hourMs + hourMs;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function formatIsoDate(year: number, month0: number, day: number): string {
  const d = new Date(Date.UTC(year, month0, day));
  const yy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function parseIsoDateUtcDay(isoDate: string | undefined): number | null {
  if (!isoDate) return null;
  const m = ISO_DATE_RE.exec(isoDate.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month0 = Number(m[2]) - 1;
  const day = Number(m[3]);
  const ms = Date.UTC(year, month0, day);
  if (!Number.isFinite(ms)) return null;
  return Math.floor(ms / 86400000);
}

function getMondayUtcDayFromParts(year: number, month0: number, day: number): number {
  const dt = new Date(Date.UTC(year, month0, day));
  const dayNum = Math.floor(dt.getTime() / 86400000);
  const monOffset = (dt.getUTCDay() + 6) % 7; // Mon=0 .. Sun=6
  return dayNum - monOffset;
}

export function isWeeklyWeekActive(
  schedule: WeeklySchedule | undefined,
  year: number,
  month0: number,
  day: number,
): boolean {
  const interval = schedule?.intervalWeeks ?? 1;
  if (!schedule || interval <= 1 || !schedule.anchorDate) return true;
  const anchorDay = parseIsoDateUtcDay(schedule.anchorDate);
  if (anchorDay === null) return true;
  const anchorDt = new Date(anchorDay * 86400000);
  const anchorMon = getMondayUtcDayFromParts(
    anchorDt.getUTCFullYear(),
    anchorDt.getUTCMonth(),
    anchorDt.getUTCDate(),
  );
  const curMon = getMondayUtcDayFromParts(year, month0, day);
  const diffWeeks = Math.round((curMon - anchorMon) / 7);
  return ((diffWeeks % interval) + interval) % interval === 0;
}

export function getMatchingSkipRange(
  schedule: WeeklySchedule | undefined,
  isoDate: string,
): ScheduleSkipRange | null {
  const ranges = schedule?.skipRanges;
  if (!ranges || ranges.length === 0) return null;
  for (const r of ranges) {
    if (r.startDate && r.endDate && isoDate >= r.startDate && isoDate <= r.endDate) {
      return r;
    }
  }
  return null;
}

export function isOccurrenceSkippedByDate(
  schedule: WeeklySchedule | undefined,
  year: number,
  month0: number,
  day: number,
): ScheduleSkipRange | null {
  return getMatchingSkipRange(schedule, formatIsoDate(year, month0, day));
}

export function cloneWeeklySchedule(
  schedule: WeeklySchedule | undefined,
  fallbackTz?: string,
): WeeklySchedule | undefined {
  if (!schedule) return undefined;
  return {
    slots: schedule.slots.map((s) => ({ ...s })),
    timezoneMode: schedule.timezoneMode,
    ...(schedule.timezoneMode === 'local'
      ? { sourceTimezone: 'local' }
      : schedule.sourceTimezone || fallbackTz
        ? { sourceTimezone: schedule.sourceTimezone ?? fallbackTz }
        : {}),
    ...(typeof schedule.intervalWeeks === 'number' && schedule.intervalWeeks > 1
      ? { intervalWeeks: Math.round(schedule.intervalWeeks) }
      : {}),
    ...(typeof schedule.anchorDate === 'string' && ISO_DATE_RE.test(schedule.anchorDate)
      ? { anchorDate: schedule.anchorDate }
      : {}),
    ...(Array.isArray(schedule.skipRanges) && schedule.skipRanges.length > 0
      ? {
          skipRanges: schedule.skipRanges.map((r) => ({
            startDate: r.startDate,
            endDate: r.endDate,
            ...(r.reason ? { reason: r.reason } : {}),
          })),
        }
      : {}),
  };
}

export interface CalendarWeekDay {
  year: number;
  month0: number;
  day: number;
  weekday: number;
  isoDate: string;
}

/** Returns Mon..Sun calendar dates in tzKey for (current week + weekOffset). */
export function getWeekDaysForOffset(
  nowMs: number,
  tzKey: string | undefined,
  weekOffset: number,
): CalendarWeekDay[] {
  const offset = getTimezoneOffsetMinutes(tzKey);
  const p = getZonedParts(nowMs, offset);
  const monOffset = (p.weekday + 6) % 7; // Mon=0 .. Sun=6
  const baseMonStart = new Date(Date.UTC(p.year, p.month0, p.day - monOffset + weekOffset * 7));
  const days: CalendarWeekDay[] = [];
  for (let i = 0; i < 7; i += 1) {
    const dt = new Date(
      Date.UTC(
        baseMonStart.getUTCFullYear(),
        baseMonStart.getUTCMonth(),
        baseMonStart.getUTCDate() + i,
      ),
    );
    days.push({
      year: dt.getUTCFullYear(),
      month0: dt.getUTCMonth(),
      day: dt.getUTCDate(),
      weekday: dt.getUTCDay(),
      isoDate: formatIsoDate(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()),
    });
  }
  return days;
}

export function getNextWeeklyOccurrenceMs(
  schedule: WeeklySchedule | undefined,
  afterMs: number,
  defaultTzKey?: string,
): number | null {
  if (!schedule || !Array.isArray(schedule.slots) || schedule.slots.length === 0) {
    return null;
  }
  const effectiveTz = resolveScheduleEffectiveTz(schedule, defaultTzKey);
  const offsetMinutes = getTimezoneOffsetMinutes(effectiveTz);
  const baseParts = getZonedParts(afterMs, offsetMinutes);
  const slots = normalizeWeeklySlots(schedule.slots);

  let best: number | null = null;

  for (const slot of slots) {
    const parsed = parseTimeHHMM(slot.time);
    if (!parsed) continue;
    let deltaDays = (slot.weekday - baseParts.weekday + 7) % 7;
    // Scan up to 80 weeks so biweekly cadences and temporary holiday skips always find the next valid run
    for (let weekStep = 0; weekStep < 80; weekStep += 1) {
      const candidate = zonedWallToEpochMs(
        baseParts.year,
        baseParts.month0,
        baseParts.day + deltaDays,
        parsed.hour,
        parsed.minute,
        offsetMinutes,
      );
      if (candidate > afterMs) {
        const cp = getZonedParts(candidate, offsetMinutes);
        if (
          isWeeklyWeekActive(schedule, cp.year, cp.month0, cp.day) &&
          !isOccurrenceSkippedByDate(schedule, cp.year, cp.month0, cp.day)
        ) {
          if (best === null || candidate < best) {
            best = candidate;
          }
          break;
        }
      }
      deltaDays += 7;
    }
  }

  return best;
}

export function getUpcomingWeeklyOccurrences(
  schedule: WeeklySchedule | undefined,
  count: number,
  fromMs: number,
  defaultTzKey?: string,
): number[] {
  const results: number[] = [];
  let cursor = fromMs;
  for (let i = 0; i < count; i++) {
    const next = getNextWeeklyOccurrenceMs(schedule, cursor, defaultTzKey);
    if (next === null) break;
    results.push(next);
    cursor = next + 1000;
  }
  return results;
}

export function formatWeekdayShort(weekday: number): string {
  return WEEKDAYS_MON_FIRST.find((d) => d.value === weekday)?.short ?? '';
}

export function formatWeeklyScheduleSummary(
  schedule: WeeklySchedule | undefined,
  serverTzKey?: string,
  displayTzKey?: string,
): string {
  if (!schedule || !Array.isArray(schedule.slots) || schedule.slots.length === 0) {
    return 'Без расписания';
  }
  const sourceTz = resolveScheduleEffectiveTz(schedule, serverTzKey);
  const rawSlots =
    displayTzKey !== undefined
      ? schedule.slots.map((s) => convertWeeklySlot(s, sourceTz, displayTzKey))
      : schedule.slots;
  const slots = normalizeWeeklySlots(rawSlots);

  // Group weekdays that share the exact same set of times
  const timesByDay = new Map<number, string[]>();
  for (const s of slots) {
    const list = timesByDay.get(s.weekday) ?? [];
    list.push(s.time);
    timesByDay.set(s.weekday, list);
  }

  const daysByTimesKey = new Map<string, number[]>();
  const orderedDays = WEEKDAYS_MON_FIRST.map((d) => d.value);
  for (const day of orderedDays) {
    const times = timesByDay.get(day);
    if (!times || times.length === 0) continue;
    const key = times.join(', ');
    const dList = daysByTimesKey.get(key) ?? [];
    dList.push(day);
    daysByTimesKey.set(key, dList);
  }

  const parts: string[] = [];
  for (const [timesKey, days] of daysByTimesKey.entries()) {
    let dayLabel: string;
    if (days.length === 7) {
      dayLabel = 'Ежедневно';
    } else if (
      days.length === 5 &&
      [1, 2, 3, 4, 5].every((d) => days.includes(d))
    ) {
      dayLabel = 'Пн–Пт';
    } else if (days.length === 2 && days.includes(6) && days.includes(0)) {
      dayLabel = 'Сб–Вс';
    } else {
      dayLabel = days.map(formatWeekdayShort).join(', ');
    }
    parts.push(`${dayLabel} · ${timesKey}`);
  }

  const baseSummary = parts.join('; ');
  if (schedule.intervalWeeks && schedule.intervalWeeks > 1) {
    return `Раз в ${schedule.intervalWeeks} нед. · ${baseSummary}`;
  }
  return baseSummary;
}

export function formatOccurrenceShortRu(
  epochMs: number,
  tzKey?: string,
): string {
  const offset = getTimezoneOffsetMinutes(tzKey);
  const p = getZonedParts(epochMs, offset);
  const months = [
    'янв',
    'фев',
    'мар',
    'апр',
    'мая',
    'июн',
    'июл',
    'авг',
    'сен',
    'окт',
    'ноя',
    'дек',
  ];
  const dayName = formatWeekdayShort(p.weekday);
  const hh = String(p.hour).padStart(2, '0');
  const mm = String(p.minute).padStart(2, '0');
  return `${dayName}, ${p.day} ${months[p.month0]} в ${hh}:${mm}`;
}

export function buildSlotsFromDaysAndTimes(days: number[], times: string[]): WeeklySlot[] {
  const slots: WeeklySlot[] = [];
  for (const weekday of days) {
    for (const time of times) {
      if (parseTimeHHMM(time)) {
        slots.push({ weekday, time: normalizeTimeHHMM(time) });
      }
    }
  }
  return normalizeWeeklySlots(slots);
}
