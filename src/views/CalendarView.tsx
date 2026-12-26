import { CalendarPlus, Plus, Volume2 } from 'lucide-react';
import { formatCountdown } from '../lib/format';
import {
  areTimezonesDifferent,
  convertWeeklySlot,
  formatClockInTz,
  getLocalTimezoneLabel,
  getTimezoneOffsetMinutes,
  getTimezoneShortLabel,
  getZonedParts,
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
  const localTzLabel = getLocalTimezoneLabel();
  const displayTzShort = getTimezoneShortLabel(displayTimezone);
  const displayNowParts = getZonedParts(
    nowMs,
    getTimezoneOffsetMinutes(displayTimezone),
  );
  const serverDiffFromDisplay = areTimezonesDifferent(serverTimezone, displayTimezone);
  const serverTzShort = getTimezoneShortLabel(serverTimezone);

  const scheduledTimers = timers.filter(
    (t) =>
      t.weeklySchedule &&
      Array.isArray(t.weeklySchedule.slots) &&
      t.weeklySchedule.slots.length > 0,
  );

  // Organize entries by weekday in the USER'S LOCAL PC TIMEZONE
  // so displayed day & HH:MM always match the countdown and local clock!
  const byWeekday = new Map<number, DayEntry[]>();
  for (const d of WEEKDAYS_MON_FIRST) {
    byWeekday.set(d.value, []);
  }

  for (const timer of scheduledTimers) {
    const slots = timer.weeklySchedule?.slots ?? [];
    const sourceTz = resolveScheduleEffectiveTz(
      timer.weeklySchedule,
      serverTimezone,
    );
    const showSourceHint = areTimezonesDifferent(sourceTz, displayTimezone);
    const sourceTzShort = getTimezoneShortLabel(sourceTz);

    const nextDisplayParts = getZonedParts(
      timer.targetTimeMs,
      getTimezoneOffsetMinutes(displayTimezone),
    );
    const nextDisplayHHMM = `${String(nextDisplayParts.hour).padStart(2, '0')}:${String(
      nextDisplayParts.minute,
    ).padStart(2, '0')}`;
    const nextIsToday =
      nextDisplayParts.year === displayNowParts.year &&
      nextDisplayParts.month0 === displayNowParts.month0 &&
      nextDisplayParts.day === displayNowParts.day;

    for (const slot of slots) {
      const convertedSlot = convertWeeklySlot(slot, sourceTz, displayTimezone);
      const list = byWeekday.get(convertedSlot.weekday);
      if (!list) continue;
      const isNextRun =
        timer.status === 'active' &&
        nextDisplayParts.weekday === convertedSlot.weekday &&
        nextDisplayHHMM === convertedSlot.time;
      list.push({
        timer,
        displayTime: convertedSlot.time,
        sourceTime: slot.time,
        sourceTzShort,
        showSourceHint,
        isNextRun,
        isNextToday: isNextRun && nextIsToday,
      });
    }
  }

  for (const list of byWeekday.values()) {
    list.sort((a, b) => a.displayTime.localeCompare(b.displayTime));
  }

  return (
    <div className="space-y-3">
      {/* Header Controls: Timezone & Clock */}
      <div className="bg-[#131820] border border-[#232C3A] rounded-lg px-4 py-2.5 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm sm:text-base font-display font-semibold text-[#F1F5F9] leading-tight">
            Расписание событий по дням недели
          </h2>
          <p className="text-[11px] text-[#8C98AB] leading-tight mt-0.5">
            Время переведено в ваш пояс ({displayTzShort}). Пояс сервера указан рядом со временем — смена пояса не сдвигает таймеры.
          </p>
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
        {WEEKDAYS_MON_FIRST.map((day) => {
          const isToday = displayNowParts.weekday === day.value;
          const entries = byWeekday.get(day.value) ?? [];

          return (
            <section
              key={day.value}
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
                    {day.short}
                  </span>
                  {isToday && (
                    <span className="text-[10px] text-[#D4A14A]">Сегодня</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onAddForDay(day.value)}
                  className="p-0.5 text-[#7E8B9E] hover:text-[#D4A14A] hover:bg-[#1E2633] rounded transition-colors shrink-0"
                  title={`Добавить событие на ${day.full}`}
                  aria-label={`Добавить событие на ${day.full}`}
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </header>

              <div className="p-1.5 flex-1 space-y-1.5">
                {entries.length === 0 ? (
                  <p className="text-[11px] text-[#5B697F] px-1 pt-1">Нет событий</p>
                ) : (
                  entries.map(
                    ({
                      timer,
                      displayTime,
                      sourceTime,
                      sourceTzShort,
                      showSourceHint,
                      isNextRun,
                      isNextToday,
                    }) => {
                      const remMs = timer.targetTimeMs - nowMs;
                      return (
                        <div
                          key={`${timer.id}_${day.value}_${displayTime}_${sourceTime}`}
                          className={`px-2.5 py-2 rounded border transition-colors ${
                            isNextToday
                              ? 'bg-[#1C1A15] border-[#D4A14A]/60'
                              : 'bg-[#0C0F14] border-[#202836] hover:border-[#334155]'
                          } ${timer.status === 'paused' ? 'opacity-60' : ''}`}
                        >
                          <div className="flex items-center justify-between gap-1.5 leading-none">
                            <div className="flex items-baseline gap-1.5 min-w-0">
                              <span
                                className={`text-xs font-mono font-semibold tabular-nums shrink-0 ${
                                  isNextToday ? 'text-[#E6B862]' : 'text-[#CBD5E1]'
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
                            <button
                              type="button"
                              onClick={() => onTestSound(timer)}
                              className="p-0.5 text-[#6F7E94] hover:text-[#D4A14A] transition-colors shrink-0"
                              title="Проверить звук"
                              aria-label="Проверить звук"
                            >
                              <Volume2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => onEditTimer(timer)}
                            className="mt-1 text-left text-[13px] font-medium text-[#F1F5F9] hover:text-[#E6B862] leading-snug block w-full truncate"
                            title={timer.title}
                          >
                            {timer.title}
                          </button>

                          {isNextRun && (
                            <p
                              className={`mt-1 text-[11px] font-mono tabular-nums leading-none ${
                                isNextToday ? 'text-[#34D399]' : 'text-[#E6B862]'
                              }`}
                            >
                              Через {formatCountdown(remMs)}
                            </p>
                          )}
                        </div>
                      );
                    },
                  )
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
