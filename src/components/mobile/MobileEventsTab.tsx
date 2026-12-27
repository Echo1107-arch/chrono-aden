import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CalendarClock,
  Crown,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
} from 'lucide-react';
import { CATEGORY_LABELS } from '../../constants';
import {
  type BoostThresholds,
  formatCountdown,
  getAssignedCharacters,
  getBoostUrgency,
  getCharacterBoost,
  getRemainingMs,
  getTimerProgressPct,
  getTimerUrgency,
} from '../../lib/format';
import type { PushEnvironmentInfo } from '../../lib/pushNotifications';
import { formatOccurrenceShortRu, getTimezoneShortLabel } from '../../lib/schedule';
import type { Character, ServerProfile, TimerItem } from '../../types';

interface MobileEventsTabProps {
  nowMs: number;
  activeServer: ServerProfile;
  displayTimezone: string;
  timers: TimerItem[];
  characters: Character[];
  boostThresholds: BoostThresholds;
  browserNotificationsEnabled: boolean;
  pushInfo: PushEnvironmentInfo;
  onOpenPushSheet: () => void;
  onNewTimer: () => void;
  onEditTimer: (timer: TimerItem) => void;
  onResetTimer: (timerId: string) => void;
  onTogglePause: (timerId: string) => void;
  onOpenCharacters: () => void;
}

type EventsFilter = 'upcoming24' | 'all' | 'expired';

