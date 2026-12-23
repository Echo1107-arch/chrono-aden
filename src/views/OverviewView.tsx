import { useState } from 'react';
import {
  ChevronRight,
  Layers,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Server,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  CHRONICLE_SHORT_LABELS,
  HERO_BANNER_SRC,
} from '../constants';
import {
  formatCountdown,
  formatDateTimeRu,
  formatLeadMinutes,
  formatThresholdLabel,
  getAssignedCharacters,
  getBoostUrgency,
  getCharacterBoost,
  getRemainingMs,
  getTimerProgressPct,
  getTimerUrgency,
  resolveSoundLabel,
  type BoostThresholds,
} from '../lib/format';
import {
  areTimezonesDifferent,
  formatWeeklyScheduleSummary,
  getTimezoneShortLabel,
  resolveScheduleEffectiveTz,
} from '../lib/schedule';
import { CharacterEmblem } from '../components/CharacterEmblem';
import type {
  AlertLogEntry,
  Character,
  CustomAudioMeta,
  ServerProfile,
  TimerItem,
} from '../types';

interface OverviewViewProps {
  nowMs: number;
  serverTimezone: string;
  displayTimezone: string;
  servers: ServerProfile[];
  activeServer: ServerProfile;
  allCharacters: Character[];
  allTimers: TimerItem[];
  characters: Character[];
  timers: TimerItem[];
  alertLogs: AlertLogEntry[];
  customSounds: CustomAudioMeta[];
  boostThresholds: BoostThresholds;
  onSelectServer: (serverId: string) => void;
  onNewTimer: () => void;
  onEditTimer: (timer: TimerItem) => void;
  onTogglePause: (timerId: string) => void;
  onResetTimer: (timerId: string) => void;
  onExtendTimer: (timerId: string, extraSeconds: number) => void;
  onTestTimerSound: (timer: TimerItem) => void;
  onToggleCharacterMute: (charId: string) => void;
  onTestCharacterSound: (character: Character) => void;
  onGoToView: (view: 'timers' | 'characters' | 'templates' | 'sounds' | 'servers') => void;
  onClearLogs: () => void;
}

const URGENCY_META = {
  expired: { label: 'Истёк', text: 'text-[#F87171]', bar: 'bg-[#DC2626]' },
  critical: { label: 'Критично', text: 'text-[#FB923C]', bar: 'bg-[#EA580C]' },
  warning: { label: 'Скоро', text: 'text-[#FBBF24]', bar: 'bg-[#D97706]' },
  nominal: { label: 'Активен', text: 'text-[#34D399]', bar: 'bg-[#D4A14A]' },
  paused: { label: 'Пауза', text: 'text-[#94A3B8]', bar: 'bg-[#475569]' },
};

const BOOST_COLOR_CLASS = {
  active: 'text-[#34D399]',
  warning: 'text-[#FBBF24]',
  urgent: 'text-[#FB923C]',
  critical: 'text-[#F87171]',
  expired: 'text-[#F87171]',
  none: 'text-[#64748B]',
};

const CHAR_SORT_STORAGE_KEY = 'aden_overview_char_sort_v1';
const OVERVIEW_SCOPE_STORAGE_KEY = 'aden_overview_scope_v1';

type OverviewScope = 'current' | 'all';

function loadCharSortMode(): string {
  if (typeof window === 'undefined') return 'default';
  try {
    const val = window.localStorage.getItem(CHAR_SORT_STORAGE_KEY);
    if (val === 'default' || val === 'pa' || (val && val.startsWith('bonus:'))) {
      return val;
    }
    if (val === 'rune') return 'bonus:king_rune';
  } catch {
    // ignore storage errors
  }
  return 'default';
}

function loadOverviewScope(): OverviewScope {
  if (typeof window === 'undefined') return 'current';
  try {
    const val = window.localStorage.getItem(OVERVIEW_SCOPE_STORAGE_KEY);
    if (val === 'all' || val === 'current') return val;
  } catch {
    // ignore storage errors
  }
  return 'current';
}

