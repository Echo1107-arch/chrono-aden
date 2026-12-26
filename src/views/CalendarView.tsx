import { useMemo, useState } from 'react';
import { CalendarPlus, ChevronLeft, ChevronRight, Info, Plus, Volume2 } from 'lucide-react';
import { formatCountdown } from '../lib/format';
import {
  areTimezonesDifferent,
  formatClockInTz,
  formatIsoDate,
  getLocalTimezoneLabel,
  getMatchingSkipRange,
  getTimezoneOffsetMinutes,
  getTimezoneShortLabel,
  getWeekDaysForOffset,
  getZonedParts,
  isWeeklyWeekActive,
  parseTimeHHMM,
  resolveScheduleEffectiveTz,
  SERVER_TIMEZONES,
  WEEKDAYS_MON_FIRST,
} from '../lib/schedule';
import type { Character, TimerItem } from '../types';

interface CalendarViewProps {
  nowMs: number;
  timers: TimerItem[];
  characters: Character[];
  serverTimezone: string;
  displayTimezone: string;
  onChangeDisplayTimezone: (tz: string) => void;
  onEditTimer: (timer: TimerItem) => void;
  onAddForDay: (weekday: number) => void;
  onTestSound: (timer: TimerItem) => void;
  onLoadArcaneWorldPack: (region: 'eu' | 'br') => void;
}

interface DayEntry {
  timer: TimerItem;
  displayTime: string;
  sourceTime: string;
  sourceTzShort: string;
  showSourceHint: boolean;
  isNextRun: boolean;
  isNextToday: boolean;
  isBiweekly: boolean;
  skipReason: string | null;
}

