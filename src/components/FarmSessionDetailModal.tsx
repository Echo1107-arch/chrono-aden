import { useEffect, useMemo, useState } from 'react';
import { ArrowUpDown, Clock, Package, Search, Trash2, X } from 'lucide-react';
import { formatFarmNumber, formatPerHour, formatPlayTimeMinutes } from '../lib/farmOcr';
import { formatCountdown } from '../lib/format';
import type { FarmItemEntry, FarmSessionMode } from '../types';

export interface FarmDetailModalData {
  id?: string;
  title: string;
  serverName: string;
  mode: FarmSessionMode;
  startedAtMs: number;
  endedAtMs: number;
  durationSec: number;
  exp: number;
  adena: number;
  trophiesCount: number | null;
  playTimeMinutes?: number | null;
  items: FarmItemEntry[];
  isSaved: boolean;
}

interface FarmSessionDetailModalProps {
  open: boolean;
  data: FarmDetailModalData | null;
  onClose: () => void;
  onDelete?: (sessionId: string) => void;
}

const MODE_LABELS: Record<FarmSessionMode, string> = {
  'start-finish': 'Старт → Финиш',
  'after-reset': 'После Сброса',
  live: 'Живой опрос',
};

export function FarmSessionDetailModal({
  open,
  data,
  onClose,
  onDelete,
}: FarmSessionDetailModalProps) {
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState<'count' | 'name'>('count');

  useEffect(() => {
    if (!open) return;
    setQuery('');
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  const filteredItems = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    const list = q
      ? data.items.filter((it) => it.name.toLowerCase().includes(q))
      : [...data.items];
    list.sort((a, b) =>
      sortBy === 'count'
        ? b.count - a.count || a.name.localeCompare(b.name, 'ru')
        : a.name.localeCompare(b.name, 'ru'),
    );
    return list;
  }, [data, query, sortBy]);

  const totalUnits = useMemo(
    () => (data ? data.items.reduce((sum, it) => sum + it.count, 0) : 0),
    [data],
  );

  if (!open || !data) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="farm-detail-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-xl border border-[#2C3748] bg-[#131820] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#232C3A] flex items-start justify-between gap-4 bg-[#0F141B]">
          <div className="min-w-0 space-y-1">
            <h3
              id="farm-detail-title"
              className="text-base font-display font-semibold text-[#F1F5F9]"
            >
              {data.title}
            </h3>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#8C98AB]">
              <span className="text-[#E6B862] font-medium">{data.serverName}</span>
              <span>·</span>
              <span>{MODE_LABELS[data.mode]}</span>
              <span>·</span>
              <span className="font-mono tabular-nums inline-flex items-center gap-1">
                <Clock className="w-3 h-3" />
                {formatCountdown(data.durationSec * 1000)}
              </span>
              <span>·</span>
              <span className="font-mono tabular-nums">
                {new Date(data.endedAtMs).toLocaleString('ru-RU', {
                  day: '2-digit',
                  month: '2-digit',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-[#8C98AB] hover:text-[#F1F5F9] hover:bg-[#1E2633] transition-colors shrink-0"
            aria-label="Закрыть подробный отчёт"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Summary KPIs */}
        <div className="px-5 py-4 border-b border-[#202836] grid grid-cols-2 sm:grid-cols-4 gap-3 bg-[#11161D]">
          <div className="rounded-lg border border-[#232C3A] bg-[#131820] p-3">
            <span className="block text-[11px] text-[#7E8B9E]">Опыт</span>
            <span className="block mt-1 text-sm font-mono font-semibold tabular-nums text-[#F1F5F9]">
              {formatFarmNumber(data.exp)}
            </span>
            <span className="block text-[11px] font-mono tabular-nums text-[#8C98AB]">
              {formatPerHour(data.exp, data.durationSec)}/ч
            </span>
          </div>
          <div className="rounded-lg border border-[#232C3A] bg-[#131820] p-3">
            <span className="block text-[11px] text-[#7E8B9E]">Адена</span>
            <span className="block mt-1 text-sm font-mono font-semibold tabular-nums text-[#E6B862]">
              {formatFarmNumber(data.adena)}
            </span>
            <span className="block text-[11px] font-mono tabular-nums text-[#8C98AB]">
              {formatPerHour(data.adena, data.durationSec)}/ч
            </span>
          </div>
          <div className="rounded-lg border border-[#232C3A] bg-[#131820] p-3">
            <span className="block text-[11px] text-[#7E8B9E]">Трофеи (в отчёте)</span>
            <span className="block mt-1 text-sm font-mono font-semibold tabular-nums text-[#93B8F8]">
              {data.trophiesCount !== null ? formatFarmNumber(data.trophiesCount) : '—'}
            </span>
            <span className="block text-[11px] text-[#8C98AB]">
              {typeof data.playTimeMinutes === 'number'
                ? formatPlayTimeMinutes(data.playTimeMinutes)
                : 'шт.'}
            </span>
          </div>
          <div className="rounded-lg border border-[#232C3A] bg-[#131820] p-3">
            <span className="block text-[11px] text-[#7E8B9E]">Добытые предметы</span>
            <span className="block mt-1 text-sm font-mono font-semibold tabular-nums text-[#F1F5F9]">
              {data.items.length} видов
            </span>
            <span className="block text-[11px] font-mono tabular-nums text-[#8C98AB]">
              всего {formatFarmNumber(totalUnits)} шт.
            </span>
          </div>
        </div>

        {/* Filter & Sort toolbar */}
        <div className="px-5 py-3 border-b border-[#202836] flex flex-wrap items-center justify-between gap-2 bg-[#131820]">
          <span className="text-xs font-medium text-[#CBD5E1]">
            Полный список предметов ({filteredItems.length}
            {query.trim() ? ` из ${data.items.length}` : ''})
          </span>
          <div className="flex items-center gap-2">
            {data.items.length > 5 && (
              <label className="relative flex items-center">
                <Search className="w-3.5 h-3.5 text-[#6F7E94] absolute left-2.5 pointer-events-none" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Поиск предмета…"
                  className="pl-8 pr-2.5 py-1.5 text-xs bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] placeholder:text-[#64748B] focus:outline-none focus:border-[#D4A14A] w-44"
                />
              </label>
            )}
            <button
              type="button"
              onClick={() => setSortBy((prev) => (prev === 'count' ? 'name' : 'count'))}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#CBD5E1] rounded-md transition-colors"
            >
              <ArrowUpDown className="w-3 h-3" />
              <span>{sortBy === 'count' ? 'По кол-ву' : 'По названию'}</span>
            </button>
          </div>
        </div>

        {/* Scrollable items list with icons */}
        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#1D2532]">
          {data.items.length === 0 ? (
            <div className="px-5 py-12 text-center space-y-2">
              <Package className="w-7 h-7 text-[#475569] mx-auto" />
              <p className="text-xs text-[#7E8B9E]">
                В этом отчёте пока нет распознанных предметов.
              </p>
            </div>
          ) : filteredItems.length === 0 ? (
            <p className="px-5 py-10 text-center text-xs text-[#7E8B9E]">
              По запросу «{query.trim()}» ничего не найдено.
            </p>
          ) : (
            filteredItems.map((item, idx) => (
              <div
                key={`${item.name}_${idx}`}
                className="px-5 py-2.5 flex items-center justify-between gap-4 hover:bg-[#171E29] transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {item.iconDataUrl ? (
                    <img
                      src={item.iconDataUrl}
                      alt={item.name}
                      className="w-9 h-9 rounded border border-[#2E3A4D] bg-[#0C0F14] object-cover shrink-0"
                    />
                  ) : (
                    <div
                      className="w-9 h-9 rounded border border-[#283344] bg-[#0F141B] flex items-center justify-center shrink-0"
                      title="Иконка не захвачена"
                    >
                      <Package className="w-4 h-4 text-[#64748B]" />
                    </div>
                  )}
                  <span className="text-sm text-[#F1F5F9] break-words leading-snug">
                    {item.name}
                  </span>
                </div>

                <div className="text-right shrink-0 space-y-0.5">
                  <span className="block text-sm font-mono font-semibold tabular-nums text-[#E6B862]">
                    ×{formatFarmNumber(item.count)}
                  </span>
                  <span className="block text-[11px] font-mono tabular-nums text-[#7E8B9E]">
                    {formatPerHour(item.count, data.durationSec)}/ч
                  </span>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#232C3A] bg-[#0F141B] flex items-center justify-between gap-3">
          <div>
            {data.isSaved && data.id && onDelete && (
              <button
                type="button"
                onClick={() => {
                  onDelete(data.id!);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#5B252B] bg-[#2B171A] hover:bg-[#3A1E22] text-[#FCA5A5] transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Удалить сессию</span>
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-semibold rounded-md bg-[#D4A14A] hover:bg-[#E2B361] text-[#111317] transition-colors"
          >
            Закрыть
          </button>
        </div>
      </div>
    </div>
  );
}
