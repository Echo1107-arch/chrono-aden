import { useMemo, useState } from 'react';
import {
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { CATEGORY_LABELS, CATEGORY_PLURAL_LABELS } from '../constants';
import {
  formatCountdown,
  formatLeadMinutes,
  getAssignedCharacters,
  getRemainingMs,
  getTimerUrgency,
  resolveSoundLabel,
} from '../lib/format';
import {
  areTimezonesDifferent,
  formatDateTimeInTz,
  formatWeeklyScheduleSummary,
  getTimezoneShortLabel,
  resolveScheduleEffectiveTz,
} from '../lib/schedule';
import type {
  Character,
  CustomAudioMeta,
  TimerCategory,
  TimerItem,
} from '../types';

interface TimersViewProps {
  nowMs: number;
  serverTimezone: string;
  displayTimezone: string;
  timers: TimerItem[];
  characters: Character[];
  customSounds: CustomAudioMeta[];
  onNewTimer: () => void;
  onEditTimer: (timer: TimerItem) => void;
  onDeleteTimer: (timerId: string) => void;
  onTogglePause: (timerId: string) => void;
  onToggleSound: (timerId: string) => void;
  onResetTimer: (timerId: string) => void;
  onTestSound: (timer: TimerItem) => void;
  onBulkAction: (ids: string[], action: 'pause' | 'resume' | 'reset' | 'delete') => void;
}

const URGENCY_LABELS = {
  expired: { label: 'Истёк', cls: 'text-[#F87171]' },
  critical: { label: 'Критично', cls: 'text-[#FB923C]' },
  warning: { label: 'Скоро', cls: 'text-[#FBBF24]' },
  nominal: { label: 'Активен', cls: 'text-[#34D399]' },
  paused: { label: 'Пауза', cls: 'text-[#94A3B8]' },
};

export function TimersView({
  nowMs,
  serverTimezone,
  displayTimezone,
  timers,
  characters,
  customSounds,
  onNewTimer,
  onEditTimer,
  onDeleteTimer,
  onTogglePause,
  onToggleSound,
  onResetTimer,
  onTestSound,
  onBulkAction,
}: TimersViewProps) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | TimerCategory>('all');
  const [charFilter, setCharFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'paused' | 'expired'>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...timers]
      .filter((t) => {
        if (categoryFilter !== 'all' && t.category !== categoryFilter) return false;
        if (charFilter !== 'all') {
          if (t.scope !== 'global' && !t.characterIds.includes(charFilter)) return false;
        }
        if (statusFilter === 'paused' && t.status !== 'paused') return false;
        if (statusFilter === 'active' && (t.status !== 'active' || getRemainingMs(t, nowMs) <= 0)) {
          return false;
        }
        if (statusFilter === 'expired' && !(t.status === 'active' && getRemainingMs(t, nowMs) <= 0)) {
          return false;
        }
        if (q) {
          const hay = `${t.title} ${t.notes} ${CATEGORY_LABELS[t.category]}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => getRemainingMs(a, nowMs) - getRemainingMs(b, nowMs));
  }, [timers, categoryFilter, charFilter, statusFilter, search, nowMs]);

  const allSelected =
    filtered.length > 0 && filtered.every((t) => selectedIds.includes(t.id));

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filtered.map((t) => t.id));
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const runBulk = (action: 'pause' | 'resume' | 'reset' | 'delete') => {
    if (selectedIds.length === 0) return;
    onBulkAction(selectedIds, action);
    if (action === 'delete') setSelectedIds([]);
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-4 h-4 text-[#6F7E94] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Поиск таймера..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-[#131820] border border-[#232C3A] rounded-md text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#D4A14A]"
            />
          </div>

          <select
            value={charFilter}
            onChange={(e) => setCharFilter(e.target.value)}
            className="px-3 py-2 text-sm bg-[#131820] border border-[#232C3A] rounded-md text-[#E6E9EF] focus:outline-none focus:border-[#D4A14A]"
          >
            <option value="all">Все персонажи</option>
            {characters.map((ch) => (
              <option key={ch.id} value={ch.id}>
                {ch.name}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as 'all' | 'active' | 'paused' | 'expired')
            }
            className="px-3 py-2 text-sm bg-[#131820] border border-[#232C3A] rounded-md text-[#E6E9EF] focus:outline-none focus:border-[#D4A14A]"
          >
            <option value="all">Любой статус</option>
            <option value="active">Активные</option>
            <option value="paused">На паузе</option>
            <option value="expired">Истекшие</option>
          </select>
        </div>

        <button
          type="button"
          onClick={onNewTimer}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Новый таймер</span>
        </button>
      </div>

      {/* Category Segmented Filter */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-[#131820] border border-[#232C3A] rounded-lg w-fit">
        <button
          type="button"
          onClick={() => setCategoryFilter('all')}
          className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            categoryFilter === 'all'
              ? 'bg-[#262016] text-[#E6B862]'
              : 'text-[#8C98AB] hover:text-[#F1F5F9]'
          }`}
        >
          Все
        </button>
        {(Object.keys(CATEGORY_PLURAL_LABELS) as TimerCategory[]).map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategoryFilter(cat)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              categoryFilter === cat
                ? 'bg-[#262016] text-[#E6B862]'
                : 'text-[#8C98AB] hover:text-[#F1F5F9]'
            }`}
          >
            {CATEGORY_PLURAL_LABELS[cat]}
          </button>
        ))}
      </div>

      {/* Bulk Action Bar */}
      {selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-[#1B222E] border border-[#344257] rounded-md">
          <span className="text-xs text-[#E6E9EF]">
            Выбрано таймеров: <strong className="font-mono tabular-nums">{selectedIds.length}</strong>
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => runBulk('pause')}
              className="px-2.5 py-1 text-xs font-medium bg-[#131820] hover:bg-[#232C3A] border border-[#2D3849] text-[#E6E9EF] rounded transition-colors whitespace-nowrap shrink-0"
            >
              Пауза
            </button>
            <button
              type="button"
              onClick={() => runBulk('resume')}
              className="px-2.5 py-1 text-xs font-medium bg-[#131820] hover:bg-[#232C3A] border border-[#2D3849] text-[#E6E9EF] rounded transition-colors whitespace-nowrap shrink-0"
            >
              Продолжить
            </button>
            <button
              type="button"
              onClick={() => runBulk('reset')}
              className="px-2.5 py-1 text-xs font-medium bg-[#131820] hover:bg-[#232C3A] border border-[#2D3849] text-[#D4A14A] rounded transition-colors whitespace-nowrap shrink-0"
            >
              Сбросить
            </button>
            <button
              type="button"
              onClick={() => runBulk('delete')}
              className="px-2.5 py-1 text-xs font-medium bg-[#2A171B] hover:bg-[#3A1E24] border border-[#5B252B] text-[#FCA5A5] rounded transition-colors whitespace-nowrap shrink-0"
            >
              Удалить
            </button>
          </div>
        </div>
      )}

      {/* High-Density Data Table */}
      <div className="bg-[#131820] border border-[#232C3A] rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#232C3A] text-xs font-medium text-[#8C98AB] bg-[#10151C]">
                <th className="py-3 pl-4 pr-2 w-10">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleSelectAll}
                    className="accent-[#D4A14A]"
                    aria-label="Выбрать все таймеры"
                  />
                </th>
                <th className="py-3 px-3">Название</th>
                <th className="py-3 px-3">Персонажи</th>
                <th className="py-3 px-3 text-right">Осталось</th>
                <th className="py-3 px-3 hidden md:table-cell">Оповещения</th>
                <th className="py-3 px-3 hidden xl:table-cell">Звук</th>
                <th className="py-3 pl-3 pr-4 text-right">Действия</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2633] text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-[#8C98AB]">
                    По выбранным фильтрам таймеры не найдены.
                  </td>
                </tr>
              ) : (
                filtered.map((timer) => {
                  const urgency = getTimerUrgency(timer, nowMs);
                  const uMeta = URGENCY_LABELS[urgency];
                  const remMs = getRemainingMs(timer, nowMs);
                  const assigned = getAssignedCharacters(timer, characters);
                  const soundLabel = resolveSoundLabel(timer.soundPreset, customSounds);
                  const checked = selectedIds.includes(timer.id);

                  return (
                    <tr
                      key={timer.id}
                      className={`hover:bg-[#181F2A] transition-colors ${
                        checked ? 'bg-[#19202B]' : ''
                      }`}
                    >
                      <td className="py-3 pl-4 pr-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSelectOne(timer.id)}
                          className="accent-[#D4A14A]"
                          aria-label={`Выбрать ${timer.title}`}
                        />
                      </td>
                      <td className="py-3 px-3 min-w-[200px]">
                        <button
                          type="button"
                          onClick={() => onEditTimer(timer)}
                          className="text-left font-medium text-[#F1F5F9] hover:text-[#E6B862] transition-colors block truncate max-w-[280px]"
                        >
                          {timer.title}
                        </button>
                        <p className="text-xs text-[#7E8B9E] truncate max-w-[300px]">
                          {CATEGORY_LABELS[timer.category]}
                          <span aria-hidden="true"> · </span>
                          <span className={uMeta.cls}>{uMeta.label}</span>
                          {timer.weeklySchedule && timer.weeklySchedule.slots.length > 0 && (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span className="text-[#CBD5E1]">
                                {formatWeeklyScheduleSummary(
                                  timer.weeklySchedule,
                                  serverTimezone,
                                  displayTimezone,
                                )}
                              </span>
                              {areTimezonesDifferent(
                                resolveScheduleEffectiveTz(timer.weeklySchedule, serverTimezone),
                                displayTimezone,
                              ) && (
                                <span className="text-[#6F7E94]">
                                  {' '}({getTimezoneShortLabel(resolveScheduleEffectiveTz(timer.weeklySchedule, serverTimezone))})
                                </span>
                              )}
                            </>
                          )}
                          {timer.notes && !timer.weeklySchedule ? ` · ${timer.notes}` : ''}
                        </p>
                      </td>
                      <td className="py-3 px-3 text-xs text-[#CBD5E1] min-w-[140px]">
                        {timer.scope === 'global'
                          ? 'Все / Глобально'
                          : assigned.length > 0
                            ? assigned.map((c) => c.name).join(', ')
                            : 'Не назначен'}
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div className={`font-mono font-semibold tabular-nums ${uMeta.cls}`}>
                          {formatCountdown(remMs)}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[#6F7E94]">
                          {timer.status === 'paused'
                            ? 'Остановлен'
                            : formatDateTimeInTz(timer.targetTimeMs, displayTimezone)}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-xs text-[#8C98AB] hidden md:table-cell whitespace-nowrap">
                        {!timer.alertEnabled
                          ? 'Отключены'
                          : timer.leadAlertMinutes.length > 0
                            ? timer.leadAlertMinutes.map((m) => `-${formatLeadMinutes(m)}`).join(' · ')
                            : 'По завершении'}
                      </td>
                      <td className="py-3 px-3 text-xs text-[#9BA6B8] hidden xl:table-cell max-w-[160px] truncate">
                        {timer.soundEnabled === false ? (
                          <span className="inline-flex items-center gap-1 text-[#7E8B9E]">
                            <VolumeX className="w-3.5 h-3.5 shrink-0" />
                            <span>Без звука</span>
                          </span>
                        ) : (
                          soundLabel
                        )}
                      </td>
                      <td className="py-3 pl-3 pr-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onToggleSound(timer.id)}
                            className={`p-1.5 rounded transition-colors ${
                              timer.soundEnabled === false
                                ? 'text-[#F87171] bg-[#2B171A] hover:bg-[#3A1E22]'
                                : 'text-[#8C98AB] hover:text-[#D4A14A] hover:bg-[#232D3C]'
                            }`}
                            title={
                              timer.soundEnabled === false
                                ? 'Звук отключён (всплывающие уведомления работают) — нажать для включения звука'
                                : 'Отключить звук события (всплывающие уведомления останутся)'
                            }
                            aria-label={
                              timer.soundEnabled === false
                                ? 'Включить звук события'
                                : 'Отключить звук события'
                            }
                          >
                            {timer.soundEnabled === false ? (
                              <VolumeX className="w-4 h-4" />
                            ) : (
                              <Volume2 className="w-4 h-4" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => onTestSound(timer)}
                            className="p-1.5 text-[#8C98AB] hover:text-[#D4A14A] hover:bg-[#232D3C] rounded transition-colors text-[11px] font-medium"
                            title="Прослушать сигнал"
                            aria-label="Прослушать сигнал"
                          >
                            Тест
                          </button>
                          <button
                            type="button"
                            onClick={() => onTogglePause(timer.id)}
                            className="p-1.5 text-[#8C98AB] hover:text-[#F1F5F9] hover:bg-[#232D3C] rounded transition-colors"
                            title={timer.status === 'paused' ? 'Продолжить' : 'Пауза'}
                            aria-label={timer.status === 'paused' ? 'Продолжить' : 'Пауза'}
                          >
                            {timer.status === 'paused' ? (
                              <Play className="w-4 h-4" />
                            ) : (
                              <Pause className="w-4 h-4" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => onResetTimer(timer.id)}
                            className="p-1.5 text-[#8C98AB] hover:text-[#D4A14A] hover:bg-[#232D3C] rounded transition-colors"
                            title="Перезапустить"
                            aria-label="Перезапустить"
                          >
                            <RotateCcw className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onEditTimer(timer)}
                            className="p-1.5 text-[#8C98AB] hover:text-[#F1F5F9] hover:bg-[#232D3C] rounded transition-colors"
                            title="Редактировать"
                            aria-label="Редактировать"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteTimer(timer.id)}
                            className="p-1.5 text-[#8C98AB] hover:text-[#F87171] hover:bg-[#2A171B] rounded transition-colors"
                            title="Удалить"
                            aria-label="Удалить"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