function getBoostSortKey(boost: Character['premiumAccount']): number {
  if (!boost?.active) return Number.POSITIVE_INFINITY;
  if (boost.expiresAtMs === null) return Number.MAX_SAFE_INTEGER;
  return boost.expiresAtMs;
}

function getHighestBoostUrgencyColor(urgencies: string[]): string {
  if (urgencies.includes('expired') || urgencies.includes('critical')) return 'text-[#F87171]';
  if (urgencies.includes('urgent')) return 'text-[#FB923C]';
  if (urgencies.includes('warning')) return 'text-[#FBBF24]';
  return 'text-[#F1F5F9]';
}

function isExpiringUrgency(u: string): boolean {
  return u === 'warning' || u === 'urgent' || u === 'critical' || u === 'expired';
}

export function OverviewView({
  nowMs,
  serverTimezone,
  displayTimezone,
  servers,
  activeServer,
  allCharacters,
  allTimers,
  characters,
  timers,
  alertLogs,
  customSounds,
  boostThresholds,
  onSelectServer,
  onNewTimer,
  onEditTimer,
  onTogglePause,
  onResetTimer,
  onExtendTimer,
  onTestTimerSound,
  onToggleCharacterMute,
  onTestCharacterSound,
  onGoToView,
  onClearLogs,
}: OverviewViewProps) {
  const [charSortMode, setCharSortMode] = useState<string>(() => loadCharSortMode());
  const [overviewScope, setOverviewScope] = useState<OverviewScope>(() => loadOverviewScope());

  const effectiveScope: OverviewScope = servers.length > 1 ? overviewScope : 'current';
  const activeBonusDefs = activeServer.bonusDefinitions ?? [];
  const warningLabel = formatThresholdLabel(boostThresholds.warningHours);

  const effectiveSortMode =
    charSortMode === 'pa' ||
    (charSortMode.startsWith('bonus:') &&
      activeBonusDefs.some((d) => `bonus:${d.id}` === charSortMode))
      ? charSortMode
      : 'default';

  const handleChangeCharSort = (mode: string) => {
    setCharSortMode(mode);
    try {
      window.localStorage.setItem(CHAR_SORT_STORAGE_KEY, mode);
    } catch {
      // ignore storage errors
    }
  };

  const handleChangeScope = (scope: OverviewScope) => {
    setOverviewScope(scope);
    try {
      window.localStorage.setItem(OVERVIEW_SCOPE_STORAGE_KEY, scope);
    } catch {
      // ignore storage errors
    }
  };

  const activeTimers = timers.filter((t) => t.status === 'active');
  const urgentCount = activeTimers.filter((t) => {
    const rem = getRemainingMs(t, nowMs);
    return rem > 0 && rem <= 3600 * 1000;
  }).length;
  const expiredCount = activeTimers.filter((t) => getRemainingMs(t, nowMs) <= 0).length;
  const activeCharCount = characters.filter((c) => !c.muted).length;

  const expiringPaUrgencies = characters
    .map((c) => getBoostUrgency(c.premiumAccount, nowMs, boostThresholds))
    .filter(isExpiringUrgency);

  const expiringByBonus = activeBonusDefs.map((def) => {
    const urgs = characters
      .map((c) => getBoostUrgency(getCharacterBoost(c, def.id), nowMs, boostThresholds))
      .filter(isExpiringUrgency);
    return { def, urgs };
  });

  const expiringExtraUrgencies = expiringByBonus.flatMap((entry) => entry.urgs);
  const allExpiringUrgencies = [...expiringPaUrgencies, ...expiringExtraUrgencies];
  const expiringBoostsCount = allExpiringUrgencies.length;
  const expiringBoostsColor = getHighestBoostUrgencyColor(allExpiringUrgencies);

  const getCharacterSortKey = (ch: Character): number => {
    if (effectiveSortMode === 'pa') {
      return getBoostSortKey(ch.premiumAccount);
    }
    if (effectiveSortMode.startsWith('bonus:')) {
      const bonusId = effectiveSortMode.slice(6);
      return getBoostSortKey(getCharacterBoost(ch, bonusId));
    }
    const keys = [getBoostSortKey(ch.premiumAccount)];
    for (const def of activeBonusDefs) {
      keys.push(getBoostSortKey(getCharacterBoost(ch, def.id)));
    }
    return Math.min(...keys);
  };

  const sortedCharacters = [...characters].sort((a, b) => {
    const keyA = getCharacterSortKey(a);
    const keyB = getCharacterSortKey(b);
    if (keyA !== keyB) return keyA - keyB;
    return a.name.localeCompare(b.name, 'ru');
  });

  const sortedUpcoming = [...timers]
    .sort((a, b) => {
      if (a.status === 'paused' && b.status !== 'paused') return 1;
      if (b.status === 'paused' && a.status !== 'paused') return -1;
      return getRemainingMs(a, nowMs) - getRemainingMs(b, nowMs);
    })
    .slice(0, 6);

  // All-servers summary aggregates
  const serverSummaries = servers.map((srv) => {
    const srvChars = allCharacters.filter((c) => c.serverId === srv.id);
    const srvTimers = allTimers.filter((t) => t.serverId === srv.id);
    const srvActiveTimers = srvTimers.filter((t) => t.status === 'active');
    const srvBonuses = srv.bonusDefinitions ?? [];
    const srvUrgencies: string[] = [];
    for (const ch of srvChars) {
      const paU = getBoostUrgency(ch.premiumAccount, nowMs, boostThresholds);
      if (isExpiringUrgency(paU)) srvUrgencies.push(paU);
      for (const def of srvBonuses) {
        const bU = getBoostUrgency(getCharacterBoost(ch, def.id), nowMs, boostThresholds);
        if (isExpiringUrgency(bU)) srvUrgencies.push(bU);
      }
    }
    const nearestTimer = [...srvActiveTimers].sort(
      (a, b) => getRemainingMs(a, nowMs) - getRemainingMs(b, nowMs),
    )[0];
    const expiredTimersCount = srvActiveTimers.filter(
      (t) => getRemainingMs(t, nowMs) <= 0,
    ).length;

    return {
      server: srv,
      charsCount: srvChars.length,
      activeTimersCount: srvActiveTimers.length,
      expiredTimersCount,
      expiringBoostsCount: srvUrgencies.length,
      expiringBoostsColor: getHighestBoostUrgencyColor(srvUrgencies),
      nearestTimer,
      bonusesCount: srvBonuses.length,
    };
  });

  const totalAllActiveTimers = serverSummaries.reduce((sum, s) => sum + s.activeTimersCount, 0);
  const totalAllChars = serverSummaries.reduce((sum, s) => sum + s.charsCount, 0);
  const totalAllExpiring = serverSummaries.reduce((sum, s) => sum + s.expiringBoostsCount, 0);
  const totalAllExpired = serverSummaries.reduce((sum, s) => sum + s.expiredTimersCount, 0);
  const globalNearestTimers = [...allTimers]
    .filter((t) => t.status === 'active')
    .sort((a, b) => getRemainingMs(a, nowMs) - getRemainingMs(b, nowMs))
    .slice(0, 6);

  return (
    <div className="space-y-6">
      {servers.length > 1 && (
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div
            className="inline-flex items-center p-0.5 bg-[#131820] border border-[#232C3A] rounded-md"
            role="group"
            aria-label="Режим обзора"
          >
            <button
              type="button"
              onClick={() => handleChangeScope('current')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                effectiveScope === 'current'
                  ? 'bg-[#1F2735] text-[#E6B862]'
                  : 'text-[#8C98AB] hover:text-[#E6E9EF]'
              }`}
            >
              <Server className="w-3.5 h-3.5" />
              <span className="truncate max-w-[160px]">{activeServer.name}</span>
            </button>
            <button
              type="button"
              onClick={() => handleChangeScope('all')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                effectiveScope === 'all'
                  ? 'bg-[#1F2735] text-[#E6B862]'
                  : 'text-[#8C98AB] hover:text-[#E6E9EF]'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Все серверы ({servers.length})</span>
            </button>
          </div>

          {effectiveScope === 'all' && (
            <button
              type="button"
              onClick={() => onGoToView('servers')}
              className="text-xs font-medium text-[#D4A14A] hover:text-[#E6B862] transition-colors whitespace-nowrap shrink-0"
            >
              Настройка серверов
            </button>
          )}
        </div>
      )}

      {effectiveScope === 'all' ? (
        <div className="space-y-6">
          {/* Compact All-Servers KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 border border-[#232C3A] rounded-lg bg-[#131820] divide-y lg:divide-y-0 lg:divide-x divide-[#232C3A]">
            <div className="px-5 py-4">
              <p className="text-xs text-[#8C98AB]">Серверов</p>
              <p className="text-2xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1">
                {servers.length}
              </p>
            </div>
            <div className="px-5 py-4">
              <p className="text-xs text-[#8C98AB]">Активных таймеров</p>
              <p className="text-2xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1">
                {totalAllActiveTimers}
              </p>
              {totalAllExpired > 0 && (
                <p className="text-[11px] font-mono tabular-nums text-[#F87171] mt-0.5">
                  Истекло: {totalAllExpired}
                </p>
              )}
            </div>
            <div className="px-5 py-4">
              <p className="text-xs text-[#8C98AB]">Истекает ПА/бонусов (до {warningLabel})</p>
              <p
                className={`text-2xl font-mono font-semibold tabular-nums mt-1 ${
                  totalAllExpiring > 0 ? 'text-[#FBBF24]' : 'text-[#F1F5F9]'
                }`}
              >
                {totalAllExpiring}
              </p>
            </div>
            <div className="px-5 py-4">
              <p className="text-xs text-[#8C98AB]">Всего персонажей</p>
              <p className="text-2xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1">
                {totalAllChars}
              </p>
            </div>
          </div>

          {/* Server Summary Cards */}
          <section className="space-y-3">
            <h3 className="text-base font-display font-semibold text-[#F1F5F9]">
              Сводка по серверам
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {serverSummaries.map((item) => {
                const { server: srv, nearestTimer } = item;
                const isActive = srv.id === activeServer.id;
                const nearestRem = nearestTimer ? getRemainingMs(nearestTimer, nowMs) : null;
                const nearestUrg = nearestTimer ? getTimerUrgency(nearestTimer, nowMs) : null;

                return (
                  <button
                    key={srv.id}
                    type="button"
                    onClick={() => {
                      onSelectServer(srv.id);
                      handleChangeScope('current');
                    }}
                    className={`text-left bg-[#131820] border rounded-lg p-4 flex flex-col gap-3 transition-colors hover:bg-[#171E29] ${
                      isActive ? 'border-[#D4A14A]/70' : 'border-[#232C3A] hover:border-[#334155]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-3 h-3 rounded-full shrink-0"
                          style={{ backgroundColor: srv.colorHex || '#D4A14A' }}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <h4 className="text-sm font-display font-semibold text-[#F1F5F9] truncate">
                            {srv.name}
                          </h4>
                          <p className="text-[11px] text-[#7E8B9E] truncate">
                            {CHRONICLE_SHORT_LABELS[srv.chronicle ?? 'main']}
                            {srv.region ? ` · ${srv.region}` : ''}
                            {item.bonusesCount === 0 ? ' · Только ПА' : ` · ПА + ${item.bonusesCount}`}
                          </p>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#64748B] shrink-0 mt-0.5" />
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#1E2633] text-xs">
                      <div>
                        <p className="text-[10px] text-[#6F7E94]">Персон.</p>
                        <p className="font-mono font-semibold tabular-nums text-[#E6E9EF]">
                          {item.charsCount}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#6F7E94]">Таймеров</p>
                        <p
                          className={`font-mono font-semibold tabular-nums ${
                            item.expiredTimersCount > 0 ? 'text-[#F87171]' : 'text-[#E6E9EF]'
                          }`}
                        >
                          {item.activeTimersCount}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#6F7E94]">ПА/бон.</p>
                        <p className={`font-mono font-semibold tabular-nums ${item.expiringBoostsColor}`}>
                          {item.expiringBoostsCount}
                        </p>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-[#1E2633] flex items-center justify-between gap-2 text-xs min-w-0">
                      {nearestTimer && nearestRem !== null && nearestUrg ? (
                        <>
                          <span className="text-[#9BA6B8] truncate">{nearestTimer.title}</span>
                          <span
                            className={`font-mono font-semibold tabular-nums shrink-0 ${URGENCY_META[nearestUrg].text}`}
                          >
                            {formatCountdown(nearestRem)}
                          </span>
                        </>
                      ) : (
                        <span className="text-[#64748B]">Нет активных таймеров</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Global Nearest Events Across All Servers */}
          <section className="space-y-3">
            <h3 className="text-base font-display font-semibold text-[#F1F5F9]">
              Ближайшие события по всем серверам
            </h3>
            {globalNearestTimers.length === 0 ? (
              <div className="border border-dashed border-[#2A3546] rounded-lg bg-[#131820]/60 p-6 text-center text-xs text-[#8C98AB]">
                Активных таймеров на серверах пока нет.
              </div>
            ) : (
              <div className="bg-[#131820] border border-[#232C3A] rounded-lg divide-y divide-[#1E2633]">
                {globalNearestTimers.map((timer) => {
                  const srv = servers.find((s) => s.id === timer.serverId);
                  const remMs = getRemainingMs(timer, nowMs);
                  const urg = getTimerUrgency(timer, nowMs);
                  return (
                    <div
                      key={timer.id}
                      className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#171E29] transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: srv?.colorHex || '#D4A14A' }}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#F1F5F9] truncate">
                            {timer.title}
                          </p>
                          <p className="text-[11px] text-[#7E8B9E] truncate">
                            {srv?.name ?? 'Сервер'} · {CATEGORY_LABELS[timer.category]}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span
                          className={`text-sm font-mono font-semibold tabular-nums ${URGENCY_META[urg].text}`}
                        >
                          {formatCountdown(remMs)}
                        </span>
                        <button
                          type="button"
                          onClick={() => onTestTimerSound(timer)}
                          className="p-1.5 text-[#8C98AB] hover:text-[#D4A14A] hover:bg-[#232D3C] rounded transition-colors"
                          title="Проверить звук"
                          aria-label="Проверить звук"
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      ) : (
        <div className="space-y-8">
      {/* Compact Hero Strip with Subtle Scrim */}
      <div className="relative overflow-hidden rounded-lg border border-[#232C3A] bg-[#131820]">
        <img
          src={HERO_BANNER_SRC}
          alt="Антикварный хронометр"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-25 pointer-events-none select-none"
        />
        <div
          className="relative px-6 py-6 md:px-8 md:py-7 bg-gradient-to-r from-[#0C0F14]/95 via-[#0C0F14]/80 to-[#0C0F14]/45 flex flex-col md:flex-row md:items-end justify-between gap-6"
        >
          <div className="max-w-xl">
            <h2 className="text-xl md:text-2xl font-display font-bold text-[#F1F5F9] text-balance">
              Контроль событий, боссов и сроков предметов
            </h2>
            <p className="text-sm text-[#A6B1C2] mt-1.5 leading-relaxed">
              Все таймеры, персонажи и звуковые сигналы хранятся только в вашем браузере и работают без интернета и внешних сервисов.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onGoToView('templates')}
              className="px-4 py-2 text-xs font-medium text-[#E6E9EF] bg-[#1A212C]/90 hover:bg-[#232D3C] border border-[#2F3B4D] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              Шаблоны L2
            </button>
            <button
              type="button"
              onClick={onNewTimer}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Новый таймер</span>
            </button>
          </div>
        </div>
      </div>

      {/* 5-column Flat KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 border border-[#232C3A] rounded-lg bg-[#131820] divide-y xl:divide-y-0 xl:divide-x divide-[#232C3A]">
        <div className="px-5 py-4">
          <p className="text-xs text-[#8C98AB]">Активных таймеров</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1">
            {activeTimers.length}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs text-[#8C98AB]">Истекают в течение часа</p>
          <p className={`text-2xl font-mono font-semibold tabular-nums mt-1 ${urgentCount > 0 ? 'text-[#FBBF24]' : 'text-[#F1F5F9]'}`}>
            {urgentCount}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs text-[#8C98AB]">Ожидают сброса</p>
          <p className={`text-2xl font-mono font-semibold tabular-nums mt-1 ${expiredCount > 0 ? 'text-[#F87171]' : 'text-[#F1F5F9]'}`}>
            {expiredCount}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs text-[#8C98AB]">
            {activeBonusDefs.length > 0
              ? `ПА и бонусы (до ${warningLabel})`
              : `ПА истекает (до ${warningLabel})`}
          </p>
          <p className={`text-2xl font-mono font-semibold tabular-nums mt-1 ${expiringBoostsColor}`}>
            {expiringBoostsCount}
          </p>
          {expiringBoostsCount > 0 && activeBonusDefs.length > 0 && (
            <p className="text-[11px] font-mono tabular-nums text-[#7E8B9E] mt-0.5 truncate">
              ПА: {expiringPaUrgencies.length}
              {expiringByBonus.length === 1
                ? ` · ${expiringByBonus[0].def.label}: ${expiringByBonus[0].urgs.length}`
                : expiringExtraUrgencies.length > 0
                  ? ` · Бонусы: ${expiringExtraUrgencies.length}`
                  : ''}
            </p>
          )}
        </div>
        <div className="px-5 py-4">
          <p className="text-xs text-[#8C98AB]">Персонажей со звуком</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1">
            {activeCharCount}
            <span className="text-sm font-normal text-[#64748B]"> / {characters.length}</span>
          </p>
        </div>
      </div>

      {/* Urgent Timers Section */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <h3 className="text-base font-display font-semibold text-[#F1F5F9]">
            Ближайшие отсчёты
          </h3>
          {timers.length > 0 && (
            <button
              type="button"
              onClick={() => onGoToView('timers')}
              className="text-xs font-medium text-[#D4A14A] hover:text-[#E6B862] transition-colors whitespace-nowrap shrink-0"
            >
              Все таймеры ({timers.length})
            </button>
          )}
        </div>

        {sortedUpcoming.length === 0 ? (
          <div className="border border-dashed border-[#2A3546] rounded-lg bg-[#131820]/60 p-8 text-center">
            <p className="text-sm text-[#CBD5E1]">Активных таймеров пока нет.</p>
            <p className="text-xs text-[#8C98AB] mt-1">
              Добавьте свой первый таймер или выберите готовый шаблон события Lineage 2.
            </p>
            <button
              type="button"
              onClick={onNewTimer}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Создать таймер</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {sortedUpcoming.map((timer) => {
              const urgency = getTimerUrgency(timer, nowMs);
              const uMeta = URGENCY_META[urgency];
              const remMs = getRemainingMs(timer, nowMs);
              const progressPct = getTimerProgressPct(timer, nowMs);
              const assigned = getAssignedCharacters(timer, characters);
              const soundLabel = resolveSoundLabel(timer.soundPreset, customSounds);

              return (
                <article
                  key={timer.id}
                  className="bg-[#131820] border border-[#232C3A] hover:border-[#334155] rounded-lg p-4 flex flex-col gap-3 transition-colors"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onEditTimer(timer)}
                        className="text-left text-sm font-semibold text-[#F1F5F9] hover:text-[#E6B862] transition-colors truncate block w-full"
                      >
                        {timer.title}
                      </button>
                      <p className="text-xs text-[#8C98AB] mt-0.5 truncate">
                        {CATEGORY_LABELS[timer.category]}
                        <span aria-hidden="true"> · </span>
                        <span className={uMeta.text}>{uMeta.label}</span>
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
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onTestTimerSound(timer)}
                      className="p-1.5 text-[#8C98AB] hover:text-[#D4A14A] hover:bg-[#1C2430] rounded transition-colors shrink-0"
                      title={`Проверить звук: ${soundLabel}`}
                      aria-label="Проверить звук таймера"
                    >
                      <Volume2 className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Countdown Display */}
                  <div>
                    <div className={`text-2xl font-mono font-semibold tabular-nums tracking-tight ${uMeta.text}`}>
                      {formatCountdown(remMs)}
                    </div>
                    <div className="h-1 w-full bg-[#1F2734] rounded-full overflow-hidden mt-2">
                      <div
                        className={`h-full ${uMeta.bar} transition-transform duration-300 origin-left`}
                        style={{ transform: `scaleX(${progressPct / 100})` }}
                      />
                    </div>
                  </div>

                  {/* Unboxed Metadata */}
                  <div className="text-xs text-[#8C98AB] flex items-center justify-between gap-2">
                    <span className="truncate">
                      {timer.scope === 'global'
                        ? 'Все персонажи'
                        : assigned.length > 0
                          ? assigned.map((c) => c.name).join(', ')
                          : 'Без персонажа'}
                    </span>
                    <span className="shrink-0 font-mono tabular-nums text-[#6F7E94]">
                      {timer.leadAlertMinutes.length > 0
                        ? `-${formatLeadMinutes(Math.min(...timer.leadAlertMinutes))}`
                        : '0 мин'}
                    </span>
                  </div>

                  {/* Quick Actions Row */}
                  <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-[#1E2633]">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onTogglePause(timer.id)}
                        className="p-1.5 text-[#9BA6B8] hover:text-[#F1F5F9] hover:bg-[#1E2633] rounded transition-colors"
                        title={timer.status === 'paused' ? 'Продолжить' : 'Пауза'}
                        aria-label={timer.status === 'paused' ? 'Продолжить' : 'Пауза'}
                      >
                        {timer.status === 'paused' ? (
                          <Play className="w-3.5 h-3.5" />
                        ) : (
                          <Pause className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onResetTimer(timer.id)}
                        className="p-1.5 text-[#9BA6B8] hover:text-[#D4A14A] hover:bg-[#1E2633] rounded transition-colors"
                        title="Перезапустить таймер"
                        aria-label="Перезапустить таймер"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => onExtendTimer(timer.id, 900)}
                      className="px-2 py-1 text-[11px] font-mono tabular-nums text-[#CBD5E1] hover:text-[#F1F5F9] hover:bg-[#1E2633] rounded transition-colors whitespace-nowrap shrink-0"
                    >
                      +15 мин
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Bottom Split: Characters Summary & Recent Alert Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <section className="bg-[#131820] border border-[#232C3A] rounded-lg">
          <div className="px-5 py-3.5 border-b border-[#232C3A] flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-display font-semibold text-[#F1F5F9]">
              Персонажи на контроле
            </h3>
            <div className="flex items-center gap-3 shrink-0">
              {characters.length > 1 && activeBonusDefs.length > 0 && (
                <select
                  value={effectiveSortMode}
                  onChange={(e) => handleChangeCharSort(e.target.value)}
                  className="px-2 py-1 text-[11px] bg-[#0C0F14] border border-[#283344] rounded text-[#CBD5E1] focus:outline-none focus:border-[#D4A14A]"
                  aria-label="Сортировка персонажей"
                >
                  <option value="default">По умолчанию</option>
                  <option value="pa">По сроку ПА</option>
                  {activeBonusDefs.map((def) => (
                    <option key={def.id} value={`bonus:${def.id}`}>
                      По: {def.label}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                onClick={() => onGoToView('characters')}
                className="text-xs font-medium text-[#D4A14A] hover:text-[#E6B862] transition-colors whitespace-nowrap shrink-0"
              >
                Управление
              </button>
            </div>
          </div>
          {characters.length === 0 ? (
            <div className="px-5 py-6 text-xs text-[#8C98AB]">
              Добавьте персонажей, чтобы назначать им таймеры и разные звуки.
            </div>
          ) : (
            <div className="divide-y divide-[#1E2633]">
              {sortedCharacters.map((ch) => {
                const count = timers.filter(
                  (t) =>
                    t.status === 'active' &&
                    (t.scope === 'global' || t.characterIds.includes(ch.id)),
                ).length;
                const paUrg = getBoostUrgency(ch.premiumAccount, nowMs, boostThresholds);
                const paText = !ch.premiumAccount?.active
                  ? 'нет'
                  : ch.premiumAccount.expiresAtMs === null
                    ? 'есть'
                    : formatCountdown(ch.premiumAccount.expiresAtMs - nowMs);

                return (
                  <div
                    key={ch.id}
                    className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#181F2A] transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <CharacterEmblem character={ch} size="sm" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#F1F5F9] truncate">
                          {ch.name}
                        </p>
                        <p className="text-xs text-[#8C98AB] truncate">
                          {ch.charClass || 'Класс'} · {ch.server || 'Сервер'} · Таймеров: {count}
                        </p>
                        <p className="text-[11px] font-mono tabular-nums mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span>
                            <span className="text-[#7E8B9E]">ПА: </span>
                            <span className={BOOST_COLOR_CLASS[paUrg]}>{paText}</span>
                          </span>
                          {activeBonusDefs.map((def) => {
                            const boost = getCharacterBoost(ch, def.id);
                            const urg = getBoostUrgency(boost, nowMs, boostThresholds);
                            const text = !boost?.active
                              ? 'нет'
                              : boost.expiresAtMs === null
                                ? 'есть'
                                : formatCountdown(boost.expiresAtMs - nowMs);
                            return (
                              <span key={def.id} className="inline-flex items-center">
                                <span className="text-[#4B5563] mr-2">·</span>
                                <span className="text-[#7E8B9E]">{def.label}: </span>
                                <span className={BOOST_COLOR_CLASS[urg]}>{text}</span>
                              </span>
                            );
                          })}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onTestCharacterSound(ch)}
                        className="p-1.5 text-[#8C98AB] hover:text-[#D4A14A] rounded hover:bg-[#232D3C] transition-colors"
                        title="Тест звука персонажа"
                        aria-label="Тест звука персонажа"
                      >
                        <Volume2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleCharacterMute(ch.id)}
                        className={`p-1.5 rounded hover:bg-[#232D3C] transition-colors ${
                          ch.muted ? 'text-[#F87171]' : 'text-[#34D399]'
                        }`}
                        title={ch.muted ? 'Включить звук персонажа' : 'Заглушить персонажа'}
                        aria-label={ch.muted ? 'Включить звук персонажа' : 'Заглушить персонажа'}
                      >
                        {ch.muted ? (
                          <VolumeX className="w-4 h-4" />
                        ) : (
                          <Volume2 className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="bg-[#131820] border border-[#232C3A] rounded-lg">
          <div className="px-5 py-3.5 border-b border-[#232C3A] flex items-center justify-between gap-4">
            <h3 className="text-sm font-display font-semibold text-[#F1F5F9]">
              Журнал сигналов
            </h3>
            {alertLogs.length > 0 && (
              <button
                type="button"
                onClick={onClearLogs}
                className="inline-flex items-center gap-1 text-xs text-[#8C98AB] hover:text-[#F87171] transition-colors whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Очистить</span>
              </button>
            )}
          </div>
          {alertLogs.length === 0 ? (
            <div className="px-5 py-6 text-xs text-[#8C98AB]">
              Здесь появятся сработавшие звуковые оповещения.
            </div>
          ) : (
            <div className="divide-y divide-[#1E2633] max-h-64 overflow-y-auto">
              {alertLogs.slice(0, 8).map((log) => (
                <div key={log.id} className="px-5 py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm text-[#E6E9EF] truncate">{log.timerTitle}</p>
                    <p className="text-xs text-[#8C98AB] mt-0.5 truncate">
                      {log.alertType === 'expired'
                        ? 'Время вышло'
                        : `За ${formatLeadMinutes(log.leadMinutes)}`}
                      <span aria-hidden="true"> · </span>
                      {log.characterNames}
                    </p>
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-[#6F7E94] shrink-0">
                    {formatDateTimeRu(log.triggeredAtMs)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
        </div>
      )}
    </div>
  );
}