export function MobileEventsTab({
  nowMs,
  activeServer,
  displayTimezone,
  timers,
  characters,
  boostThresholds,
  browserNotificationsEnabled,
  pushInfo,
  onOpenPushSheet,
  onNewTimer,
  onEditTimer,
  onResetTimer,
  onTogglePause,
  onOpenCharacters,
}: MobileEventsTabProps) {
  const [filter, setFilter] = useState<EventsFilter>('upcoming24');

  const sortedActive = useMemo(() => {
    return timers
      .filter((t) => t.status !== 'paused')
      .map((t) => ({
        timer: t,
        remainingMs: getRemainingMs(t, nowMs),
        urgency: getTimerUrgency(t, nowMs),
      }))
      .sort((a, b) => a.remainingMs - b.remainingMs);
  }, [timers, nowMs]);

  const expiredCount = useMemo(
    () => sortedActive.filter((x) => x.remainingMs <= 0).length,
    [sortedActive],
  );

  const next24hCount = useMemo(
    () => sortedActive.filter((x) => x.remainingMs > 0 && x.remainingMs <= 24 * 3600 * 1000).length,
    [sortedActive],
  );

  const filteredItems = useMemo(() => {
    if (filter === 'expired') {
      return sortedActive.filter((x) => x.remainingMs <= 0);
    }
    if (filter === 'upcoming24') {
      const within24 = sortedActive.filter(
        (x) => x.remainingMs <= 24 * 3600 * 1000,
      );
      return within24.length > 0 ? within24 : sortedActive.slice(0, 8);
    }
    return sortedActive;
  }, [sortedActive, filter]);

  // Expiring PA & server bonuses summary
  const expiringBoosts = useMemo(() => {
    const serverBonuses = activeServer.bonusDefinitions ?? [];
    const alerts: { charName: string; label: string; remainingMs: number | null; urgency: string }[] = [];
    for (const ch of characters) {
      const items = [
        { label: 'Премиум аккаунт', boost: ch.premiumAccount },
        ...serverBonuses.map((def) => ({
          label: def.label,
          boost: getCharacterBoost(ch, def.id),
        })),
      ];
      for (const item of items) {
        const u = getBoostUrgency(item.boost, nowMs, boostThresholds);
        if (u === 'expired' || u === 'critical' || u === 'urgent' || u === 'warning') {
          alerts.push({
            charName: ch.name,
            label: item.label,
            remainingMs:
              item.boost?.expiresAtMs != null ? item.boost.expiresAtMs - nowMs : null,
            urgency: u,
          });
        }
      }
    }
    return alerts.sort((a, b) => (a.remainingMs ?? 0) - (b.remainingMs ?? 0));
  }, [characters, activeServer.bonusDefinitions, nowMs, boostThresholds]);

  const pushReady =
    browserNotificationsEnabled && pushInfo.permission === 'granted';

  return (
    <div className="space-y-4">
      {/* Compact Push callout when Push is not yet enabled */}
      {!pushReady && (
        <button
          type="button"
          onClick={onOpenPushSheet}
          className="w-full text-left bg-[#151B25] border border-[#D4A14A]/35 rounded-2xl p-4 flex items-center justify-between gap-3 active:scale-[0.99] transition-transform min-h-[60px]"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#D4A14A]/15 flex items-center justify-center shrink-0">
              <Bell className="w-5 h-5 text-[#E6B862]" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#F1F5F9] truncate">
                Включите Push-уведомления
              </p>
              <p className="text-xs text-[#9BA6B8] truncate">
                {pushInfo.needsIOSInstall
                  ? 'Добавьте на экран «Домой» в Safari для Push'
                  : 'Оповещения о событиях, таймерах и зарядах с ПК'}
              </p>
            </div>
          </div>
          <span className="text-xs font-semibold text-[#E6B862] whitespace-nowrap shrink-0">
            Настроить
          </span>
        </button>
      )}

      {/* Top 2-column summary strip */}
      <div className="grid grid-cols-2 gap-3">
        <div className="bg-[#131820] border border-[#222B3A] rounded-2xl p-4">
          <p className="text-xs text-[#8C98AB]">За 24 часа</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1">
            {next24hCount}
          </p>
          <p className="text-[11px] text-[#7E8B9E] mt-0.5 truncate">
            Пояс: {getTimezoneShortLabel(displayTimezone)}
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenCharacters}
          className="text-left bg-[#131820] border border-[#222B3A] rounded-2xl p-4 active:scale-[0.99] transition-transform"
        >
          <div className="flex items-center justify-between gap-1">
            <p className="text-xs text-[#8C98AB] truncate">ПА и бонусы</p>
            <Crown className="w-3.5 h-3.5 text-[#D4A14A] shrink-0" />
          </div>
          <p
            className={`text-2xl font-mono font-semibold tabular-nums mt-1 ${
              expiringBoosts.length > 0 ? 'text-[#F87171]' : 'text-[#6EE7B7]'
            }`}
          >
            {expiringBoosts.length}
          </p>
          <p className="text-[11px] text-[#7E8B9E] mt-0.5 truncate">
            {expiringBoosts.length > 0 ? 'Скоро истекают' : 'Всё активно'}
          </p>
        </button>
      </div>

      {/* Expiring PA / Bonus details if any */}
      {expiringBoosts.length > 0 && (
        <div className="bg-[#1A1517] border border-[#5B252B]/70 rounded-2xl p-3.5 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#FCA5A5]">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Истекают ПА и бонусы</span>
          </div>
          <div className="divide-y divide-[#2E2024]">
            {expiringBoosts.slice(0, 4).map((b, idx) => (
              <div
                key={`${b.charName}-${b.label}-${idx}`}
                className="py-1.5 flex items-center justify-between gap-2 text-xs"
              >
                <span className="text-[#E6E9EF] truncate">
                  {b.charName} · <span className="text-[#9BA6B8]">{b.label}</span>
                </span>
                <span className="font-mono tabular-nums text-[#FCA5A5] shrink-0">
                  {b.remainingMs === null
                    ? '—'
                    : b.remainingMs <= 0
                      ? 'Истёк'
                      : formatCountdown(b.remainingMs)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filter segmented control + quick add */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 p-1 bg-[#131820] border border-[#222B3A] rounded-xl flex-1 min-w-0">
          <button
            type="button"
            onClick={() => setFilter('upcoming24')}
            className={`flex-1 min-h-[38px] px-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap truncate ${
              filter === 'upcoming24'
                ? 'bg-[#1F2735] text-[#F1F5F9]'
                : 'text-[#8C98AB]'
            }`}
          >
            Ближайшие
          </button>
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`flex-1 min-h-[38px] px-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap truncate ${
              filter === 'all' ? 'bg-[#1F2735] text-[#F1F5F9]' : 'text-[#8C98AB]'
            }`}
          >
            Все ({sortedActive.length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('expired')}
            className={`flex-1 min-h-[38px] px-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap truncate ${
              filter === 'expired'
                ? 'bg-[#361C20] text-[#FCA5A5]'
                : expiredCount > 0
                  ? 'text-[#FCA5A5]'
                  : 'text-[#8C98AB]'
            }`}
          >
            Истекли ({expiredCount})
          </button>
        </div>

        <button
          type="button"
          onClick={onNewTimer}
          className="min-h-[46px] min-w-[46px] rounded-xl bg-[#D4A14A] active:bg-[#E2B361] text-[#111317] flex items-center justify-center shrink-0 transition-colors"
          aria-label="Новый таймер"
          title="Новый таймер"
        >
          <Plus className="w-5 h-5" />
        </button>
      </div>

      {/* Upcoming events list */}
      {filteredItems.length === 0 ? (
        <div className="bg-[#131820] border border-[#222B3A] rounded-2xl p-6 text-center space-y-2">
          <CalendarClock className="w-8 h-8 text-[#5E6A7D] mx-auto" />
          <p className="text-sm font-medium text-[#CBD5E1]">
            {filter === 'expired'
              ? 'Нет просроченных событий'
              : 'Нет запланированных событий'}
          </p>
          <p className="text-xs text-[#7E8B9E]">
            Добавьте новый таймер или переключите фильтр выше.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredItems.map(({ timer, remainingMs, urgency }) => {
            const assigned = getAssignedCharacters(timer, characters);
            const charLabel =
              timer.scope === 'global'
                ? 'Весь сервер'
                : assigned.length > 0
                  ? assigned.map((c) => c.name).join(', ')
                  : 'Без привязки';
            const progressPct = getTimerProgressPct(timer, nowMs);
            const isExpired = urgency === 'expired';
            const isCritical = urgency === 'critical';
            const isWarning = urgency === 'warning';

            return (
              <article
                key={timer.id}
                className={`bg-[#131820] border rounded-2xl p-4 space-y-3 ${
                  isExpired
                    ? 'border-[#5B252B]'
                    : isCritical
                      ? 'border-[#D4A14A]/60'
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
                      <span className="truncate max-w-[180px]">{charLabel}</span>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p
                      className={`text-lg font-mono font-semibold tabular-nums leading-tight ${
                        isExpired
                          ? 'text-[#F87171]'
                          : isCritical
                            ? 'text-[#FB923C]'
                            : isWarning
                              ? 'text-[#E6B862]'
                              : 'text-[#F1F5F9]'
                      }`}
                    >
                      {isExpired ? 'Истёк' : formatCountdown(remainingMs)}
                    </p>
                    <p className="text-[11px] font-mono tabular-nums text-[#7E8B9E] mt-0.5">
                      {formatOccurrenceShortRu(timer.targetTimeMs, displayTimezone)}
                    </p>
                  </div>
                </div>

                {/* Progress bar */}
                <div className="w-full h-1.5 bg-[#0C0F14] rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      isExpired
                        ? 'bg-[#F87171]'
                        : isCritical
                          ? 'bg-[#FB923C]'
                          : 'bg-[#D4A14A]'
                    }`}
                    style={{ width: `${isExpired ? 100 : Math.max(3, progressPct)}%` }}
                  />
                </div>

                {/* Action buttons (44px touch targets) */}
                <div className="flex items-center gap-2 pt-0.5">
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
                    aria-label={timer.status === 'paused' ? 'Возобновить' : 'Пауза'}
                  >
                    {timer.status === 'paused' ? (
                      <Play className="w-4 h-4 text-[#6EE7B7]" />
                    ) : (
                      <Pause className="w-4 h-4" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onEditTimer(timer)}
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center bg-[#1A212D] active:bg-[#242E3F] border border-[#2A3547] text-[#CBD5E1] rounded-xl transition-colors"
                    aria-label="Редактировать таймер"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
