import { useMemo, useState } from 'react';
import {
  Clock,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { CATEGORY_LABELS, CATEGORY_PLURAL_LABELS, REPEAT_LABELS } from '../../constants';
import {
  formatCountdown,
  getAssignedCharacters,
  getRemainingMs,
  getTimerUrgency,
} from '../../lib/format';
import { formatOccurrenceShortRu } from '../../lib/schedule';
import type { Character, TimerCategory, TimerItem } from '../../types';

interface MobileTimersTabProps {
  nowMs: number;
  displayTimezone: string;
  timers: TimerItem[];
  characters: Character[];
  onNewTimer: () => void;
  onEditTimer: (timer: TimerItem) => void;
  onResetTimer: (timerId: string) => void;
  onTogglePause: (timerId: string) => void;
  onDeleteTimer: (timerId: string) => void;
}

const CATEGORIES: ('all' | TimerCategory)[] = [
  'all',
  'event',
  'boss',
  'item',
  'instance',
  'buff',
  'daily',
];

export function MobileTimersTab({
  nowMs,
  displayTimezone,
  timers,
  characters,
  onNewTimer,
  onEditTimer,
  onResetTimer,
  onTogglePause,
  onDeleteTimer,
}: MobileTimersTabProps) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<'all' | TimerCategory>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'paused' | 'expired'>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return timers
      .map((t) => ({
        timer: t,
        remainingMs: getRemainingMs(t, nowMs),
        urgency: getTimerUrgency(t, nowMs),
      }))
      .filter(({ timer, urgency }) => {
        if (category !== 'all' && timer.category !== category) return false;
        if (statusFilter === 'paused' && timer.status !== 'paused') return false;
        if (statusFilter === 'expired' && urgency !== 'expired') return false;
        if (statusFilter === 'active' && (timer.status === 'paused' || urgency === 'expired')) {
          return false;
        }
        if (q) {
          const assignedNames = getAssignedCharacters(timer, characters)
            .map((c) => c.name)
            .join(' ');
          const hay = `${timer.title} ${timer.notes} ${assignedNames}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.timer.status === 'paused' && b.timer.status !== 'paused') return 1;
        if (a.timer.status !== 'paused' && b.timer.status === 'paused') return -1;
        return a.remainingMs - b.remainingMs;
      });
  }, [timers, characters, nowMs, search, category, statusFilter]);

  return (
    <div className="space-y-4">
      {/* Search + Add Timer CTA */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-[#7E8B9E] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск таймера или персонажа..."
            className="w-full min-h-[44px] pl-10 pr-3 text-sm bg-[#131820] border border-[#242F40] rounded-xl text-[#F1F5F9] placeholder-[#6B778B] focus:outline-none focus:border-[#D4A14A]"
          />
        </div>
        <button
          type="button"
          onClick={onNewTimer}
          className="min-h-[44px] px-3.5 rounded-xl bg-[#D4A14A] active:bg-[#E2B361] text-[#111317] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Таймер</span>
        </button>
      </div>

      {/* Horizontal category filter buttons */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 -mx-4 px-4">
        {CATEGORIES.map((cat) => {
          const active = category === cat;
          return (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`min-h-[38px] px-3.5 text-xs font-medium rounded-xl border transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-[#D4A14A]/15 border-[#D4A14A]/50 text-[#F4D08A]'
                  : 'bg-[#131820] border-[#222B3A] text-[#9BA6B8]'
              }`}
            >
              {cat === 'all' ? 'Все' : CATEGORY_PLURAL_LABELS[cat]}
            </button>
          );
        })}
      </div>

      {/* Status segmented bar */}
      <div className="grid grid-cols-4 gap-1 p-1 bg-[#131820] border border-[#222B3A] rounded-xl">
        {(
          [
            { id: 'all', label: 'Все' },
            { id: 'active', label: 'Идут' },
            { id: 'expired', label: 'Истекли' },
            { id: 'paused', label: 'Пауза' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setStatusFilter(tab.id)}
            className={`min-h-[36px] text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
              statusFilter === tab.id
                ? 'bg-[#1F2735] text-[#F1F5F9]'
                : 'text-[#8C98AB]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Timers list */}
      {filtered.length === 0 ? (
        <div className="bg-[#131820] border border-[#222B3A] rounded-2xl p-6 text-center space-y-2">
          <Clock className="w-8 h-8 text-[#5E6A7D] mx-auto" />
          <p className="text-sm font-medium text-[#CBD5E1]">Таймеры не найдены</p>
          <p className="text-xs text-[#7E8B9E]">
            Измените фильтр или создайте новый таймер кнопкой выше.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map(({ timer, remainingMs, urgency }) => {
            const assigned = getAssignedCharacters(timer, characters);
            const charLabel =
              timer.scope === 'global'
                ? 'Весь сервер'
                : assigned.length > 0
                  ? assigned.map((c) => c.name).join(', ')
                  : 'Без привязки';
            const isPaused = timer.status === 'paused';
            const isExpired = urgency === 'expired';
            const isConfirming = confirmDeleteId === timer.id;

            return (
              <article
                key={timer.id}
                className={`bg-[#131820] border rounded-2xl p-4 space-y-3 ${
                  isExpired
                    ? 'border-[#5B252B]'
                    : isPaused
                      ? 'border-[#252E3D] opacity-80'
                      : 'border-[#222B3A]'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <h3 className="text-[15px] font-semibold text-[#F1F5F9] leading-snug break-words">
                      {timer.title}
                    </h3>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#8C98AB]">
                      <span>{CATEGORY_LABELS[timer.category]}</span>
                      <span aria-hidden="true">·</span>
                      <span>{REPEAT_LABELS[timer.repeatMode]}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate max-w-[160px]">{charLabel}</span>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p
                      className={`text-lg font-mono font-semibold tabular-nums leading-tight ${
                        isPaused
                          ? 'text-[#9BA6B8]'
                          : isExpired
                            ? 'text-[#F87171]'
                            : urgency === 'critical'
                              ? 'text-[#FB923C]'
                              : urgency === 'warning'
                                ? 'text-[#E6B862]'
                                : 'text-[#F1F5F9]'
                      }`}
                    >
                      {isPaused
                        ? 'Пауза'
                        : isExpired
                          ? 'Истёк'
                          : formatCountdown(remainingMs)}
                    </p>
                    {!isPaused && (
                      <p className="text-[11px] font-mono tabular-nums text-[#7E8B9E] mt-0.5">
                        {formatOccurrenceShortRu(timer.targetTimeMs, displayTimezone)}
                      </p>
                    )}
                  </div>
                </div>

                {isConfirming ? (
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#1E2634]">
                    <span className="text-xs text-[#FCA5A5]">Удалить таймер?</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="min-h-[40px] px-3 text-xs font-medium text-[#CBD5E1] bg-[#1A212D] rounded-xl"
                      >
                        Отмена
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          onDeleteTimer(timer.id);
                        }}
                        className="min-h-[40px] px-3 text-xs font-semibold text-white bg-[#DC2626] rounded-xl"
                      >
                        Удалить
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onResetTimer(timer.id)}
                      className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 text-xs font-medium bg-[#1A212D] active:bg-[#242E3F] border border-[#2A3547] text-[#E6E9EF] rounded-xl transition-colors whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-[#D4A14A]" />
                      <span>Сбросить</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onTogglePause(timer.id)}
                      className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center bg-[#1A212D] active:bg-[#242E3F] border border-[#2A3547] text-[#CBD5E1] rounded-xl transition-colors"
                      aria-label={isPaused ? 'Возобновить' : 'Пауза'}
                    >
                      {isPaused ? (
                        <Play className="w-4 h-4 text-[#6EE7B7]" />
                      ) : (
                        <Pause className="w-4 h-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onEditTimer(timer)}
                      className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center bg-[#1A212D] active:bg-[#242E3F] border border-[#2A3547] text-[#CBD5E1] rounded-xl transition-colors"
                      aria-label="Изменить таймер"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(timer.id)}
                      className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center bg-[#1A212D] active:bg-[#311A1E] border border-[#2A3547] text-[#9BA6B8] active:text-[#FCA5A5] rounded-xl transition-colors"
                      aria-label="Удалить таймер"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