const MONTHS_SHORT_RU = [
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

function formatRuDateDot(isoDate: string): string {
  const [y, m, d] = isoDate.split('-');
  return `${d}.${m}.${y}`;
}

export function CalendarView({
  nowMs,
  timers,
  serverTimezone,
  displayTimezone,
  onChangeDisplayTimezone,
  onEditTimer,
  onAddForDay,
  onTestSound,
  onLoadArcaneWorldPack,
}: CalendarViewProps) {
  const [weekOffset, setWeekOffset] = useState(0);

  const localTzLabel = getLocalTimezoneLabel();
  const displayTzShort = getTimezoneShortLabel(displayTimezone);
  const displayOffsetMin = getTimezoneOffsetMinutes(displayTimezone);
  const displayNowParts = getZonedParts(nowMs, displayOffsetMin);
  const serverDiffFromDisplay = areTimezonesDifferent(serverTimezone, displayTimezone);
  const serverTzShort = getTimezoneShortLabel(serverTimezone);

  const weekDays = useMemo(
    () => getWeekDaysForOffset(nowMs, displayTimezone, weekOffset),
    [displayTimezone, nowMs, weekOffset],
  );

  const weekRangeLabel = useMemo(() => {
    if (weekDays.length < 7) return '';
    const first = weekDays[0];
    const last = weekDays[6];
    const startPart =
      first.month0 === last.month0
        ? `${first.day}`
        : `${first.day} ${MONTHS_SHORT_RU[first.month0]}`;
    const yearSuffix = first.year !== displayNowParts.year || last.year !== displayNowParts.year ? ` ${last.year}` : '';
    return `${startPart} – ${last.day} ${MONTHS_SHORT_RU[last.month0]}${yearSuffix}`;
  }, [displayNowParts.year, weekDays]);

  const scheduledTimers = timers.filter(
    (t) =>
      t.weeklySchedule &&
      Array.isArray(t.weeklySchedule.slots) &&
      t.weeklySchedule.slots.length > 0,
  );

  // Organize entries for the viewed week's actual dates in the selected display timezone
  const byIsoDate = new Map<string, DayEntry[]>();
  const weekDateSet = new Set(weekDays.map((d) => d.isoDate));
  for (const d of weekDays) {
    byIsoDate.set(d.isoDate, []);
  }

  const cancellationGroups = new Map<
    string,
    { startDate: string; endDate: string; reason: string; titles: Set<string> }
  >();

  // Expand slightly around week start/end in epoch ms so midnight TZ shifts are never clipped
  const firstDay = weekDays[0];
  const approxStartMs =
    Date.UTC(firstDay.year, firstDay.month0, firstDay.day - 1, 0, 0, 0) -
    (displayOffsetMin ?? -new Date().getTimezoneOffset()) * 60 * 1000;

  for (const timer of scheduledTimers) {
    const schedule = timer.weeklySchedule;
    if (!schedule) continue;
    const sourceTz = resolveScheduleEffectiveTz(schedule, serverTimezone);
    const sourceOffsetMin = getTimezoneOffsetMinutes(sourceTz);
    const showSourceHint = areTimezonesDifferent(sourceTz, displayTimezone);
    const sourceTzShort = getTimezoneShortLabel(sourceTz);
    const isBiweekly = Boolean(schedule.intervalWeeks && schedule.intervalWeeks > 1);

    const nextDisplayParts = getZonedParts(timer.targetTimeMs, displayOffsetMin);
    const nextIso = formatIsoDate(
      nextDisplayParts.year,
      nextDisplayParts.month0,
      nextDisplayParts.day,
    );
    const nextDisplayHHMM = `${String(nextDisplayParts.hour).padStart(2, '0')}:${String(
      nextDisplayParts.minute,
    ).padStart(2, '0')}`;
    const nextIsToday =
      nextDisplayParts.year === displayNowParts.year &&
      nextDisplayParts.month0 === displayNowParts.month0 &&
      nextDisplayParts.day === displayNowParts.day;

    const seenSlotKey = new Set<string>();
    const startSource = getZonedParts(approxStartMs, sourceOffsetMin);

    for (let dayShift = 0; dayShift < 10; dayShift += 1) {
      const srcDt = new Date(
        Date.UTC(startSource.year, startSource.month0, startSource.day + dayShift),
      );
      const sYear = srcDt.getUTCFullYear();
      const sMonth0 = srcDt.getUTCMonth();
      const sDay = srcDt.getUTCDate();
      const sWeekday = srcDt.getUTCDay();
      const srcIso = formatIsoDate(sYear, sMonth0, sDay);

      if (!isWeeklyWeekActive(schedule, sYear, sMonth0, sDay)) continue;

      for (const slot of schedule.slots) {
        if (slot.weekday !== sWeekday) continue;
        const parsed = parseTimeHHMM(slot.time);
        if (!parsed) continue;
        const occMs =
          sourceOffsetMin === null
            ? new Date(sYear, sMonth0, sDay, parsed.hour, parsed.minute, 0, 0).getTime()
            : Date.UTC(sYear, sMonth0, sDay, parsed.hour, parsed.minute, 0, 0) -
              sourceOffsetMin * 60 * 1000;

        const dispParts = getZonedParts(occMs, displayOffsetMin);
        const dispIso = formatIsoDate(dispParts.year, dispParts.month0, dispParts.day);
        if (!weekDateSet.has(dispIso)) continue;

        const displayTime = `${String(dispParts.hour).padStart(2, '0')}:${String(
          dispParts.minute,
        ).padStart(2, '0')}`;
        const dedupKey = `${timer.id}_${dispIso}_${displayTime}`;
        if (seenSlotKey.has(dedupKey)) continue;
        seenSlotKey.add(dedupKey);

        const matchedSkip = getMatchingSkipRange(schedule, srcIso);
        if (matchedSkip) {
          const gKey = `${matchedSkip.startDate}_${matchedSkip.endDate}`;
          const existing = cancellationGroups.get(gKey) ?? {
            startDate: matchedSkip.startDate,
            endDate: matchedSkip.endDate,
            reason: matchedSkip.reason ?? '',
            titles: new Set<string>(),
          };
          existing.titles.add(timer.title);
          cancellationGroups.set(gKey, existing);
        }

        const isNextRun =
          !matchedSkip &&
          timer.status === 'active' &&
          nextIso === dispIso &&
          nextDisplayHHMM === displayTime;

        const list = byIsoDate.get(dispIso);
        if (!list) continue;
        list.push({
          timer,
          displayTime,
          sourceTime: slot.time,
          sourceTzShort,
          showSourceHint,
          isNextRun,
          isNextToday: isNextRun && nextIsToday,
          isBiweekly,
          skipReason: matchedSkip ? matchedSkip.reason || 'Отменён' : null,
        });
      }
    }
  }

  for (const list of byIsoDate.values()) {
    list.sort((a, b) => a.displayTime.localeCompare(b.displayTime));
  }

  const activeBanners = Array.from(cancellationGroups.values()).sort((a, b) =>
    a.startDate.localeCompare(b.startDate),
  );
  const todayIso = formatIsoDate(
    displayNowParts.year,
    displayNowParts.month0,
    displayNowParts.day,
  );

  return (
    <div className="space-y-3">
      {/* Header Controls: Week Switcher, Timezone & Clock */}
      <div className="bg-[#131820] border border-[#232C3A] rounded-lg px-4 py-2.5 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="min-w-0 flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-4">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-display font-semibold text-[#F1F5F9] leading-tight">
              Расписание событий по дням недели
            </h2>
            <p className="text-[11px] text-[#8C98AB] leading-tight mt-0.5">
              Время переведено в ваш пояс ({displayTzShort}). Пояс сервера указан рядом со временем — смена пояса не сдвигает таймеры.
            </p>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setWeekOffset((w) => w - 1)}
              className="p-1.5 text-[#9BA6B8] hover:text-[#F1F5F9] bg-[#0C0F14] border border-[#283344] rounded-md transition-colors"
              aria-label="Предыдущая неделя"
              title="Предыдущая неделя"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setWeekOffset(0)}
              className={`px-2.5 py-1.5 text-xs rounded-md border transition-colors whitespace-nowrap ${
                weekOffset === 0
                  ? 'bg-[#1F2734] border-[#D4A14A]/60 text-[#E6B862]'
                  : 'bg-[#0C0F14] border-[#283344] text-[#CBD5E1] hover:text-[#F1F5F9]'
              }`}
              title="Вернуться к текущей неделе"
            >
              {weekRangeLabel}
            </button>
            <button
              type="button"
              onClick={() => setWeekOffset((w) => w + 1)}
              className="p-1.5 text-[#9BA6B8] hover:text-[#F1F5F9] bg-[#0C0F14] border border-[#283344] rounded-md transition-colors"
              aria-label="Следующая неделя"
              title="Следующая неделя"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="text-right leading-tight">
            <span className="block text-[10px] text-[#7E8B9E]">
              Мой пояс ({displayTzShort})
            </span>
            <span className="font-mono text-xs font-semibold tabular-nums text-[#F1F5F9]">
              {formatClockInTz(nowMs, displayTimezone)}
            </span>
          </div>
          {serverDiffFromDisplay && (
            <div className="text-right leading-tight pl-2.5 border-l border-[#232C3A]">
              <span className="block text-[10px] text-[#7E8B9E]">
                Сервер ({serverTzShort})
              </span>
              <span className="font-mono text-xs font-semibold tabular-nums text-[#E6B862]">
                {formatClockInTz(nowMs, serverTimezone)}
              </span>
            </div>
          )}
          <select
            value={displayTimezone}
            onChange={(e) => onChangeDisplayTimezone(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
            aria-label="Мой часовой пояс"
            title="Переводит отображение времени в выбранный пояс (обратный отсчёт не сдвигается)"
          >
            {SERVER_TIMEZONES.map((tz) => (
              <option key={tz.value} value={tz.value}>
                {tz.value === 'local'
                  ? `Локальное ПК (${localTzLabel})`
                  : tz.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => onLoadArcaneWorldPack('eu')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#D4A14A]/50 text-[#E6B862] rounded-md transition-colors whitespace-nowrap shrink-0"
            title="Добавить недостающие события ArcaneWorld GoD Europe"
          >
            <CalendarPlus className="w-3.5 h-3.5" />
            <span>ArcaneWorld EU</span>
          </button>
          <button
            type="button"
            onClick={() => onLoadArcaneWorldPack('br')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#CBD5E1] rounded-md transition-colors whitespace-nowrap shrink-0"
            title="Добавить недостающие события ArcaneWorld GoD Brazil"
          >
            <CalendarPlus className="w-3.5 h-3.5" />
            <span>BR</span>
          </button>
        </div>
      </div>

      {/* 7-Column Weekly Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-2">
        {weekDays.map((wd) => {
          const dayMeta = WEEKDAYS_MON_FIRST.find((d) => d.value === wd.weekday) ?? WEEKDAYS_MON_FIRST[0];
          const isToday = wd.isoDate === todayIso;
          const entries = byIsoDate.get(wd.isoDate) ?? [];
          const activeEntries = entries.filter((e) => !e.skipReason);
          const skippedEntries = entries.filter((e) => e.skipReason);

          return (
            <section
              key={wd.isoDate}
              className={`bg-[#131820] border rounded-lg flex flex-col min-h-[200px] ${
                isToday ? 'border-[#D4A14A]/70' : 'border-[#232C3A]'
              }`}
            >
              <header className="px-2.5 py-1.5 border-b border-[#202836] flex items-center justify-between gap-1.5">
                <div className="flex items-baseline gap-1.5 min-w-0">
                  <span
                    className={`text-xs font-display font-semibold ${
                      isToday ? 'text-[#E6B862]' : 'text-[#F1F5F9]'
                    }`}
                  >
                    {dayMeta.short}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-[#7E8B9E]">
                    {wd.day}
                  </span>
                  {isToday && (
                    <span className="text-[10px] text-[#D4A14A]">Сегодня</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onAddForDay(dayMeta.value)}
                  className="p-0.5 text-[#7E8B9E] hover:text-[#D4A14A] hover:bg-[#1E2633] rounded transition-colors shrink-0"
                  title={`Добавить событие на ${dayMeta.full}`}
                  aria-label={`Добавить событие на ${dayMeta.full}`}
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </header>

              <div className="p-1.5 flex-1 space-y-1.5">
                {activeEntries.length === 0 && skippedEntries.length === 0 ? (
                  <p className="text-[11px] text-[#5B697F] px-1 pt-1">Нет событий</p>
                ) : (
                  <>
                    {activeEntries.length === 0 && skippedEntries.length > 0 && (
                      <p className="text-[11px] text-[#6F7E94] px-1 pt-0.5">Отменены на эту дату</p>
                    )}
                    {entries.map(
                      ({
                        timer,
                        displayTime,
                        sourceTime,
                        sourceTzShort,
                        showSourceHint,
                        isNextRun,
                        isNextToday,
                        isBiweekly,
                        skipReason,
                      }) => {
                        const remMs = timer.targetTimeMs - nowMs;
                        const isCancelled = Boolean(skipReason);
                        return (
                          <div
                            key={`${timer.id}_${wd.isoDate}_${displayTime}_${sourceTime}`}
                            className={`px-2.5 py-2 rounded border transition-colors ${
                              isCancelled
                                ? 'bg-[#0C0F14]/60 border-[#263141]/70 opacity-50'
                                : isNextToday
                                  ? 'bg-[#1C1A15] border-[#D4A14A]/60'
                                  : 'bg-[#0C0F14] border-[#202836] hover:border-[#334155]'
                            } ${!isCancelled && timer.status === 'paused' ? 'opacity-60' : ''}`}
                          >
                            <div className="flex items-center justify-between gap-1.5 leading-none">
                              <div className="flex items-baseline gap-1.5 min-w-0">
                                <span
                                  className={`text-xs font-mono font-semibold tabular-nums shrink-0 ${
                                    isCancelled
                                      ? 'text-[#7E8B9E] line-through'
                                      : isNextToday
                                        ? 'text-[#E6B862]'
                                        : 'text-[#CBD5E1]'
                                  }`}
                                >
                                  {displayTime}
                                </span>
                                {showSourceHint && (
                                  <span className="text-[10px] font-mono tabular-nums text-[#6F7E94] truncate">
                                    {sourceTime} {sourceTzShort}
                                  </span>
                                )}
                              </div>
                              {!isCancelled && (
                                <button
                                  type="button"
                                  onClick={() => onTestSound(timer)}
                                  className="p-0.5 text-[#6F7E94] hover:text-[#D4A14A] transition-colors shrink-0"
                                  title="Проверить звук"
                                  aria-label="Проверить звук"
                                >
                                  <Volume2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() => onEditTimer(timer)}
                              className={`mt-1 text-left text-[13px] font-medium leading-snug block w-full truncate ${
                                isCancelled
                                  ? 'text-[#8C98AB] line-through'
                                  : 'text-[#F1F5F9] hover:text-[#E6B862]'
                              }`}
                              title={skipReason ? `${timer.title} — ${skipReason}` : timer.title}
                            >
                              {timer.title}
                            </button>

                            {isCancelled ? (
                              <p className="mt-1 text-[10px] text-[#7E8B9E] leading-none">
                                Отменён
                              </p>
                            ) : isNextRun ? (
                              <p
                                className={`mt-1 text-[11px] font-mono tabular-nums leading-none ${
                                  isNextToday ? 'text-[#34D399]' : 'text-[#E6B862]'
                                }`}
                              >
                                Через {formatCountdown(remMs)}
                              </p>
                            ) : isBiweekly ? (
                              <p className="mt-1 text-[10px] text-[#7E8B9E] leading-none">
                                Раз в 2 нед.
                              </p>
                            ) : null}
                          </div>
                        );
                      },
                    )}
                  </>
                )}
              </div>
            </section>
          );
        })}
      </div>

      {/* Temporary Cancellations Summary (only shown on affected weeks) */}
      {activeBanners.length > 0 && (
        <div className="space-y-1.5">
          {activeBanners.map((banner) => (
            <div
              key={`${banner.startDate}_${banner.endDate}`}
              className="bg-[#131820] border border-[#232C3A] rounded-lg px-3.5 py-2.5 flex items-start gap-2.5 text-xs"
            >
              <Info className="w-4 h-4 text-[#8C98AB] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-[11px] font-mono text-[#7E8B9E]">
                  {formatRuDateDot(banner.startDate)} – {formatRuDateDot(banner.endDate)}
                  {banner.reason ? ` · ${banner.reason}` : ''}
                </p>
                <p className="text-[#CBD5E1] mt-0.5">
                  Отмена: {Array.from(banner.titles).join(', ')}
                </p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
