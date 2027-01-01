import { useMemo, useState } from 'react';
import {
  Check,
  Crown,
  FolderPlus,
  Gem,
  Grid2x2,
  KeyRound,
  Layers,
  LayoutGrid,
  List,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  TrendingUp,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { CharacterEmblem } from '../components/CharacterEmblem';
import {
  type Adena24hStats,
  type AdenaFarmRateStats,
  type AdenaRateSample,
  computeAdena24hStatsForCharacters,
  computeAdenaFarmRateForCharacters,
} from '../lib/adenaFarmRate';
import {
  formatCountdown,
  getBoostUrgency,
  getCharacterBoost,
  resolveSoundLabel,
  type BoostThresholds,
} from '../lib/format';
import { formatDateTimeInTz } from '../lib/schedule';
import {
  countLowStockItems,
  formatCompactNumber,
  formatExpPercent,
  formatFullNumber,
  getCoinShortLabel,
  getEffectiveCombatType,
  showsSoulshots,
  showsSpiritshots,
} from '../lib/tracker';
import type {
  Character,
  CharacterBoostStatus,
  CharacterGroup,
  CustomAudioMeta,
  ServerBonusDefinition,
  ServerChronicle,
  TimerItem,
} from '../types';

export type CharacterBoostKind = string;
type CharacterLayoutMode = 'full' | 'compact' | 'list';

const LAYOUT_STORAGE_KEY = 'aden_characters_layout_v1';

const LAYOUT_OPTIONS: { id: CharacterLayoutMode; label: string; icon: typeof LayoutGrid }[] = [
  { id: 'full', label: 'Карточки', icon: LayoutGrid },
  { id: 'compact', label: 'Компакт', icon: Grid2x2 },
  { id: 'list', label: 'Список', icon: List },
];

function loadLayoutMode(): CharacterLayoutMode {
  if (typeof window === 'undefined') return 'full';
  try {
    const val = window.localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (val === 'compact' || val === 'list' || val === 'full') return val;
  } catch {
    // ignore storage errors
  }
  return 'full';
}

interface CharactersViewProps {
  nowMs: number;
  displayTimezone: string;
  chronicle?: ServerChronicle;
  characters: Character[];
  groups: CharacterGroup[];
  timers: TimerItem[];
  customSounds: CustomAudioMeta[];
  bonusDefinitions: ServerBonusDefinition[];
  boostThresholds: BoostThresholds;
  adenaRateSamples?: AdenaRateSample[];
  onResetAdenaRate?: () => void;
  adena24hSamples?: AdenaRateSample[];
  onResetAdena24h?: () => void;
  liveTrackedByCharId?: Map<string, string>;
  onAddCharacter: () => void;
  onEditCharacter: (character: Character) => void;
  onDeleteCharacter: (charId: string) => void;
  onAddGroup: () => void;
  onEditGroup: (group: CharacterGroup) => void;
  onDeleteGroup: (groupId: string) => void;
  onToggleMute: (charId: string) => void;
  onTestSound: (character: Character) => void;
  onVolumeChange: (charId: string, volume: number) => void;
  onExtendBoost: (
    charId: string,
    kind: CharacterBoostKind,
    durationMs: number,
    mode?: 'add' | 'set',
  ) => void;
  onClearBoost: (charId: string, kind: CharacterBoostKind) => void;
  onOpenTracker: (character: Character) => void;
  credentialCharIds?: Set<string>;
  onOpenCabinet?: (character: Character) => void;
}

const BOOST_COLOR_MAP = {
  active: 'text-[#34D399]',
  warning: 'text-[#FBBF24]', // жёлтый
  urgent: 'text-[#FB923C]', // оранжевый
  critical: 'text-[#F87171]', // красный
  expired: 'text-[#F87171]', // истёк — красный
  none: 'text-[#64748B]',
};

const BOOST_BORDER_MAP = {
  active: 'border-[#1E2633]',
  warning: 'border-[#5C4918]',
  urgent: 'border-[#6B3A1B]',
  critical: 'border-[#5B252B]',
  expired: 'border-[#5B252B]',
  none: 'border-[#1E2633]',
};

function BoostStatusRow({
  label,
  icon,
  boost,
  nowMs,
  displayTimezone,
  thresholds,
  presets,
  onExtend,
  onClear,
}: {
  label: string;
  icon: React.ReactNode;
  boost: CharacterBoostStatus | undefined;
  nowMs: number;
  displayTimezone: string;
  thresholds: BoostThresholds;
  presets: { label: string; ms: number; title?: string }[];
  onExtend: (extraMs: number) => void;
  onClear: () => void;
}) {
  const urgency = getBoostUrgency(boost, nowMs, thresholds);
  const colorClass = BOOST_COLOR_MAP[urgency];
  const isActive = Boolean(boost?.active);
  const expiresAtMs = isActive ? boost?.expiresAtMs ?? null : null;

  return (
    <div
      className={`bg-[#0C0F14]/70 border ${BOOST_BORDER_MAP[urgency]} rounded-md px-3 py-2.5 space-y-1.5`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs text-[#CBD5E1] min-w-0">
          {icon}
          <span className="truncate">{label}</span>
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          {!isActive ? (
            <span className="text-xs text-[#64748B]">Нет</span>
          ) : expiresAtMs === null ? (
            <span className="text-xs font-medium text-[#34D399]">Активен</span>
          ) : (
            <span className={`text-xs font-mono font-semibold tabular-nums ${colorClass}`}>
              {formatCountdown(expiresAtMs - nowMs)}
            </span>
          )}
          {isActive && (
            <button
              type="button"
              onClick={onClear}
              className="p-0.5 text-[#64748B] hover:text-[#F87171] rounded transition-colors"
              title="Снять статус"
              aria-label={`Снять ${label}`}
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-mono tabular-nums text-[#6F7E94] truncate">
          {!isActive
            ? 'Не подключён'
            : expiresAtMs === null
              ? 'Без срока окончания'
              : urgency === 'expired'
                ? `Истёк ${formatDateTimeInTz(expiresAtMs, displayTimezone)}`
                : `до ${formatDateTimeInTz(expiresAtMs, displayTimezone)}`}
        </span>
        <div className="flex items-center gap-1 shrink-0">
          {presets.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => onExtend(preset.ms)}
              className="px-1.5 py-0.5 text-[10px] font-mono tabular-nums bg-[#1A212C] hover:bg-[#232D3C] border border-[#2A3546] text-[#CBD5E1] hover:text-[#F1F5F9] rounded transition-colors"
              title={preset.title ?? `Продлить на ${preset.label}`}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function formatBoostShort(
  boost: CharacterBoostStatus | undefined,
  nowMs: number,
): string {
  if (!boost?.active) return 'Нет';
  if (boost.expiresAtMs === null) return 'Активен';
  return formatCountdown(boost.expiresAtMs - nowMs);
}

export function CharactersView({
  nowMs,
  displayTimezone,
  chronicle = 'main',
  characters,
  groups,
  timers,
  customSounds,
  bonusDefinitions,
  boostThresholds,
  adenaRateSamples = [],
  onResetAdenaRate,
  adena24hSamples = [],
  onResetAdena24h,
  liveTrackedByCharId,
  onAddCharacter,
  onEditCharacter,
  onDeleteCharacter,
  onAddGroup,
  onEditGroup,
  onDeleteGroup,
  onToggleMute,
  onTestSound,
  onVolumeChange,
  onExtendBoost,
  onClearBoost,
  onOpenTracker,
  credentialCharIds,
  onOpenCabinet,
}: CharactersViewProps) {
  const coinShortLabel = getCoinShortLabel(chronicle);
  const [layoutMode, setLayoutMode] = useState<CharacterLayoutMode>(() => loadLayoutMode());
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);

  const selectedGroups = useMemo(() => {
    const validIds = new Set(groups.map((g) => g.id));
    return selectedGroupIds
      .filter((id) => validIds.has(id))
      .map((id) => groups.find((g) => g.id === id)!)
      .filter(Boolean);
  }, [groups, selectedGroupIds]);

  const selectedGroupIdSet = useMemo(
    () => new Set(selectedGroups.map((g) => g.id)),
    [selectedGroups],
  );

  const toggleGroupSelection = (groupId: string) => {
    setSelectedGroupIds((prev) =>
      prev.includes(groupId) ? prev.filter((id) => id !== groupId) : [...prev, groupId],
    );
  };

  const displayedCharacters = useMemo(() => {
    if (selectedGroups.length === 0) return characters;
    const memberSet = new Set<string>();
    for (const g of selectedGroups) {
      for (const charId of g.characterIds) memberSet.add(charId);
    }
    return characters.filter((c) => memberSet.has(c.id));
  }, [selectedGroups, characters]);

  const groupsByCharId = useMemo(() => {
    const map = new Map<string, CharacterGroup[]>();
    for (const g of groups) {
      for (const charId of g.characterIds) {
        const list = map.get(charId);
        if (list) list.push(g);
        else map.set(charId, [g]);
      }
    }
    return map;
  }, [groups]);

  // Anchor rate computation strictly to the latest 15s sample timestamp so numbers refresh once per 15s
  const sampleAnchorMs =
    adenaRateSamples.length > 0 ? adenaRateSamples[adenaRateSamples.length - 1].tsMs : 0;
  const ledger24hAnchorMs =
    adena24hSamples.length > 0
      ? Math.max(sampleAnchorMs, adena24hSamples[adena24hSamples.length - 1].tsMs)
      : sampleAnchorMs;

  const allTotals = useMemo(() => {
    let adena = 0;
    let coins = 0;
    let trackedCount = 0;
    for (const ch of characters) {
      adena += ch.tracker?.adena ?? 0;
      coins += ch.tracker?.coins ?? 0;
      if (liveTrackedByCharId?.has(ch.id)) trackedCount += 1;
    }
    const allIds = characters.map((c) => c.id);
    const rateStats = computeAdenaFarmRateForCharacters(
      adenaRateSamples,
      allIds,
      sampleAnchorMs || Date.now(),
    );
    const stats24h = computeAdena24hStatsForCharacters(
      adena24hSamples,
      allIds,
      ledger24hAnchorMs || Date.now(),
    );
    return { adena, coins, trackedCount, rateStats, stats24h };
  }, [characters, adenaRateSamples, adena24hSamples, sampleAnchorMs, ledger24hAnchorMs, liveTrackedByCharId]);

  const selectedFarmStats: AdenaFarmRateStats = useMemo(() => {
    return computeAdenaFarmRateForCharacters(
      adenaRateSamples,
      displayedCharacters.map((c) => c.id),
      sampleAnchorMs || Date.now(),
    );
  }, [adenaRateSamples, displayedCharacters, sampleAnchorMs]);

  const selected24hStats: Adena24hStats = useMemo(() => {
    return computeAdena24hStatsForCharacters(
      adena24hSamples,
      displayedCharacters.map((c) => c.id),
      ledger24hAnchorMs || Date.now(),
    );
  }, [adena24hSamples, displayedCharacters, ledger24hAnchorMs]);

  const selectedTotals = useMemo(() => {
    let adena = 0;
    let coins = 0;
    let trackedCount = 0;
    for (const ch of displayedCharacters) {
      adena += ch.tracker?.adena ?? 0;
      coins += ch.tracker?.coins ?? 0;
      if (liveTrackedByCharId?.has(ch.id)) trackedCount += 1;
    }
    return { adena, coins, trackedCount };
  }, [displayedCharacters, liveTrackedByCharId]);

  const groupSummaries = useMemo(() => {
    const charById = new Map(characters.map((c) => [c.id, c]));
    return groups.map((g) => {
      let memberCount = 0;
      let trackedCount = 0;
      let adena = 0;
      let coins = 0;
      const memberIds: string[] = [];
      for (const id of g.characterIds) {
        const ch = charById.get(id);
        if (!ch) continue;
        memberCount += 1;
        memberIds.push(id);
        if (liveTrackedByCharId?.has(id)) trackedCount += 1;
        adena += ch.tracker?.adena ?? 0;
        coins += ch.tracker?.coins ?? 0;
      }
      const rateStats = computeAdenaFarmRateForCharacters(
        adenaRateSamples,
        memberIds,
        sampleAnchorMs || Date.now(),
      );
      const stats24h = computeAdena24hStatsForCharacters(
        adena24hSamples,
        memberIds,
        ledger24hAnchorMs || Date.now(),
      );
      return { group: g, memberCount, trackedCount, adena, coins, rateStats, stats24h };
    });
  }, [characters, groups, adenaRateSamples, adena24hSamples, sampleAnchorMs, ledger24hAnchorMs, liveTrackedByCharId]);

  const renderTrackingDot = (charId: string) => {
    const sourcePc = liveTrackedByCharId?.get(charId);
    const active = Boolean(sourcePc);
    return (
      <span
        className={`w-2 h-2 rounded-full shrink-0 ${
          active
            ? 'bg-[#34D399] shadow-[0_0_6px_rgba(52,211,153,0.75)]'
            : 'bg-[#475569]/70'
        }`}
        title={
          active
            ? `Отслеживается сейчас (${sourcePc})`
            : 'Сейчас не отслеживается'
        }
        aria-label={active ? `Отслеживается (${sourcePc})` : 'Не отслеживается'}
      />
    );
  };

  const formatRateCompact = (stats: AdenaFarmRateStats): string => {
    if (stats.adenaPerHour === null) return 'сбор…';
    if (stats.adenaPerHour <= 0) return '0 / ч';
    return `+${formatCompactNumber(stats.adenaPerHour)}/ч`;
  };

  const formatWindowDuration = (stats: AdenaFarmRateStats): string => {
    if (stats.windowSeconds > 0 && stats.windowSeconds < 60) {
      return `${stats.windowSeconds}с`;
    }
    return `${stats.windowMinutes} мин`;
  };

  const formatRateTooltip = (stats: AdenaFarmRateStats): string => {
    if (stats.adenaPerHour === null) {
      return 'Идёт сбор базового 15-секундного интервала для расчёта фарма в час.';
    }
    const parts: string[] = [
      `${formatFullNumber(stats.adenaPerHour)} адены/ч (окно ${formatWindowDuration(stats)}, нафармлено +${formatFullNumber(stats.totalFarmedInWindow)})`,
    ];
    if (stats.filteredTransfersCount > 0) {
      parts.push(`исключено пересылок: ${stats.filteredTransfersCount}`);
    }
    if (stats.filteredExpensesCount > 0) {
      parts.push(`исключено трат: ${stats.filteredExpensesCount}`);
    }
    if (stats.filteredSpikesCount > 0) {
      parts.push(`исключено резких приходов: ${stats.filteredSpikesCount}`);
    }
    return parts.join(' · ');
  };

  const formatSignedCompact = (value: number): string => {
    if (value === 0) return '0';
    return value > 0
      ? `+${formatCompactNumber(value)}`
      : `−${formatCompactNumber(Math.abs(value))}`;
  };

  const format24hDuration = (minutes: number): string => {
    if (minutes <= 0) return 'только начат';
    if (minutes < 60) return `${minutes} мин`;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m > 0 ? `${h}ч ${m}м` : `${h}ч`;
  };

  const format24hCompact = (stats: Adena24hStats): string => {
    if (stats.netDelta === null) return '—';
    return formatSignedCompact(stats.netDelta);
  };

  const format24hTooltip = (stats: Adena24hStats): string => {
    if (stats.netDelta === null) {
      return 'Нет данных об адене для расчёта статистики за 24 часа.';
    }
    const sign = stats.netDelta > 0 ? '+' : stats.netDelta < 0 ? '−' : '';
    const parts: string[] = [
      `Итог за 24ч (${format24hDuration(stats.windowMinutes)}): ${sign}${formatFullNumber(Math.abs(stats.netDelta))} адены`,
    ];
    if (stats.grossIncome > 0 || stats.grossExpenses > 0) {
      parts.push(`доход +${formatFullNumber(stats.grossIncome)}`);
      parts.push(`траты −${formatFullNumber(stats.grossExpenses)}`);
    }
    if (stats.filteredTransfersCount > 0) {
      parts.push(`пересылок исключено: ${stats.filteredTransfersCount}`);
    }
    return parts.join(' · ');
  };

  const handleChangeLayout = (mode: CharacterLayoutMode) => {
    setLayoutMode(mode);
    try {
      window.localStorage.setItem(LAYOUT_STORAGE_KEY, mode);
    } catch {
      // ignore storage errors
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <p className="text-sm text-[#9BA6B8] max-w-2xl">
          {bonusDefinitions.length > 0
            ? 'Управляйте профилями окон, группами, отдельными звуками, а также следите за сроком действия премиум аккаунта и дополнительных бонусов сервера.'
            : 'Управляйте профилями окон, группами, отдельными звуками и сроком действия премиум аккаунта для каждого персонажа.'}
        </p>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {characters.length > 0 && (
            <div
              className="inline-flex items-center p-0.5 bg-[#131820] border border-[#232C3A] rounded-md"
              role="group"
              aria-label="Вид списка персонажей"
            >
              {LAYOUT_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const active = layoutMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleChangeLayout(opt.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#1F2735] text-[#E6B862]'
                        : 'text-[#8C98AB] hover:text-[#E6E9EF]'
                    }`}
                    title={opt.label}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {characters.length > 0 && (
            <button
              type="button"
              onClick={onAddGroup}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#E6E9EF] bg-[#161D28] hover:bg-[#1E2736] border border-[#2A3546] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <FolderPlus className="w-4 h-4 text-[#D4A14A]" />
              <span>Создать группу</span>
            </button>
          )}

          <button
            type="button"
            onClick={onAddCharacter}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Добавить персонажа</span>
          </button>
        </div>
      </div>

      {/* Adena/hour Farming Summary Banner (15s refresh, 60-min rolling window with transfer & expense filtering) */}
      {characters.length > 0 && (
        <section className="bg-[#131820] border border-[#232C3A] rounded-lg px-4 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 min-w-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-md bg-[#172420] border border-[#25453A] flex items-center justify-center shrink-0">
                <TrendingUp className="w-4 h-4 text-[#34D399]" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] text-[#8C98AB] flex items-center gap-1.5 flex-wrap">
                  <span>
                    {selectedGroups.length === 0
                      ? 'Фарм адены в час · Все персонажи'
                      : selectedGroups.length === 1
                        ? `Фарм адены в час · ${selectedGroups[0].name}`
                        : `Фарм адены в час · Выбрано групп: ${selectedGroups.length}`}
                  </span>
                  <span className="text-[#5C6A7E]">·</span>
                  <span
                    className="inline-flex items-center gap-1 font-mono text-[#7E8B9E]"
                    title={`Отслеживается сейчас: ${selectedTotals.trackedCount} из ${displayedCharacters.length}`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        selectedTotals.trackedCount > 0 ? 'bg-[#34D399]' : 'bg-[#475569]/70'
                      }`}
                    />
                    <span className={selectedTotals.trackedCount > 0 ? 'text-[#34D399]' : ''}>
                      {selectedTotals.trackedCount}
                    </span>
                    <span>/{displayedCharacters.length} перс.</span>
                  </span>
                </div>
                <div className="flex items-baseline gap-2.5 flex-wrap">
                  <span
                    className={`text-lg font-mono font-semibold tabular-nums ${
                      selectedFarmStats.adenaPerHour && selectedFarmStats.adenaPerHour > 0
                        ? 'text-[#34D399]'
                        : 'text-[#CBD5E1]'
                    }`}
                    title={formatRateTooltip(selectedFarmStats)}
                  >
                    {selectedFarmStats.adenaPerHour === null
                      ? 'Сбор данных…'
                      : selectedFarmStats.adenaPerHour > 0
                        ? `+${formatCompactNumber(selectedFarmStats.adenaPerHour)} / ч`
                        : '0 / ч'}
                  </span>
                  {selectedFarmStats.adenaPerHour !== null && selectedFarmStats.windowSeconds > 0 && (
                    <span className="text-xs font-mono tabular-nums text-[#8C98AB]">
                      +{formatCompactNumber(selectedFarmStats.totalFarmedInWindow)} за{' '}
                      {formatWindowDuration(selectedFarmStats)}
                    </span>
                  )}
                  {selectedFarmStats.activeFarmingChars > 0 && (
                    <span className="text-[11px] text-[#6EE7B7] bg-[#172420] border border-[#25453A] px-1.5 py-0.5 rounded">
                      фармят: {selectedFarmStats.activeFarmingChars}/{displayedCharacters.length}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div
              className="flex flex-col pl-4 border-l border-[#232C3A] min-w-0"
              title={format24hTooltip(selected24hStats)}
            >
              <div className="text-[11px] text-[#8C98AB] flex items-center gap-1.5 flex-wrap">
                <span>Адена за 24ч</span>
                {selected24hStats.windowMinutes > 0 && (
                  <span className="text-[10px] font-mono text-[#6F7E94]">
                    ({format24hDuration(selected24hStats.windowMinutes)})
                  </span>
                )}
              </div>
              <div className="flex items-baseline gap-2 flex-wrap">
                <span
                  className={`text-lg font-mono font-semibold tabular-nums ${
                    selected24hStats.netDelta === null || selected24hStats.netDelta === 0
                      ? 'text-[#CBD5E1]'
                      : selected24hStats.netDelta > 0
                        ? 'text-[#E6B862]'
                        : 'text-[#F87171]'
                  }`}
                >
                  {format24hCompact(selected24hStats)}
                </span>
                {selected24hStats.grossExpenses > 0 && (
                  <span className="text-[11px] font-mono tabular-nums text-[#8C98AB]">
                    <span className="text-[#34D399]">+{formatCompactNumber(selected24hStats.grossIncome)}</span>
                    {' / '}
                    <span className="text-[#F87171]">−{formatCompactNumber(selected24hStats.grossExpenses)}</span>
                  </span>
                )}
                {selected24hStats.filteredTransfersCount > 0 && (
                  <span className="text-[10px] text-[#7E8B9E]">
                    пересылок: {selected24hStats.filteredTransfersCount}
                  </span>
                )}
              </div>
            </div>

            {selectedGroups.length > 1 && (
              <div className="flex items-center gap-3 text-xs font-mono tabular-nums pl-3 border-l border-[#232C3A]">
                <div title={formatFullNumber(selectedTotals.adena)}>
                  <div className="text-[10px] font-sans text-[#6F7E94]">Всего адены</div>
                  <div className="text-[#E6B862] font-semibold">
                    {formatCompactNumber(selectedTotals.adena)}
                  </div>
                </div>
                <div title={formatFullNumber(selectedTotals.coins)}>
                  <div className="text-[10px] font-sans text-[#6F7E94]">{coinShortLabel}</div>
                  <div className="text-[#F3CA7A] font-semibold">
                    {formatCompactNumber(selectedTotals.coins)}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {(selectedFarmStats.filteredTransfersCount > 0 ||
              selectedFarmStats.filteredExpensesCount > 0 ||
              selectedFarmStats.filteredSpikesCount > 0) && (
              <span
                className="text-[11px] text-[#9BA6B8] bg-[#0C0F14] border border-[#232C3A] px-2 py-1 rounded"
                title={formatRateTooltip(selectedFarmStats)}
              >
                Отфильтровано:{' '}
                {[
                  selectedFarmStats.filteredTransfersCount > 0
                    ? `пересылок ${selectedFarmStats.filteredTransfersCount}`
                    : '',
                  selectedFarmStats.filteredExpensesCount > 0
                    ? `трат ${selectedFarmStats.filteredExpensesCount}`
                    : '',
                  selectedFarmStats.filteredSpikesCount > 0
                    ? `скачков ${selectedFarmStats.filteredSpikesCount}`
                    : '',
                ]
                  .filter(Boolean)
                  .join(', ')}
              </span>
            )}
            <span
              className="text-[11px] font-mono tabular-nums text-[#7E8B9E]"
              title="Автоматическое обновление показателя каждые 15 секунд; пересылки между персонажами и крупные траты исключаются"
            >
              обновл. 15с
              {selectedFarmStats.lastSampleAtMs
                ? ` · ${new Date(selectedFarmStats.lastSampleAtMs).toLocaleTimeString('ru-RU', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}`
                : ''}
            </span>
            {onResetAdenaRate && (
              <button
                type="button"
                onClick={onResetAdenaRate}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#CBD5E1] hover:text-[#F1F5F9] rounded transition-colors"
                title="Начать новый замер фарма адены в час с текущего момента (статистика за 24ч не сбрасывается)"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Сбросить замер</span>
              </button>
            )}
            {onResetAdena24h && (
              <button
                type="button"
                onClick={onResetAdena24h}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-[#1A212C] hover:bg-[#2A2018] border border-[#3A2E20] text-[#E6B862] hover:text-[#F3CA7A] rounded transition-colors"
                title="Сбросить накопленную статистику по адене за 24ч (замер фарма в час не затрагивается)"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Сбросить 24ч</span>
              </button>
            )}
          </div>
        </section>
      )}

      {/* Character Groups & Resource Totals */}
      {characters.length > 0 && groups.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <Layers className="w-3.5 h-3.5 text-[#D4A14A]" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#7E8B9E]">
                Группы персонажей ({groups.length})
              </h3>
              <span className="text-[11px] text-[#64748B] hidden sm:inline">
                · можно выделить несколько групп
              </span>
            </div>
            {selectedGroups.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedGroupIds([])}
                className="text-xs text-[#E6B862] hover:underline"
              >
                Сбросить выбор ({selectedGroups.length})
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {/* All characters card */}
            <button
              type="button"
              onClick={() => setSelectedGroupIds([])}
              className={`text-left rounded-lg border p-3.5 transition-colors space-y-2 ${
                selectedGroups.length === 0
                  ? 'bg-[#19202B] border-[#D4A14A]'
                  : 'bg-[#131820] border-[#232C3A] hover:border-[#34445B]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#D4A14A] shrink-0" />
                  <span className="text-sm font-semibold text-[#F1F5F9] truncate">
                    Все персонажи
                  </span>
                </div>
                <span
                  className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums text-[#8C98AB] shrink-0"
                  title={`Отслеживается сейчас: ${allTotals.trackedCount} из ${characters.length}`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      allTotals.trackedCount > 0 ? 'bg-[#34D399]' : 'bg-[#475569]/70'
                    }`}
                  />
                  <span className={allTotals.trackedCount > 0 ? 'text-[#34D399]' : ''}>
                    {allTotals.trackedCount}
                  </span>
                  <span>/{characters.length} перс.</span>
                </span>
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-2 pt-1.5 border-t border-[#1E2633] text-[11px] font-mono tabular-nums">
                <div className="min-w-0" title={formatFullNumber(allTotals.adena)}>
                  <div className="text-[10px] font-sans text-[#6F7E94]">Адена</div>
                  <div className="text-[#E6B862] font-semibold truncate">
                    {formatCompactNumber(allTotals.adena)}
                  </div>
                </div>
                <div className="min-w-0" title={formatFullNumber(allTotals.coins)}>
                  <div className="text-[10px] font-sans text-[#6F7E94] truncate">{coinShortLabel}</div>
                  <div
                    className={`font-semibold truncate ${
                      chronicle === 'essence' ? 'text-[#7DD3FC]' : 'text-[#F3CA7A]'
                    }`}
                  >
                    {formatCompactNumber(allTotals.coins)}
                  </div>
                </div>
                <div className="min-w-0" title={formatRateTooltip(allTotals.rateStats)}>
                  <div className="text-[10px] font-sans text-[#6F7E94] truncate">Фарм / ч</div>
                  <div
                    className={`font-semibold truncate ${
                      allTotals.rateStats.adenaPerHour && allTotals.rateStats.adenaPerHour > 0
                        ? 'text-[#34D399]'
                        : 'text-[#8C98AB]'
                    }`}
                  >
                    {formatRateCompact(allTotals.rateStats)}
                  </div>
                </div>
                <div className="min-w-0" title={format24hTooltip(allTotals.stats24h)}>
                  <div className="text-[10px] font-sans text-[#6F7E94] truncate">За 24ч</div>
                  <div
                    className={`font-semibold truncate ${
                      allTotals.stats24h.netDelta === null || allTotals.stats24h.netDelta === 0
                        ? 'text-[#8C98AB]'
                        : allTotals.stats24h.netDelta > 0
                          ? 'text-[#E6B862]'
                          : 'text-[#F87171]'
                    }`}
                  >
                    {format24hCompact(allTotals.stats24h)}
                  </div>
                </div>
              </div>
            </button>

            {groupSummaries.map(({ group, memberCount, trackedCount, adena, coins, rateStats, stats24h }) => {
              const isSelected = selectedGroupIdSet.has(group.id);
              return (
                <div
                  key={group.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => toggleGroupSelection(group.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleGroupSelection(group.id);
                    }
                  }}
                  className={`text-left rounded-lg border p-3.5 transition-colors space-y-2 cursor-pointer ${
                    isSelected
                      ? 'bg-[#19202B] border-[#D4A14A]'
                      : 'bg-[#131820] border-[#232C3A] hover:border-[#34445B]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                          isSelected
                            ? 'bg-[#D4A14A] border-[#D4A14A] text-[#111317]'
                            : 'border-[#39485E] bg-[#0C0F14]'
                        }`}
                      >
                        {isSelected ? (
                          <Check className="w-3 h-3 stroke-[3]" />
                        ) : (
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: group.colorHex || '#D4A14A' }}
                          />
                        )}
                      </span>
                      <span className="text-sm font-semibold text-[#F1F5F9] truncate">
                        {group.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <span
                        className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums text-[#8C98AB] mr-1"
                        title={`Отслеживается сейчас: ${trackedCount} из ${memberCount}`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            trackedCount > 0 ? 'bg-[#34D399]' : 'bg-[#475569]/70'
                          }`}
                        />
                        <span className={trackedCount > 0 ? 'text-[#34D399]' : ''}>
                          {trackedCount}
                        </span>
                        <span>/{memberCount} перс.</span>
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onEditGroup(group);
                        }}
                        className="p-1 text-[#7E8B9E] hover:text-[#F1F5F9] hover:bg-[#232D3C] rounded transition-colors"
                        title="Редактировать группу"
                        aria-label={`Редактировать группу ${group.name}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedGroupIds((prev) => prev.filter((id) => id !== group.id));
                          onDeleteGroup(group.id);
                        }}
                        className="p-1 text-[#7E8B9E] hover:text-[#F87171] hover:bg-[#2A171B] rounded transition-colors"
                        title="Удалить группу"
                        aria-label={`Удалить группу ${group.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-x-3 gap-y-2 pt-1.5 border-t border-[#1E2633] text-[11px] font-mono tabular-nums">
                    <div className="min-w-0" title={formatFullNumber(adena)}>
                      <div className="text-[10px] font-sans text-[#6F7E94]">Адена</div>
                      <div className="text-[#E6B862] font-semibold truncate">
                        {formatCompactNumber(adena)}
                      </div>
                    </div>
                    <div className="min-w-0" title={formatFullNumber(coins)}>
                      <div className="text-[10px] font-sans text-[#6F7E94] truncate">
                        {coinShortLabel}
                      </div>
                      <div
                        className={`font-semibold truncate ${
                          chronicle === 'essence' ? 'text-[#7DD3FC]' : 'text-[#F3CA7A]'
                        }`}
                      >
                        {formatCompactNumber(coins)}
                      </div>
                    </div>
                    <div className="min-w-0" title={formatRateTooltip(rateStats)}>
                      <div className="text-[10px] font-sans text-[#6F7E94] truncate">Фарм / ч</div>
                      <div
                        className={`font-semibold truncate ${
                          rateStats.adenaPerHour && rateStats.adenaPerHour > 0
                            ? 'text-[#34D399]'
                            : 'text-[#8C98AB]'
                        }`}
                      >
                        {formatRateCompact(rateStats)}
                      </div>
                    </div>
                    <div className="min-w-0" title={format24hTooltip(stats24h)}>
                      <div className="text-[10px] font-sans text-[#6F7E94] truncate">За 24ч</div>
                      <div
                        className={`font-semibold truncate ${
                          stats24h.netDelta === null || stats24h.netDelta === 0
                            ? 'text-[#8C98AB]'
                            : stats24h.netDelta > 0
                              ? 'text-[#E6B862]'
                              : 'text-[#F87171]'
                        }`}
                      >
                        {format24hCompact(stats24h)}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {characters.length === 0 ? (
        <div className="border border-dashed border-[#2A3546] rounded-lg bg-[#131820]/60 p-10 text-center">
          <p className="text-sm text-[#CBD5E1]">Список персонажей пуст.</p>
          <p className="text-xs text-[#8C98AB] mt-1">
            {bonusDefinitions.length > 0
              ? 'Создайте профили ваших персонажей для раздельных звуков, учёта ПА, бонусов и фильтрации таймеров.'
              : 'Создайте профили ваших персонажей для раздельных звуков, учёта ПА и фильтрации таймеров.'}
          </p>
          <button
            type="button"
            onClick={onAddCharacter}
            className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Добавить первого персонажа</span>
          </button>
        </div>
      ) : displayedCharacters.length === 0 && selectedGroups.length > 0 ? (
        <div className="border border-dashed border-[#2A3546] rounded-lg bg-[#131820]/60 p-8 text-center space-y-3">
          <p className="text-sm text-[#CBD5E1]">
            {selectedGroups.length === 1
              ? `В группе «${selectedGroups[0].name}» пока нет персонажей.`
              : 'В выбранных группах пока нет персонажей.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {selectedGroups.length === 1 && (
              <button
                type="button"
                onClick={() => onEditGroup(selectedGroups[0])}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Изменить состав группы</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedGroupIds([])}
              className="px-3.5 py-2 text-xs font-medium text-[#CBD5E1] bg-[#161D28] hover:bg-[#1E2736] border border-[#2A3546] rounded-md transition-colors"
            >
              Показать всех
            </button>
          </div>
        </div>
      ) : layoutMode === 'full' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {displayedCharacters.map((ch) => {
            const assignedTimers = timers.filter(
              (t) => t.scope === 'global' || t.characterIds.includes(ch.id),
            );
            const activeCount = assignedTimers.filter((t) => t.status === 'active').length;
            const soundLabel = resolveSoundLabel(ch.soundPreset, customSounds);
            const charGroups = groupsByCharId.get(ch.id) ?? [];

            return (
              <article
                key={ch.id}
                className="bg-[#131820] border border-[#232C3A] rounded-lg p-5 flex flex-col gap-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <CharacterEmblem character={ch} size="lg" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {renderTrackingDot(ch.id)}
                        <h3 className="text-base font-display font-semibold text-[#F1F5F9] truncate">
                          {ch.name}
                        </h3>
                      </div>
                      <p className="text-xs text-[#8C98AB] truncate">
                        {ch.charClass || 'Класс не указан'}
                      </p>
                      <p className="text-xs text-[#6F7E94] mt-0.5 truncate">
                        {ch.server || 'Сервер'} · Ур. {ch.level}
                      </p>
                      {charGroups.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1 mt-1.5">
                          {charGroups.map((g) => (
                            <span
                              key={g.id}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium rounded bg-[#0C0F14] border border-[#243044] text-[#CBD5E1]"
                            >
                              <span
                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                style={{ backgroundColor: g.colorHex || '#D4A14A' }}
                              />
                              <span className="truncate max-w-[110px]">{g.name}</span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onToggleMute(ch.id)}
                    className={`p-2 rounded-md border transition-colors shrink-0 ${
                      ch.muted
                        ? 'bg-[#2B171A] border-[#5B252B] text-[#F87171]'
                        : 'bg-[#172420] border-[#25453A] text-[#34D399]'
                    }`}
                    title={ch.muted ? 'Звук отключён — включить' : 'Звук включён — заглушить'}
                    aria-label={ch.muted ? 'Включить звук' : 'Отключить звук'}
                  >
                    {ch.muted ? (
                      <VolumeX className="w-4 h-4" />
                    ) : (
                      <Volume2 className="w-4 h-4" />
                    )}
                  </button>
                </div>

                {/* Premium Account & Custom Server Bonuses */}
                <div className="space-y-2">
                  <BoostStatusRow
                    label="Премиум аккаунт"
                    icon={<Crown className="w-3.5 h-3.5 text-[#D4A14A] shrink-0" />}
                    boost={ch.premiumAccount}
                    nowMs={nowMs}
                    displayTimezone={displayTimezone}
                    thresholds={boostThresholds}
                    presets={[
                      {
                        label: '+30д',
                        ms: 30 * 86400 * 1000,
                        title: 'Добавить 30 дней к ПА',
                      },
                    ]}
                    onExtend={(extraMs) =>
                      onExtendBoost(ch.id, 'premiumAccount', extraMs, 'add')
                    }
                    onClear={() => onClearBoost(ch.id, 'premiumAccount')}
                  />
                  {bonusDefinitions.map((def) => {
                    const boost = getCharacterBoost(ch, def.id);
                    const quickDays = Math.max(1, def.quickDays || 30);
                    const quickLabel = def.quickMode === 'add' ? `+${quickDays}д` : `${quickDays}д`;
                    const quickTitle =
                      def.quickMode === 'add'
                        ? `Добавить ${quickDays} дн. к «${def.label}»`
                        : `Установить срок «${def.label}» на ${quickDays} дн. от текущего времени`;
                    return (
                      <BoostStatusRow
                        key={def.id}
                        label={def.label}
                        icon={
                          <Gem
                            className="w-3.5 h-3.5 shrink-0"
                            style={{ color: def.colorHex || '#5B8DEF' }}
                          />
                        }
                        boost={boost}
                        nowMs={nowMs}
                        displayTimezone={displayTimezone}
                        thresholds={boostThresholds}
                        presets={[
                          {
                            label: quickLabel,
                            ms: quickDays * 86400 * 1000,
                            title: quickTitle,
                          },
                        ]}
                        onExtend={(extraMs) =>
                          onExtendBoost(ch.id, def.id, extraMs, def.quickMode)
                        }
                        onClear={() => onClearBoost(ch.id, def.id)}
                      />
                    );
                  })}
                </div>

                {/* Linked Tracker Summary */}
                {(() => {
                  const t = ch.tracker;
                  const ct = getEffectiveCombatType(ch);
                  const lowCount = countLowStockItems(ch);
                  const hasSoul = showsSoulshots(ct);
                  const hasSpirit = showsSpiritshots(ct);
                  const soulPresent = (t?.soulshots ?? 0) > 0;
                  const spiritPresent = (t?.spiritshots ?? 0) > 0;
                  return (
                    <button
                      type="button"
                      onClick={() => onOpenTracker(ch)}
                      className={`w-full text-left bg-[#0C0F14]/70 hover:bg-[#101620] border rounded-md px-3 py-2.5 space-y-2 transition-colors ${
                        lowCount > 0 ? 'border-[#6B3A1B]' : 'border-[#1E2633] hover:border-[#2F3B4D]'
                      }`}
                      title="Открыть трекер этого персонажа"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 text-[#CBD5E1]">
                          <TrendingUp className="w-3.5 h-3.5 text-[#D4A14A]" />
                          <span>Опыт · Ур. {ch.level}</span>
                        </span>
                        <span className="font-mono font-semibold tabular-nums text-[#E6B862]">
                          {formatExpPercent(t?.expPercent ?? 0)}
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-[#151C26] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#D4A14A]"
                          style={{
                            width: `${Math.max(0, Math.min(100, t?.expPercent ?? 0))}%`,
                          }}
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums pt-0.5">
                        <div className="flex items-center justify-between gap-1 text-[#8C98AB]">
                          <span>Адена</span>
                          <span className="text-[#E6E9EF]">{formatCompactNumber(t?.adena ?? 0)}</span>
                        </div>
                        <div className="flex items-center justify-between gap-1 text-[#8C98AB]">
                          <span className="truncate">{coinShortLabel}</span>
                          <span className={chronicle === 'essence' ? 'text-[#7DD3FC]' : 'text-[#F3CA7A]'}>
                            {formatCompactNumber(t?.coins ?? 0)}
                          </span>
                        </div>
                        {hasSoul && (
                          <div className="flex items-center justify-between gap-1 text-[#8C98AB]">
                            <span className="truncate">Заряды Души</span>
                            <span
                              className={`inline-flex items-center gap-1 font-sans font-medium shrink-0 ${
                                soulPresent ? 'text-[#34D399]' : 'text-[#F87171]'
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  soulPresent ? 'bg-[#34D399]' : 'bg-[#F87171]'
                                }`}
                              />
                              {soulPresent ? 'Есть' : 'Нет'}
                            </span>
                          </div>
                        )}
                        {hasSpirit && (
                          <div className="flex items-center justify-between gap-1 text-[#8C98AB]">
                            <span className="truncate">Заряды Духа</span>
                            <span
                              className={`inline-flex items-center gap-1 font-sans font-medium shrink-0 ${
                                spiritPresent ? 'text-[#34D399]' : 'text-[#F87171]'
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  spiritPresent ? 'bg-[#34D399]' : 'bg-[#F87171]'
                                }`}
                              />
                              {spiritPresent ? 'Есть' : 'Нет'}
                            </span>
                          </div>
                        )}
                        {lowCount > 0 && (
                          <div className="col-span-2 text-[10px] text-[#FB923C] pt-0.5">
                            Мало запасов: {lowCount} поз.
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })()}

                {ch.notes && (
                  <p className="text-xs text-[#9BA6B8] leading-relaxed">{ch.notes}</p>
                )}

                <div className="pt-3 border-t border-[#1E2633] space-y-3">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#8C98AB]">Сигнал:</span>
                    <span className="text-[#E6E9EF] font-medium truncate">{soundLabel}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-[#8C98AB] whitespace-nowrap">Громкость</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={ch.volume}
                      onChange={(e) => onVolumeChange(ch.id, Number(e.target.value))}
                      className="flex-1 accent-[#D4A14A]"
                    />
                    <span className="text-xs font-mono tabular-nums text-[#E6E9EF] w-8 text-right">
                      {ch.volume}%
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-[#8C98AB]">
                    <span>Активных таймеров</span>
                    <span className="font-mono tabular-nums text-[#E6E9EF]">{activeCount}</span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-3 border-t border-[#1E2633]">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenTracker(ch)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#221D12] hover:bg-[#2E2718] border border-[#6E5626] text-[#E6B862] rounded-md transition-colors whitespace-nowrap shrink-0"
                    >
                      <TrendingUp className="w-3.5 h-3.5" />
                      <span>Трекер</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onTestSound(ch)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#E6E9EF] rounded-md transition-colors whitespace-nowrap shrink-0"
                      title="Тест звука"
                    >
                      <Volume2 className="w-3.5 h-3.5 text-[#D4A14A]" />
                      <span className="hidden sm:inline">Тест</span>
                    </button>
                    {credentialCharIds?.has(ch.id) && onOpenCabinet && (
                      <button
                        type="button"
                        onClick={() => onOpenCabinet(ch)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-[#221D12] hover:bg-[#2E2718] border border-[#6E5626] text-[#E6B862] rounded-md transition-colors whitespace-nowrap shrink-0"
                        title="Открыть личный кабинет в изолированном окне"
                        aria-label="Открыть личный кабинет"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>Кабинет</span>
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onEditCharacter(ch)}
                      className="p-1.5 text-[#8C98AB] hover:text-[#F1F5F9] hover:bg-[#232D3C] rounded transition-colors"
                      title="Редактировать"
                      aria-label="Редактировать персонажа"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteCharacter(ch.id)}
                      className="p-1.5 text-[#8C98AB] hover:text-[#F87171] hover:bg-[#2A171B] rounded transition-colors"
                      title="Удалить"
                      aria-label="Удалить персонажа"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : layoutMode === 'compact' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
          {displayedCharacters.map((ch) => {
            const activeCount = timers.filter(
              (t) =>
                t.status === 'active' &&
                (t.scope === 'global' || t.characterIds.includes(ch.id)),
            ).length;
            const paUrg = getBoostUrgency(ch.premiumAccount, nowMs, boostThresholds);
            const paActive = Boolean(ch.premiumAccount?.active);
            const charGroups = groupsByCharId.get(ch.id) ?? [];

            return (
              <article
                key={ch.id}
                className="bg-[#131820] border border-[#232C3A] rounded-lg p-3.5 flex flex-col gap-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CharacterEmblem character={ch} size="sm" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {renderTrackingDot(ch.id)}
                        <h3 className="text-sm font-display font-semibold text-[#F1F5F9] truncate">
                          {ch.name}
                        </h3>
                      </div>
                      <p className="text-[11px] text-[#7E8B9E] truncate">
                        {ch.charClass || 'Класс'} · {ch.level}
                      </p>
                      {charGroups.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1 mt-1">
                          {charGroups.map((g) => (
                            <span
                              key={g.id}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[9px] font-medium rounded bg-[#0C0F14] border border-[#243044] text-[#CBD5E1]"
                            >
                              <span
                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                style={{ backgroundColor: g.colorHex || '#D4A14A' }}
                              />
                              <span className="truncate max-w-[85px]">{g.name}</span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleMute(ch.id)}
                    className={`p-1.5 rounded border transition-colors shrink-0 ${
                      ch.muted
                        ? 'bg-[#2B171A] border-[#5B252B] text-[#F87171]'
                        : 'bg-[#172420] border-[#25453A] text-[#34D399]'
                    }`}
                    title={ch.muted ? 'Включить звук' : 'Заглушить'}
                    aria-label={ch.muted ? 'Включить звук' : 'Отключить звук'}
                  >
                    {ch.muted ? (
                      <VolumeX className="w-3.5 h-3.5" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-[#1E2633]">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 text-[#9BA6B8] shrink-0">
                      <Crown className="w-3 h-3 text-[#D4A14A]" />
                      <span>ПА</span>
                    </span>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`font-mono font-semibold tabular-nums text-[11px] truncate ${BOOST_COLOR_MAP[paUrg]}`}
                        title={
                          paActive && ch.premiumAccount?.expiresAtMs
                            ? `до ${formatDateTimeInTz(ch.premiumAccount.expiresAtMs, displayTimezone)}`
                            : undefined
                        }
                      >
                        {formatBoostShort(ch.premiumAccount, nowMs)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onExtendBoost(ch.id, 'premiumAccount', 30 * 86400 * 1000, 'add')
                        }
                        className="px-1 py-0.5 text-[10px] font-mono tabular-nums bg-[#1A212C] hover:bg-[#232D3C] border border-[#2A3546] text-[#CBD5E1] rounded transition-colors shrink-0"
                        title="Добавить 30 дней к ПА"
                      >
                        +30д
                      </button>
                    </div>
                  </div>

                  {bonusDefinitions.map((def) => {
                    const boost = getCharacterBoost(ch, def.id);
                    const urg = getBoostUrgency(boost, nowMs, boostThresholds);
                    const isActive = Boolean(boost?.active);
                    const quickDays = Math.max(1, def.quickDays || 30);
                    const quickLabel = def.quickMode === 'add' ? `+${quickDays}д` : `${quickDays}д`;
                    return (
                      <div key={def.id} className="flex items-center justify-between gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 text-[#9BA6B8] min-w-0">
                          <Gem
                            className="w-3 h-3 shrink-0"
                            style={{ color: def.colorHex || '#5B8DEF' }}
                          />
                          <span className="truncate">{def.label}</span>
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`font-mono font-semibold tabular-nums text-[11px] ${BOOST_COLOR_MAP[urg]}`}
                            title={
                              isActive && boost?.expiresAtMs
                                ? `до ${formatDateTimeInTz(boost.expiresAtMs, displayTimezone)}`
                                : undefined
                            }
                          >
                            {formatBoostShort(boost, nowMs)}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onExtendBoost(ch.id, def.id, quickDays * 86400 * 1000, def.quickMode)
                            }
                            className="px-1 py-0.5 text-[10px] font-mono tabular-nums bg-[#1A212C] hover:bg-[#232D3C] border border-[#2A3546] text-[#CBD5E1] rounded transition-colors shrink-0"
                            title={
                              def.quickMode === 'add'
                                ? `Добавить ${quickDays} дн. к «${def.label}»`
                                : `Установить срок «${def.label}» на ${quickDays} дн.`
                            }
                          >
                            {quickLabel}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => onOpenTracker(ch)}
                  className="w-full text-left pt-2 border-t border-[#1E2633] space-y-1.5 group"
                  title="Открыть трекер персонажа"
                >
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                    <span className="text-[#8C98AB] group-hover:text-[#CBD5E1] transition-colors">
                      Опыт
                    </span>
                    <span className="text-[#E6B862]">
                      {formatExpPercent(ch.tracker?.expPercent ?? 0)}
                    </span>
                  </div>
                  <div className="w-full h-1 bg-[#0C0F14] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#D4A14A]"
                      style={{
                        width: `${Math.max(0, Math.min(100, ch.tracker?.expPercent ?? 0))}%`,
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-[#7E8B9E]">
                    <span>{formatCompactNumber(ch.tracker?.adena ?? 0)} ад.</span>
                    <span className={chronicle === 'essence' ? 'text-[#7DD3FC]' : 'text-[#F3CA7A]'}>
                      {formatCompactNumber(ch.tracker?.coins ?? 0)} {coinShortLabel}
                    </span>
                  </div>
                  {(() => {
                    const ct = getEffectiveCombatType(ch);
                    const hasSoul = showsSoulshots(ct);
                    const hasSpirit = showsSpiritshots(ct);
                    const soulPresent = (ch.tracker?.soulshots ?? 0) > 0;
                    const spiritPresent = (ch.tracker?.spiritshots ?? 0) > 0;
                    if (!hasSoul && !hasSpirit) return null;
                    return (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] pt-0.5">
                        {hasSoul && (
                          <span className="inline-flex items-center gap-1 text-[#8C98AB]">
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                soulPresent ? 'bg-[#34D399]' : 'bg-[#F87171]'
                              }`}
                            />
                            <span>Заряды Души:</span>
                            <span className={soulPresent ? 'text-[#34D399] font-medium' : 'text-[#F87171] font-medium'}>
                              {soulPresent ? 'Есть' : 'Нет'}
                            </span>
                          </span>
                        )}
                        {hasSpirit && (
                          <span className="inline-flex items-center gap-1 text-[#8C98AB]">
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                spiritPresent ? 'bg-[#34D399]' : 'bg-[#F87171]'
                              }`}
                            />
                            <span>Заряды Духа:</span>
                            <span className={spiritPresent ? 'text-[#34D399] font-medium' : 'text-[#F87171] font-medium'}>
                              {spiritPresent ? 'Есть' : 'Нет'}
                            </span>
                          </span>
                        )}
                      </div>
                    );
                  })()}
                </button>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#1E2633]">
                  <span className="text-[11px] text-[#6F7E94] font-mono tabular-nums">
                    Таймеров: {activeCount}
                  </span>
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => onOpenTracker(ch)}
                      className="p-1 text-[#D4A14A] hover:text-[#F3CA7A] hover:bg-[#2A2315] rounded transition-colors"
                      title="Открыть трекер персонажа"
                      aria-label="Открыть трекер"
                    >
                      <TrendingUp className="w-3.5 h-3.5" />
                    </button>
                    {credentialCharIds?.has(ch.id) && onOpenCabinet && (
                      <button
                        type="button"
                        onClick={() => onOpenCabinet(ch)}
                        className="p-1 text-[#E6B862] hover:text-[#F3CA7A] hover:bg-[#2A2315] rounded transition-colors"
                        title="Открыть личный кабинет в изолированном окне"
                        aria-label="Открыть личный кабинет"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onTestSound(ch)}
                      className="p-1 text-[#8C98AB] hover:text-[#D4A14A] hover:bg-[#232D3C] rounded transition-colors"
                      title="Тест звука"
                      aria-label="Тест звука персонажа"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onEditCharacter(ch)}
                      className="p-1 text-[#8C98AB] hover:text-[#F1F5F9] hover:bg-[#232D3C] rounded transition-colors"
                      title="Редактировать"
                      aria-label="Редактировать персонажа"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteCharacter(ch.id)}
                      className="p-1 text-[#8C98AB] hover:text-[#F87171] hover:bg-[#2A171B] rounded transition-colors"
                      title="Удалить"
                      aria-label="Удалить персонажа"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="bg-[#131820] border border-[#232C3A] rounded-lg overflow-hidden divide-y divide-[#1E2633]">
          <div
            className={`hidden md:grid gap-4 px-4 py-2.5 text-[11px] font-medium text-[#6F7E94] bg-[#0F141B] ${
              bonusDefinitions.length === 0
                ? 'md:grid-cols-[minmax(200px,1.5fr)_minmax(180px,1.2fr)_70px_auto]'
                : bonusDefinitions.length === 1
                  ? 'md:grid-cols-[minmax(180px,1.3fr)_minmax(150px,1fr)_minmax(160px,1fr)_70px_auto]'
                  : 'md:grid-cols-[minmax(180px,1.2fr)_minmax(280px,2fr)_70px_auto]'
            }`}
          >
            <span>Персонаж</span>
            <span>Премиум аккаунт</span>
            {bonusDefinitions.length === 1 && (
              <span className="truncate">{bonusDefinitions[0].label}</span>
            )}
            <span className="text-right">Тайм.</span>
            <span className="text-right w-[166px]">Действия</span>
          </div>
          {displayedCharacters.map((ch) => {
            const activeCount = timers.filter(
              (t) =>
                t.status === 'active' &&
                (t.scope === 'global' || t.characterIds.includes(ch.id)),
            ).length;
            const paUrg = getBoostUrgency(ch.premiumAccount, nowMs, boostThresholds);
            const charGroups = groupsByCharId.get(ch.id) ?? [];
            const gridColsClass =
              bonusDefinitions.length === 0
                ? 'md:grid-cols-[minmax(200px,1.5fr)_minmax(180px,1.2fr)_70px_auto]'
                : bonusDefinitions.length === 1
                  ? 'md:grid-cols-[minmax(180px,1.3fr)_minmax(150px,1fr)_minmax(160px,1fr)_70px_auto]'
                  : 'md:grid-cols-[minmax(180px,1.2fr)_minmax(280px,2fr)_70px_auto]';

            return (
              <div
                key={ch.id}
                className={`flex flex-col md:grid ${gridColsClass} md:items-center gap-2.5 md:gap-4 px-4 py-3 hover:bg-[#171E29] transition-colors`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <CharacterEmblem character={ch} size="sm" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {renderTrackingDot(ch.id)}
                      <h3 className="text-sm font-medium text-[#F1F5F9] truncate">{ch.name}</h3>
                      {charGroups.map((g) => (
                        <span
                          key={g.id}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[9px] font-medium rounded bg-[#0C0F14] border border-[#243044] text-[#CBD5E1]"
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: g.colorHex || '#D4A14A' }}
                          />
                          <span className="truncate max-w-[90px]">{g.name}</span>
                        </span>
                      ))}
                    </div>
                    <p className="text-[11px] text-[#7E8B9E] truncate">
                      {ch.charClass || 'Класс'} · {ch.server || 'Сервер'} · Ур. {ch.level}
                    </p>
                    <p className="hidden md:block text-[10px] font-mono tabular-nums text-[#8C98AB] truncate mt-0.5">
                      <span className="text-[#E6B862]">{formatExpPercent(ch.tracker?.expPercent ?? 0)}</span>
                      {' · '}
                      <span>{formatCompactNumber(ch.tracker?.adena ?? 0)} ад.</span>
                      {' · '}
                      <span className={chronicle === 'essence' ? 'text-[#7DD3FC]' : 'text-[#F3CA7A]'}>
                        {formatCompactNumber(ch.tracker?.coins ?? 0)} {coinShortLabel}
                      </span>
                      {(() => {
                        const ct = getEffectiveCombatType(ch);
                        const hasSoul = showsSoulshots(ct);
                        const hasSpirit = showsSpiritshots(ct);
                        const soulPresent = (ch.tracker?.soulshots ?? 0) > 0;
                        const spiritPresent = (ch.tracker?.spiritshots ?? 0) > 0;
                        return (
                          <>
                            {hasSoul && (
                              <>
                                {' · '}
                                <span className={`font-sans ${soulPresent ? 'text-[#34D399]' : 'text-[#F87171]'}`}>
                                  Заряды Души: {soulPresent ? 'Есть' : 'Нет'}
                                </span>
                              </>
                            )}
                            {hasSpirit && (
                              <>
                                {' · '}
                                <span className={`font-sans ${spiritPresent ? 'text-[#34D399]' : 'text-[#F87171]'}`}>
                                  Заряды Духа: {spiritPresent ? 'Есть' : 'Нет'}
                                </span>
                              </>
                            )}
                          </>
                        );
                      })()}
                    </p>
                  </div>
                </div>

                {bonusDefinitions.length <= 1 ? (
                  <>
                    <div className="flex items-center justify-between md:justify-start gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 text-[#7E8B9E] md:hidden">
                        <Crown className="w-3.5 h-3.5 text-[#D4A14A]" />
                        <span>ПА:</span>
                      </span>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Crown className="w-3.5 h-3.5 text-[#D4A14A] hidden md:block shrink-0" />
                        <span
                          className={`font-mono font-semibold tabular-nums truncate ${BOOST_COLOR_MAP[paUrg]}`}
                          title={
                            ch.premiumAccount?.active && ch.premiumAccount.expiresAtMs
                              ? `до ${formatDateTimeInTz(ch.premiumAccount.expiresAtMs, displayTimezone)}`
                              : undefined
                          }
                        >
                          {formatBoostShort(ch.premiumAccount, nowMs)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onExtendBoost(ch.id, 'premiumAccount', 30 * 86400 * 1000, 'add')
                          }
                          className="px-1 py-0.5 text-[10px] font-mono tabular-nums bg-[#1A212C] hover:bg-[#232D3C] border border-[#2A3546] text-[#CBD5E1] rounded transition-colors shrink-0"
                          title="Добавить 30 дней к ПА"
                        >
                          +30д
                        </button>
                      </div>
                    </div>

                    {bonusDefinitions.length === 1 && (() => {
                      const def = bonusDefinitions[0];
                      const boost = getCharacterBoost(ch, def.id);
                      const urg = getBoostUrgency(boost, nowMs, boostThresholds);
                      const quickDays = Math.max(1, def.quickDays || 30);
                      const quickLabel = def.quickMode === 'add' ? `+${quickDays}д` : `${quickDays}д`;
                      return (
                        <div className="flex items-center justify-between md:justify-start gap-2 text-xs">
                          <span className="inline-flex items-center gap-1.5 text-[#7E8B9E] md:hidden min-w-0">
                            <Gem
                              className="w-3.5 h-3.5 shrink-0"
                              style={{ color: def.colorHex || '#5B8DEF' }}
                            />
                            <span className="truncate">{def.label}:</span>
                          </span>
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Gem
                              className="w-3.5 h-3.5 hidden md:block shrink-0"
                              style={{ color: def.colorHex || '#5B8DEF' }}
                            />
                            <span
                              className={`font-mono font-semibold tabular-nums truncate ${BOOST_COLOR_MAP[urg]}`}
                              title={
                                boost?.active && boost.expiresAtMs
                                  ? `до ${formatDateTimeInTz(boost.expiresAtMs, displayTimezone)}`
                                  : undefined
                              }
                            >
                              {formatBoostShort(boost, nowMs)}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                onExtendBoost(ch.id, def.id, quickDays * 86400 * 1000, def.quickMode)
                              }
                              className="px-1 py-0.5 text-[10px] font-mono tabular-nums bg-[#1A212C] hover:bg-[#232D3C] border border-[#2A3546] text-[#CBD5E1] rounded transition-colors shrink-0"
                              title={
                                def.quickMode === 'add'
                                  ? `Добавить ${quickDays} дн. к «${def.label}»`
                                  : `Установить срок «${def.label}» на ${quickDays} дн.`
                              }
                            >
                              {quickLabel}
                            </button>
                          </div>
                        </div>
                      );
                    })()}
                  </>
                ) : (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
                    <div className="inline-flex items-center gap-1.5 bg-[#0C0F14]/70 border border-[#1E2633] rounded px-2 py-1">
                      <Crown className="w-3 h-3 text-[#D4A14A] shrink-0" />
                      <span className="text-[#8C98AB]">ПА</span>
                      <span className={`font-mono font-semibold tabular-nums ${BOOST_COLOR_MAP[paUrg]}`}>
                        {formatBoostShort(ch.premiumAccount, nowMs)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onExtendBoost(ch.id, 'premiumAccount', 30 * 86400 * 1000, 'add')
                        }
                        className="px-1 py-0.5 text-[10px] font-mono tabular-nums bg-[#1A212C] hover:bg-[#232D3C] border border-[#2A3546] text-[#CBD5E1] rounded transition-colors shrink-0"
                        title="Добавить 30 дней к ПА"
                      >
                        +30д
                      </button>
                    </div>
                    {bonusDefinitions.map((def) => {
                      const boost = getCharacterBoost(ch, def.id);
                      const urg = getBoostUrgency(boost, nowMs, boostThresholds);
                      const quickDays = Math.max(1, def.quickDays || 30);
                      const quickLabel = def.quickMode === 'add' ? `+${quickDays}д` : `${quickDays}д`;
                      return (
                        <div
                          key={def.id}
                          className="inline-flex items-center gap-1.5 bg-[#0C0F14]/70 border border-[#1E2633] rounded px-2 py-1 max-w-full"
                        >
                          <Gem
                            className="w-3 h-3 shrink-0"
                            style={{ color: def.colorHex || '#5B8DEF' }}
                          />
                          <span className="text-[#8C98AB] truncate max-w-[110px]">{def.label}</span>
                          <span className={`font-mono font-semibold tabular-nums ${BOOST_COLOR_MAP[urg]}`}>
                            {formatBoostShort(boost, nowMs)}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onExtendBoost(ch.id, def.id, quickDays * 86400 * 1000, def.quickMode)
                            }
                            className="px-1 py-0.5 text-[10px] font-mono tabular-nums bg-[#1A212C] hover:bg-[#232D3C] border border-[#2A3546] text-[#CBD5E1] rounded transition-colors shrink-0"
                            title={
                              def.quickMode === 'add'
                                ? `Добавить ${quickDays} дн. к «${def.label}»`
                                : `Установить срок «${def.label}» на ${quickDays} дн.`
                            }
                          >
                            {quickLabel}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="hidden md:block text-right text-xs font-mono tabular-nums text-[#CBD5E1]">
                  {activeCount}
                </div>

                <div className="flex items-center justify-between md:justify-end gap-1">
                  <span className="text-[11px] font-mono tabular-nums text-[#6F7E94] md:hidden">
                    {formatExpPercent(ch.tracker?.expPercent ?? 0)} · {formatCompactNumber(ch.tracker?.adena ?? 0)} ад. · Тайм: {activeCount}
                  </span>
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => onOpenTracker(ch)}
                      className="p-1.5 text-[#D4A14A] hover:text-[#F3CA7A] hover:bg-[#2A2315] rounded transition-colors"
                      title="Открыть трекер персонажа"
                      aria-label="Открыть трекер"
                    >
                      <TrendingUp className="w-3.5 h-3.5" />
                    </button>
                    {credentialCharIds?.has(ch.id) && onOpenCabinet && (
                      <button
                        type="button"
                        onClick={() => onOpenCabinet(ch)}
                        className="p-1.5 text-[#E6B862] hover:text-[#F3CA7A] hover:bg-[#2A2315] rounded transition-colors"
                        title="Открыть личный кабинет в изолированном окне"
                        aria-label="Открыть личный кабинет"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onToggleMute(ch.id)}
                      className={`p-1.5 rounded transition-colors ${
                        ch.muted
                          ? 'text-[#F87171] hover:bg-[#2B171A]'
                          : 'text-[#34D399] hover:bg-[#172420]'
                      }`}
                      title={ch.muted ? 'Включить звук' : 'Заглушить'}
                      aria-label={ch.muted ? 'Включить звук' : 'Отключить звук'}
                    >
                      {ch.muted ? (
                        <VolumeX className="w-3.5 h-3.5" />
                      ) : (
                        <Volume2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onTestSound(ch)}
                      className="p-1.5 text-[#8C98AB] hover:text-[#D4A14A] hover:bg-[#232D3C] rounded transition-colors"
                      title="Тест звука"
                      aria-label="Тест звука персонажа"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onEditCharacter(ch)}
                      className="p-1.5 text-[#8C98AB] hover:text-[#F1F5F9] hover:bg-[#232D3C] rounded transition-colors"
                      title="Редактировать"
                      aria-label="Редактировать персонажа"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteCharacter(ch.id)}
                      className="p-1.5 text-[#8C98AB] hover:text-[#F87171] hover:bg-[#2A171B] rounded transition-colors"
                      title="Удалить"
                      aria-label="Удалить персонажа"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
