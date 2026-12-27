import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Camera,
  Check,
  Clock,
  Coins,
  Crop,
  FlaskConical,
  FolderPlus,
  History,
  Layers,
  ListChecks,
  Minus,
  Monitor,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  ScanLine,
  Sparkles,
  Square,
  Swords,
  Trash2,
  UserPlus,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { CharacterEmblem } from '../components/CharacterEmblem';
import { TrackerAddCharactersModal } from '../components/TrackerAddCharactersModal';
import { TrackerRegionCropModal } from '../components/TrackerRegionCropModal';
import {
  ARCANEWORLD_CONSUMABLE_PRESETS,
  CHRONICLE_LABELS,
  COMBAT_TYPE_LABELS,
  isArcaneWorldServer,
} from '../constants';
import {
  EMPTY_CHAR_RUNTIME,
  type MultiWindowTrackerApi,
} from '../hooks/useMultiWindowTracker';
import { createId } from '../lib/format';
import { formatDateTimeInTz } from '../lib/schedule';
import { autoDetectTrackerZones } from '../lib/trackerAutoDetect';
import { recognizeItemsWithIconsFromDataUrl } from '../lib/farmOcr';
import {
  computeDelta,
  countLowStockItems,
  createTrackerSnapshot,
  formatCompactNumber,
  formatExpPercent,
  formatFullNumber,
  formatSignedDelta,
  getCoinLabel,
  getCoinShortLabel,
  getEffectiveCombatType,
  getOrCreateTracker,
  isShotLow,
  matchInventoryItemsToConsumables,
  parseExpPercent,
  parseFlexibleNumber,
  showsSoulshots,
  showsSpiritshots,
} from '../lib/tracker';
import type {
  Character,
  CharacterCombatType,
  CharacterConsumableEntry,
  CharacterGroup,
  CharacterTrackerState,
  ConsumableTrackingMode,
  NormalizedRect,
  ServerProfile,
  TimerItem,
  TrackerCaptureConfig,
  TrackerCaptureZones,
  TrackerScanField,
} from '../types';

interface TrackerViewProps {
  activeServer: ServerProfile;
  characters: Character[];
  allServerCharacters: Character[];
  deviceName: string;
  groups: CharacterGroup[];
  timers: TimerItem[];
  selectedCharId: string | null;
  displayTimezone: string;
  multiTracker: MultiWindowTrackerApi;
  onSelectChar: (charId: string) => void;
  onUpdateTracker: (
    charId: string,
    tracker: CharacterTrackerState,
    level?: number,
  ) => void;
  onSaveServerTrackerCharIds: (nextTrackedIdsForServer: string[]) => void;
  onRemoveFromTracker: (charId: string) => void;
  onEditCharacter: (character: Character) => void;
  onAddCharacter: () => void;
  onAddGroup: () => void;
  onEditGroup: (group: CharacterGroup) => void;
  onDeleteGroup: (groupId: string) => void;
  onGoToCharacters: () => void;
  onNotify: (title: string, subtitle: string, kind?: 'info' | 'lead' | 'expired') => void;
}

function DeltaPill({
  value,
  suffix = '',
  compact = true,
}: {
  value: number | null;
  suffix?: string;
  compact?: boolean;
}) {
  if (value === null || value === 0) return null;
  const positive = value > 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums ${
        positive
          ? 'bg-[#172420] text-[#34D399]'
          : 'bg-[#2B171A] text-[#F87171]'
      }`}
    >
      {positive ? (
        <ArrowUpRight className="w-3 h-3" />
      ) : (
        <ArrowDownRight className="w-3 h-3" />
      )}
      {suffix
        ? `${positive ? '+' : ''}${value}${suffix}`
        : formatSignedDelta(value, compact)}
    </span>
  );
}

function NumericEditCard({
  title,
  icon,
  accentClass,
  borderClass = 'border-[#232C3A]',
  value,
  delta,
  deltaCompact = true,
  quickSteps,
  placeholder,
  badge,
  threshold,
  onThresholdChange,
  onChangeValue,
}: {
  title: string;
  icon: React.ReactNode;
  accentClass: string;
  borderClass?: string;
  value: number;
  delta: number | null;
  deltaCompact?: boolean;
  quickSteps: number[];
  placeholder?: string;
  badge?: React.ReactNode;
  threshold?: number;
  onThresholdChange?: (next: number | undefined) => void;
  onChangeValue: (next: number) => void;
}) {
  const [directInput, setDirectInput] = useState('');
  const [deltaInput, setDeltaInput] = useState('');
  const [thresholdDraft, setThresholdDraft] = useState(
    typeof threshold === 'number' && threshold > 0 ? String(threshold) : '',
  );

  useEffect(() => {
    setThresholdDraft(
      typeof threshold === 'number' && threshold > 0 ? String(threshold) : '',
    );
  }, [threshold]);

  const applyDirect = (e?: React.FormEvent) => {
    e?.preventDefault();
    const parsed = parseFlexibleNumber(directInput, false);
    if (parsed === null) return;
    onChangeValue(parsed);
    setDirectInput('');
  };

  const applyDelta = (sign: 1 | -1) => {
    const parsed = parseFlexibleNumber(deltaInput, false);
    if (parsed === null || parsed === 0) return;
    onChangeValue(Math.max(0, value + sign * parsed));
    setDeltaInput('');
  };

  const commitThreshold = () => {
    if (!onThresholdChange) return;
    const trimmed = thresholdDraft.trim();
    if (!trimmed) {
      onThresholdChange(undefined);
      return;
    }
    const parsed = parseFlexibleNumber(trimmed, false);
    if (parsed !== null && parsed > 0) {
      onThresholdChange(parsed);
    }
  };

  return (
    <div
      className={`bg-[#131820] border ${borderClass} rounded-lg p-5 flex flex-col gap-3.5`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {icon}
          <h3 className="text-sm font-medium text-[#CBD5E1] truncate">{title}</h3>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {badge}
          <DeltaPill value={delta} compact={deltaCompact} />
        </div>
      </div>

      <div className="flex items-baseline justify-between gap-3">
        <span
          className={`text-2xl font-mono font-semibold tabular-nums tracking-tight ${accentClass}`}
          title={formatFullNumber(value)}
        >
          {formatFullNumber(value)}
        </span>
        {value >= 10_000 && (
          <span className="text-xs font-mono tabular-nums text-[#6F7E94] shrink-0">
            {formatCompactNumber(value)}
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {quickSteps.map((step) => (
          <button
            key={step}
            type="button"
            onClick={() => onChangeValue(Math.max(0, value + step))}
            className={`px-2 py-1 text-[11px] font-mono tabular-nums rounded border transition-colors ${
              step > 0
                ? 'bg-[#172420]/70 hover:bg-[#1E312B] border-[#25453A] text-[#6EE7B7]'
                : 'bg-[#2B171A]/70 hover:bg-[#3A1E23] border-[#5B252B] text-[#FCA5A5]'
            }`}
          >
            {step > 0 ? `+${formatCompactNumber(step)}` : formatCompactNumber(step)}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-[#1E2633]">
        <form onSubmit={applyDirect} className="flex gap-1.5">
          <input
            type="text"
            value={directInput}
            onChange={(e) => setDirectInput(e.target.value)}
            placeholder={placeholder ?? 'Новое значение (1.5кк)'}
            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded text-[#F1F5F9] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A]"
          />
          <button
            type="submit"
            disabled={!directInput.trim()}
            className="px-2 py-1.5 bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#CBD5E1] hover:text-[#F1F5F9] rounded transition-colors disabled:opacity-40"
            title="Установить значение"
            aria-label="Установить значение"
          >
            <Check className="w-3.5 h-3.5" />
          </button>
        </form>

        <div className="flex gap-1.5">
          <input
            type="text"
            value={deltaInput}
            onChange={(e) => setDeltaInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                applyDelta(1);
              }
            }}
            placeholder="± сумма (50к)"
            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded text-[#F1F5F9] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A]"
          />
          <button
            type="button"
            onClick={() => applyDelta(1)}
            disabled={!deltaInput.trim()}
            className="px-2 py-1.5 bg-[#172420] hover:bg-[#1E312B] border border-[#25453A] text-[#34D399] rounded transition-colors disabled:opacity-40"
            title="Прибавить"
            aria-label="Прибавить"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => applyDelta(-1)}
            disabled={!deltaInput.trim()}
            className="px-2 py-1.5 bg-[#2B171A] hover:bg-[#3A1E23] border border-[#5B252B] text-[#F87171] rounded transition-colors disabled:opacity-40"
            title="Вычесть"
            aria-label="Вычесть"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {onThresholdChange && (
        <div className="flex items-center justify-between gap-2 text-[11px] text-[#7E8B9E]">
          <span>Порог напоминания о малом запасе</span>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={thresholdDraft}
              onChange={(e) => setThresholdDraft(e.target.value)}
              onBlur={commitThreshold}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitThreshold();
                }
              }}
              placeholder="напр. 10к"
              className="w-24 px-2 py-1 text-[11px] font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded text-[#E6E9EF] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A] text-right"
            />
          </div>
        </div>
      )}
    </div>
  );
}

function ShotPresenceCard({
  title,
  icon,
  present,
  hasZone,
  onToggle,
}: {
  title: string;
  icon: React.ReactNode;
  present: boolean;
  hasZone: boolean;
  onToggle: (nextPresent: boolean) => void;
}) {
  return (
    <div
      className={`bg-[#131820] border rounded-lg p-5 flex flex-col gap-3.5 ${
        present ? 'border-[#232C3A]' : 'border-[#5B252B]'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {icon}
          <h3 className="text-sm font-medium text-[#CBD5E1] truncate">{title}</h3>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded border shrink-0 ${
            present
              ? 'bg-[#172420] border-[#25453A] text-[#34D399]'
              : 'bg-[#2B171A] border-[#5B252B] text-[#F87171]'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              present ? 'bg-[#34D399]' : 'bg-[#F87171]'
            }`}
          />
          {present ? 'Есть' : 'Нет'}
        </span>
      </div>

      <div className="flex items-center justify-between gap-3">
        <span
          className={`text-2xl font-display font-semibold tracking-tight ${
            present ? 'text-[#34D399]' : 'text-[#F87171]'
          }`}
        >
          {present ? 'В наличии' : 'Отсутствуют'}
        </span>
        <div className="inline-flex items-center p-0.5 bg-[#0C0F14] border border-[#232C3A] rounded-md shrink-0">
          <button
            type="button"
            onClick={() => onToggle(true)}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors ${
              present
                ? 'bg-[#172420] text-[#34D399]'
                : 'text-[#8C98AB] hover:text-[#E6E9EF]'
            }`}
          >
            Есть
          </button>
          <button
            type="button"
            onClick={() => onToggle(false)}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors ${
              !present
                ? 'bg-[#2B171A] text-[#F87171]'
                : 'text-[#8C98AB] hover:text-[#E6E9EF]'
            }`}
          >
            Нет
          </button>
        </div>
      </div>

      <p className="text-[11px] text-[#7E8B9E]">
        {hasZone
          ? '«Есть» только при 99+ (или ≥ 99); при < 99 или отсутствии иконки — «Нет».'
          : '«Есть» только при 99+. Для автопроверки нажмите «Автопоиск зон» или выделите иконку.'}
      </p>
    </div>
  );
}

export function TrackerView({
  activeServer,
  characters,
  allServerCharacters,
  deviceName,
  groups,
  timers,
  selectedCharId,
  displayTimezone,
  multiTracker,
  onSelectChar,
  onUpdateTracker,
  onSaveServerTrackerCharIds,
  onRemoveFromTracker,
  onEditCharacter,
  onAddCharacter,
  onAddGroup,
  onEditGroup,
  onDeleteGroup,
  onGoToCharacters,
  onNotify,
}: TrackerViewProps) {
  const chronicle = activeServer.chronicle === 'essence' ? 'essence' : 'main';
  const coinLabel = getCoinLabel(chronicle);
  const coinShortLabel = getCoinShortLabel(chronicle);
  const isEssence = chronicle === 'essence';

  const [selectedGroupId, setSelectedGroupId] = useState<string>('all');
  const [addCharsModalOpen, setAddCharsModalOpen] = useState(false);

  const activeGroup = useMemo(
    () => (selectedGroupId === 'all' ? null : groups.find((g) => g.id === selectedGroupId) ?? null),
    [groups, selectedGroupId],
  );

  const visibleCharacters = useMemo(() => {
    if (!activeGroup) return characters;
    const memberSet = new Set(activeGroup.characterIds);
    return characters.filter((c) => memberSet.has(c.id));
  }, [activeGroup, characters]);

  const groupSummaries = useMemo(() => {
    const charById = new Map(characters.map((c) => [c.id, c]));
    return groups.map((g) => {
      let memberCount = 0;
      let adena = 0;
      let coins = 0;
      for (const id of g.characterIds) {
        const ch = charById.get(id);
        if (!ch) continue;
        memberCount += 1;
        adena += ch.tracker?.adena ?? 0;
        coins += ch.tracker?.coins ?? 0;
      }
      return { group: g, memberCount, adena, coins };
    });
  }, [characters, groups]);

  const selectedChar =
    visibleCharacters.find((c) => c.id === selectedCharId) ??
    visibleCharacters[0] ??
    characters.find((c) => c.id === selectedCharId) ??
    characters[0] ??
    null;

  const [expPctDraft, setExpPctDraft] = useState('');
  const [expRawDraft, setExpRawDraft] = useState('');
  const [snapshotNote, setSnapshotNote] = useState('');

  const [newConsumableName, setNewConsumableName] = useState('');
  const [newConsumableCount, setNewConsumableCount] = useState('1');
  const [newConsumableThreshold, setNewConsumableThreshold] = useState('');
  const [newConsumableMode, setNewConsumableMode] = useState<ConsumableTrackingMode>('auto');
  const [newConsumableTimerId, setNewConsumableTimerId] = useState('');
  const [newConsumablePerCycle, setNewConsumablePerCycle] = useState('1');
  const [newConsumableTrackCooldown, setNewConsumableTrackCooldown] = useState(true);

  const [editingConsumableId, setEditingConsumableId] = useState<string | null>(null);
  const [editConsumableName, setEditConsumableName] = useState('');
  const [editConsumableCount, setEditConsumableCount] = useState('');
  const [editConsumableThreshold, setEditConsumableThreshold] = useState('');
  const [editConsumableMode, setEditConsumableMode] = useState<ConsumableTrackingMode>('auto');
  const [editConsumableTimerId, setEditConsumableTimerId] = useState('');
  const [editConsumablePerCycle, setEditConsumablePerCycle] = useState('1');
  const [editConsumableTrackCooldown, setEditConsumableTrackCooldown] = useState(false);

  const [scanningInventory, setScanningInventory] = useState(false);
  const [autoDetecting, setAutoDetecting] = useState(false);
  const [capturingFrame, setCapturingFrame] = useState(false);
  const [cropOpen, setCropOpen] = useState(false);
  const [cropFrameUrl, setCropFrameUrl] = useState<string | null>(null);
  const [intervalDraft, setIntervalDraft] = useState('5');

  const {
    desktopAvailable,
    desktopWindows,
    loadingWindows,
    refreshDesktopWindows,
  } = multiTracker;

  const selectedRuntime = selectedChar
    ? multiTracker.getCharRuntime(selectedChar.id)
    : EMPTY_CHAR_RUNTIME;
  const selectedWindowId = selectedRuntime.windowId;
  const browserStreamActive = selectedRuntime.browserStreamActive;
  const browserSourceName = selectedRuntime.browserSourceName;
  const liveActive = selectedRuntime.liveActive;
  const scanningNow = selectedRuntime.scanningNow;
  const pollCount = selectedRuntime.pollCount;
  const lastScanAtMs = selectedRuntime.lastScanAtMs;
  const lastReadFields = selectedRuntime.lastReadFields;
  const captureError = selectedRuntime.captureError;
  const unmatchedInvItems = selectedRuntime.unmatchedInvItems;
  const lastInventorySummary = selectedRuntime.lastInventorySummary;
  const slotRuntimeStatus = selectedRuntime.slotRuntimeStatus;

  const currentIntervalSec = Math.max(
    2,
    Math.min(300, Math.round(selectedChar?.tracker?.captureConfig?.intervalSec ?? 5)),
  );

  // Sync drafts when switching characters — NEVER stops active parallel polling!
  useEffect(() => {
    if (!selectedChar) return;
    const t = getOrCreateTracker(selectedChar);
    setExpPctDraft(t.expPercent.toFixed(2));
    setExpRawDraft(typeof t.expRaw === 'number' ? String(t.expRaw) : '');
    setEditingConsumableId(null);
  }, [selectedChar?.id, selectedChar?.tracker?.expPercent, selectedChar?.tracker?.expRaw]);

  useEffect(() => {
    setIntervalDraft(String(currentIntervalSec));
  }, [selectedChar?.id, currentIntervalSec]);

  const grabSelectedSnapshot = async (): Promise<string | null> => {
    if (!selectedChar) return null;
    setCapturingFrame(true);
    try {
      return await multiTracker.grabSnapshotDataUrl(selectedChar.id);
    } finally {
      setCapturingFrame(false);
    }
  };

  // KPI totals across visible characters (all on server or active group)
  const kpiScopeChars = activeGroup ? visibleCharacters : characters;
  const totalAdena = kpiScopeChars.reduce((sum, ch) => sum + (ch.tracker?.adena ?? 0), 0);
  const totalCoins = kpiScopeChars.reduce((sum, ch) => sum + (ch.tracker?.coins ?? 0), 0);
  const totalLowStock = kpiScopeChars.reduce((sum, ch) => sum + countLowStockItems(ch), 0);

  const trackedCharIds = characters.map((c) => c.id);
  const remainingRosterCount = Math.max(0, allServerCharacters.length - characters.length);

  if (characters.length === 0 || !selectedChar) {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-sm text-[#9BA6B8] max-w-2xl">
            Отслеживайте уровень, опыт, адену, {coinLabel.toLowerCase()}, расходные предметы и заряды по персонажам, добавленным на это устройство.
          </p>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium bg-[#131820] border border-[#232C3A] rounded text-[#CBD5E1]">
              <Monitor className="w-3.5 h-3.5 text-[#D4A14A]" />
              <span>{deviceName}</span>
            </span>
            <span className="inline-flex items-center px-2.5 py-1 text-[11px] font-medium bg-[#131820] border border-[#232C3A] rounded text-[#CBD5E1]">
              {CHRONICLE_LABELS[chronicle]} · {coinLabel}
            </span>
          </div>
        </div>

        {allServerCharacters.length === 0 ? (
          <div className="border border-dashed border-[#2A3546] rounded-lg bg-[#131820]/60 p-10 text-center">
            <p className="text-sm text-[#CBD5E1]">На этом сервере пока нет персонажей.</p>
            <p className="text-xs text-[#8C98AB] mt-1">
              Создайте персонажей во вкладке «Персонажи», а затем добавьте нужные окна в трекер этого устройства.
            </p>
            <button
              type="button"
              onClick={onAddCharacter}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Создать персонажа</span>
            </button>
          </div>
        ) : (
          <div className="border border-dashed border-[#2A3546] rounded-lg bg-[#131820]/60 p-10 text-center space-y-3">
            <div className="w-11 h-11 rounded-xl bg-[#1A212C] border border-[#D4A14A]/40 flex items-center justify-center mx-auto">
              <UserPlus className="w-5 h-5 text-[#E6B862]" />
            </div>
            <div className="space-y-1 max-w-lg mx-auto">
              <p className="text-sm font-medium text-[#F1F5F9]">
                В трекере на этом устройстве пока нет персонажей
              </p>
              <p className="text-xs text-[#8C98AB] leading-relaxed">
                Устройство: <strong className="text-[#CBD5E1]">{deviceName}</strong> · На сервере «{activeServer.name}» доступно персонажей: <strong className="font-mono text-[#E6B862]">{allServerCharacters.length}</strong>. Выберите из общего списка только тех, кого вы отслеживаете на этом ПК — выбор сохранится отдельно для этого устройства.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setAddCharsModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors"
              >
                <UserPlus className="w-4 h-4" />
                <span>Добавить из списка персонажей ({allServerCharacters.length})</span>
              </button>
              <button
                type="button"
                onClick={onGoToCharacters}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#161D28] hover:bg-[#1E2736] border border-[#2A3546] text-[#CBD5E1] rounded-md transition-colors"
              >
                <Users className="w-3.5 h-3.5 text-[#D4A14A]" />
                <span>К персонажам</span>
              </button>
            </div>
          </div>
        )}

        <TrackerAddCharactersModal
          open={addCharsModalOpen}
          activeServer={activeServer}
          deviceName={deviceName}
          allCharacters={allServerCharacters}
          groups={groups}
          trackedCharIds={trackedCharIds}
          onClose={() => setAddCharsModalOpen(false)}
          onSave={onSaveServerTrackerCharIds}
        />
      </div>
    );
  }

  const tracker = getOrCreateTracker(selectedChar);
  const combatType = getEffectiveCombatType(selectedChar);
  const showSoul = showsSoulshots(combatType);
  const showSpirit = showsSpiritshots(combatType);
  const latestSnapshot = tracker.history[0];
  const deltaFromLast = computeDelta(
    {
      level: selectedChar.level,
      expPercent: tracker.expPercent,
      adena: tracker.adena,
      coins: tracker.coins,
      soulshots: showSoul ? tracker.soulshots : null,
      spiritshots: showSpirit ? tracker.spiritshots : null,
    },
    latestSnapshot,
  );

  const patchTracker = (
    patch: Partial<CharacterTrackerState>,
    nextLevel?: number,
  ) => {
    const updated: CharacterTrackerState = {
      ...tracker,
      ...patch,
      updatedAtMs: Date.now(),
    };
    onUpdateTracker(selectedChar.id, updated, nextLevel);
  };

  const commitExpPercent = () => {
    const parsed = parseExpPercent(expPctDraft);
    if (parsed === null) {
      setExpPctDraft(tracker.expPercent.toFixed(2));
      return;
    }
    patchTracker({ expPercent: parsed });
    setExpPctDraft(parsed.toFixed(2));
  };

  const commitExpRaw = () => {
    const trimmed = expRawDraft.trim();
    if (!trimmed) {
      patchTracker({ expRaw: null });
      return;
    }
    const parsed = parseFlexibleNumber(trimmed, false);
    if (parsed !== null) {
      patchTracker({ expRaw: parsed });
      setExpRawDraft(String(parsed));
    }
  };

  const handleSetCombatType = (next: CharacterCombatType) => {
    patchTracker({ combatType: next });
  };

  const handleLevelChange = (next: number) => {
    const clamped = Math.max(1, Math.min(140, Math.round(next) || 1));
    patchTracker({}, clamped);
  };

  const handleRecordSnapshot = (e?: React.FormEvent) => {
    e?.preventDefault();
    const snap = createTrackerSnapshot(selectedChar, snapshotNote);
    patchTracker({
      history: [snap, ...tracker.history].slice(0, 50),
    });
    setSnapshotNote('');
    onNotify(
      'Срез записан',
      `${selectedChar.name} · Ур. ${snap.level} (${formatExpPercent(snap.expPercent)})`,
      'info',
    );
  };

  const handleDeleteSnapshot = (snapId: string) => {
    patchTracker({
      history: tracker.history.filter((s) => s.id !== snapId),
    });
  };

  const addConsumable = (
    nameInput: string,
    countInput: number,
    thresholdInput?: number,
    trackCooldownInput?: boolean,
  ) => {
    const cleanName = nameInput.trim().slice(0, 60);
    if (!cleanName) return;
    const existing = tracker.consumables.find(
      (item) => item.name.toLowerCase() === cleanName.toLowerCase(),
    );
    if (existing) {
      patchTracker({
        consumables: tracker.consumables.map((item) =>
          item.id === existing.id
            ? {
                ...item,
                count: Math.max(0, item.count + countInput),
                ...(typeof thresholdInput === 'number' && thresholdInput > 0
                  ? { lowThreshold: thresholdInput }
                  : {}),
                ...(trackCooldownInput === true ? { trackCooldown: true } : {}),
              }
            : item,
        ),
      });
    } else {
      const entry: CharacterConsumableEntry = {
        id: createId('cns'),
        name: cleanName,
        count: Math.max(0, Math.round(countInput)),
        ...(typeof thresholdInput === 'number' && thresholdInput > 0
          ? { lowThreshold: Math.round(thresholdInput) }
          : {}),
        ...(trackCooldownInput === true ? { trackCooldown: true } : {}),
      };
      patchTracker({
        consumables: [...tracker.consumables, entry],
      });
    }
  };

  const handleAddConsumableSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newConsumableName.trim().slice(0, 60);
    if (!cleanName) return;
    const count = parseFlexibleNumber(newConsumableCount, false) ?? 0;
    const threshold = newConsumableThreshold.trim()
      ? (parseFlexibleNumber(newConsumableThreshold, false) ?? undefined)
      : undefined;
    const perCycle = Math.max(
      1,
      Math.min(9999, Number.parseInt(newConsumablePerCycle, 10) || 1),
    );
    const linkedTimerId = newConsumableTimerId || undefined;
    const trackingMode = newConsumableMode !== 'auto' ? newConsumableMode : undefined;

    const existing = tracker.consumables.find(
      (item) => item.name.toLowerCase() === cleanName.toLowerCase(),
    );
    if (existing) {
      patchTracker({
        consumables: tracker.consumables.map((item) =>
          item.id === existing.id
            ? {
                ...item,
                count: Math.max(0, item.count + count),
                ...(typeof threshold === 'number' && threshold > 0 ? { lowThreshold: threshold } : {}),
                ...(trackingMode ? { trackingMode } : {}),
                ...(linkedTimerId ? { linkedTimerId, consumePerCycle: perCycle } : {}),
                ...(newConsumableTrackCooldown ? { trackCooldown: true } : {}),
              }
            : item,
        ),
      });
    } else {
      const entry: CharacterConsumableEntry = {
        id: createId('cns'),
        name: cleanName,
        count: Math.max(0, Math.round(count)),
        ...(typeof threshold === 'number' && threshold > 0 ? { lowThreshold: Math.round(threshold) } : {}),
        ...(trackingMode ? { trackingMode } : {}),
        ...(linkedTimerId ? { linkedTimerId, consumePerCycle: perCycle } : {}),
        ...(newConsumableTrackCooldown ? { trackCooldown: true } : {}),
      };
      patchTracker({
        consumables: [...tracker.consumables, entry],
      });
    }
    setNewConsumableName('');
    setNewConsumableCount('1');
    setNewConsumableThreshold('');
    setNewConsumableMode('auto');
    setNewConsumableTimerId('');
    setNewConsumablePerCycle('1');
    setNewConsumableTrackCooldown(true);
  };

  const handleUpdateConsumableCount = (id: string, nextCount: number) => {
    patchTracker({
      consumables: tracker.consumables.map((item) =>
        item.id === id ? { ...item, count: Math.max(0, Math.round(nextCount)) } : item,
      ),
    });
  };

  const handleStartEditConsumable = (item: CharacterConsumableEntry) => {
    setEditingConsumableId(item.id);
    setEditConsumableName(item.name);
    setEditConsumableCount(String(item.count));
    setEditConsumableThreshold(
      typeof item.lowThreshold === 'number' && item.lowThreshold > 0
        ? String(item.lowThreshold)
        : '',
    );
    setEditConsumableMode(item.trackingMode ?? 'auto');
    setEditConsumableTimerId(item.linkedTimerId ?? '');
    setEditConsumablePerCycle(String(item.consumePerCycle ?? 1));
    setEditConsumableTrackCooldown(Boolean(item.trackCooldown));
  };

  const handleSaveEditConsumable = () => {
    if (!editingConsumableId) return;
    const cleanName = editConsumableName.trim().slice(0, 60);
    if (!cleanName) return;
    const count = parseFlexibleNumber(editConsumableCount, false) ?? 0;
    const threshold = editConsumableThreshold.trim()
      ? (parseFlexibleNumber(editConsumableThreshold, false) ?? undefined)
      : undefined;
    const perCycle = Math.max(
      1,
      Math.min(9999, Number.parseInt(editConsumablePerCycle, 10) || 1),
    );
    const linkedTimerId = editConsumableTimerId || undefined;
    const trackingMode = editConsumableMode !== 'auto' ? editConsumableMode : undefined;

    patchTracker({
      consumables: tracker.consumables.map((item) =>
        item.id === editingConsumableId
          ? {
              id: item.id,
              name: cleanName,
              count: Math.max(0, count),
              ...(typeof threshold === 'number' && threshold > 0
                ? { lowThreshold: threshold }
                : {}),
              ...(trackingMode ? { trackingMode } : {}),
              ...(linkedTimerId ? { linkedTimerId, consumePerCycle: perCycle } : {}),
              ...(editConsumableTrackCooldown ? { trackCooldown: true } : {}),
              ...(item.lastSyncedAtMs ? { lastSyncedAtMs: item.lastSyncedAtMs } : {}),
              ...(item.lastSyncedSource ? { lastSyncedSource: item.lastSyncedSource } : {}),
            }
          : item,
      ),
    });
    setEditingConsumableId(null);
  };

  const handleDeleteConsumable = (id: string) => {
    const curCfg = tracker.captureConfig;
    let nextCfg: TrackerCaptureConfig | undefined = curCfg;
    if (curCfg?.consumableZones && id in curCfg.consumableZones) {
      const nextCz = { ...curCfg.consumableZones };
      delete nextCz[id];
      nextCfg = {
        ...curCfg,
        consumableZones: nextCz,
      };
    }
    patchTracker({
      consumables: tracker.consumables.filter((item) => item.id !== id),
      ...(nextCfg ? { captureConfig: nextCfg } : {}),
    });
  };

  const captureConfig: TrackerCaptureConfig = tracker.captureConfig ?? {
    intervalSec: 5,
    zones: {},
    consumableZones: {},
  };

  const updateCaptureConfig = (patch: Partial<TrackerCaptureConfig>) => {
    patchTracker({
      captureConfig: {
        ...captureConfig,
        ...patch,
      },
    });
  };

  const commitIntervalSec = (raw: number | string) => {
    const parsed = typeof raw === 'number' ? raw : Number.parseInt(raw.trim(), 10);
    if (!Number.isFinite(parsed)) {
      setIntervalDraft(String(currentIntervalSec));
      return;
    }
    const clamped = Math.max(2, Math.min(300, Math.round(parsed)));
    setIntervalDraft(String(clamped));
    updateCaptureConfig({ intervalSec: clamped });
  };

  const handleOpenCropModal = async () => {
    const frame = await grabSelectedSnapshot();
    if (!frame) return;
    setCropFrameUrl(frame);
    setCropOpen(true);
  };

  const handleRefreshCropFrame = async () => {
    const frame = await grabSelectedSnapshot();
    if (frame) setCropFrameUrl(frame);
  };

  const handleAutoDetectZones = async (frameOverride?: string) => {
    setAutoDetecting(true);
    multiTracker.setCharCaptureError(selectedChar.id, '');
    try {
      const frame = frameOverride || (await grabSelectedSnapshot());
      if (!frame) return null;
      const detected = await autoDetectTrackerZones(frame, {
        showSoulshots: showSoul,
        showSpiritshots: showSpirit,
        consumables: tracker.consumables,
      });
      if (detected.foundLabels.length === 0) {
        multiTracker.setCharCaptureError(
          selectedChar.id,
          'Автопоиск не нашёл знакомые элементы интерфейса. Убедитесь, что окно игры открыто и не перекрыто, или выделите зоны вручную.',
        );
        return null;
      }
      const nextZones: TrackerCaptureZones = {
        ...captureConfig.zones,
        ...detected.zones,
      };
      const nextConsumableZones: Record<string, NormalizedRect | null> = {
        ...(captureConfig.consumableZones ?? {}),
        ...detected.consumableZones,
      };
      const selectedWin = desktopWindows.find((w) => w.id === selectedWindowId);
      const sourceName = desktopAvailable
        ? selectedWin?.name || captureConfig.sourceName
        : browserSourceName || captureConfig.sourceName;
      updateCaptureConfig({
        ...(sourceName ? { sourceName } : {}),
        zones: nextZones,
        consumableZones: nextConsumableZones,
      });
      onNotify(
        `Автопоиск: найдено ${detected.foundLabels.length}`,
        detected.foundLabels.join(', '),
        'info',
      );
      return { zones: nextZones, consumableZones: nextConsumableZones };
    } catch {
      multiTracker.setCharCaptureError(selectedChar.id, 'Ошибка автопоиска зон на кадре экрана.');
      return null;
    } finally {
      setAutoDetecting(false);
    }
  };

  const handleSaveZones = (
    nextZones: TrackerCaptureZones,
    nextConsumableZones: Record<string, NormalizedRect | null>,
    nextInventoryRect: NormalizedRect | null,
  ) => {
    const selectedWin = desktopWindows.find((w) => w.id === selectedWindowId);
    const sourceName = desktopAvailable
      ? selectedWin?.name || captureConfig.sourceName
      : browserSourceName || captureConfig.sourceName;
    updateCaptureConfig({
      ...(sourceName ? { sourceName } : {}),
      zones: nextZones,
      consumableZones: nextConsumableZones,
      inventoryRect: nextInventoryRect,
    });
    setCropOpen(false);
    multiTracker.setCharCaptureError(selectedChar.id, '');
    const totalZones =
      Object.values(nextZones).filter(Boolean).length +
      Object.values(nextConsumableZones).filter(Boolean).length +
      (nextInventoryRect ? 1 : 0);
    onNotify(
      'Зоны сохранены',
      `${selectedChar.name} · настроено зон: ${totalZones}`,
      'info',
    );
  };

  const handleScanInventoryNow = async () => {
    if (!captureConfig.inventoryRect) {
      multiTracker.setCharCaptureError(
        selectedChar.id,
        'Сначала выделите зону «Инвентарь (список)» в разметке зон.',
      );
      return;
    }
    setScanningInventory(true);
    multiTracker.setCharCaptureError(selectedChar.id, '');
    try {
      const frame = await grabSelectedSnapshot();
      if (!frame) return;
      const scanned = await recognizeItemsWithIconsFromDataUrl(frame, captureConfig.inventoryRect);
      const { matchedUpdates, unmatchedItems } = matchInventoryItemsToConsumables(
        tracker.consumables,
        scanned,
      );
      const nowMs = Date.now();
      const matchedCount = Object.keys(matchedUpdates).length;
      if (matchedCount > 0) {
        patchTracker({
          consumables: tracker.consumables.map((item) => {
            const upd = matchedUpdates[item.id];
            if (!upd) return item;
            return {
              ...item,
              count: upd.count,
              lastSyncedAtMs: nowMs,
              lastSyncedSource: 'inventory' as const,
            };
          }),
        });
      }
      multiTracker.setCharInventoryFeedback(
        selectedChar.id,
        unmatchedItems.slice(0, 12),
        `Сверено: найдено ${scanned.length}, обновлено ${matchedCount}`,
      );
      onNotify(
        'Инвентарь проверен',
        `Найдено строк: ${scanned.length} · совпало с трекером: ${matchedCount}`,
        'info',
      );
    } catch {
      multiTracker.setCharCaptureError(
        selectedChar.id,
        'Не удалось распознать список предметов из зоны инвентаря.',
      );
    } finally {
      setScanningInventory(false);
    }
  };

  const configuredFieldList: { field: TrackerScanField; label: string }[] = [
    { field: 'level', label: 'Ур.' },
    { field: 'expPercent', label: 'Опыт %' },
    { field: 'adena', label: 'Адена' },
    { field: 'coins', label: coinShortLabel },
    ...(showSoul ? [{ field: 'soulshots' as const, label: 'Души' }] : []),
    ...(showSpirit ? [{ field: 'spiritshots' as const, label: 'Духа' }] : []),
  ];
  const configuredFieldCount = configuredFieldList.filter((item) =>
    Boolean(captureConfig.zones[item.field]),
  ).length;
  const configuredConsumableCount = tracker.consumables.filter((item) =>
    Boolean(captureConfig.consumableZones?.[item.id]),
  ).length;
  const hasInventoryZone = Boolean(captureConfig.inventoryRect);
  const totalConfiguredZones =
    configuredFieldCount + configuredConsumableCount + (hasInventoryZone ? 1 : 0);
  const sourceReady = desktopAvailable ? Boolean(selectedWindowId) : browserStreamActive;
  const activeSourceLabel = desktopAvailable
    ? desktopWindows.find((w) => w.id === selectedWindowId)?.name || ''
    : browserSourceName;

  const timerById = new Map(timers.map((t) => [t.id, t]));
  const availableLinkTimers = timers.filter(
    (t) => t.scope === 'global' || t.characterIds.includes(selectedChar.id),
  );

  const soulPresent = tracker.soulshots > 0;
  const spiritPresent = tracker.spiritshots > 0;

  return (
    <div className="space-y-6">
      {/* Header description & server chronicle summary */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <p className="text-sm text-[#9BA6B8]">
            Персонажи этого трекера сохранены за устройством <strong className="text-[#E6E9EF]">{deviceName}</strong> ({characters.length} из {allServerCharacters.length}). В полях сумм можно вводить сокращения вроде <span className="font-mono text-[#CBD5E1]">500к</span>, <span className="font-mono text-[#CBD5E1]">25кк</span>, <span className="font-mono text-[#CBD5E1]">1.5ккк</span>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setAddCharsModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap"
            title="Добавить или убрать персонажей из общего списка для этого устройства"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>
              {remainingRosterCount > 0
                ? `Добавить из списка (+${remainingRosterCount})`
                : 'Состав трекера'}
            </span>
          </button>
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border ${
              isEssence
                ? 'bg-[#12202A] border-[#264860] text-[#7DD3FC]'
                : 'bg-[#221D12] border-[#5D4921] text-[#E6B862]'
            }`}
          >
            <Coins className="w-3.5 h-3.5" />
            <span>
              {CHRONICLE_LABELS[chronicle]} · {coinLabel}
            </span>
          </span>
          <button
            type="button"
            onClick={onAddGroup}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#131820] hover:bg-[#1A212C] border border-[#263141] text-[#CBD5E1] hover:text-[#F1F5F9] rounded-md transition-colors whitespace-nowrap"
          >
            <FolderPlus className="w-3.5 h-3.5 text-[#D4A14A]" />
            <span>Создать группу</span>
          </button>
          <button
            type="button"
            onClick={onGoToCharacters}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#131820] hover:bg-[#1A212C] border border-[#263141] text-[#CBD5E1] hover:text-[#F1F5F9] rounded-md transition-colors whitespace-nowrap"
          >
            <Users className="w-3.5 h-3.5 text-[#D4A14A]" />
            <span>К персонажам</span>
          </button>
        </div>
      </div>

      {/* Character Groups & Resource Totals */}
      {groups.length > 0 && (
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#7E8B9E]">
              <Layers className="w-3.5 h-3.5 text-[#D4A14A]" />
              <span>Группы ({groups.length})</span>
            </div>
            {activeGroup && (
              <button
                type="button"
                onClick={() => setSelectedGroupId('all')}
                className="text-xs text-[#E6B862] hover:underline"
              >
                Показать всех персонажей
              </button>
            )}
          </div>
          <div className="flex gap-2.5 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => setSelectedGroupId('all')}
              className={`min-w-[180px] shrink-0 text-left rounded-lg border px-3.5 py-2.5 transition-colors space-y-1.5 ${
                !activeGroup
                  ? 'bg-[#19202B] border-[#D4A14A]'
                  : 'bg-[#131820] border-[#232C3A] hover:border-[#34445B]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F1F5F9]">
                  <span className="w-2 h-2 rounded-full bg-[#D4A14A]" />
                  <span>Все персонажи</span>
                </span>
                <span className="text-[10px] font-mono tabular-nums text-[#8C98AB]">
                  {characters.length}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                <span
                  className="text-[#E6B862]"
                  title={formatFullNumber(
                    characters.reduce((s, c) => s + (c.tracker?.adena ?? 0), 0),
                  )}
                >
                  {formatCompactNumber(
                    characters.reduce((s, c) => s + (c.tracker?.adena ?? 0), 0),
                  )}{' '}
                  ад.
                </span>
                <span
                  className={isEssence ? 'text-[#7DD3FC]' : 'text-[#F3CA7A]'}
                  title={formatFullNumber(
                    characters.reduce((s, c) => s + (c.tracker?.coins ?? 0), 0),
                  )}
                >
                  {formatCompactNumber(
                    characters.reduce((s, c) => s + (c.tracker?.coins ?? 0), 0),
                  )}{' '}
                  {coinShortLabel}
                </span>
              </div>
            </button>

            {groupSummaries.map(({ group, memberCount, adena, coins }) => {
              const isSelected = activeGroup?.id === group.id;
              return (
                <div
                  key={group.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    const nextId = selectedGroupId === group.id ? 'all' : group.id;
                    setSelectedGroupId(nextId);
                    if (nextId !== 'all') {
                      const firstMember = characters.find((c) =>
                        group.characterIds.includes(c.id),
                      );
                      if (firstMember && !group.characterIds.includes(selectedChar.id)) {
                        onSelectChar(firstMember.id);
                      }
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedGroupId((prev) => (prev === group.id ? 'all' : group.id));
                    }
                  }}
                  className={`min-w-[205px] shrink-0 text-left rounded-lg border px-3.5 py-2.5 transition-colors space-y-1.5 cursor-pointer ${
                    isSelected
                      ? 'bg-[#19202B] border-[#D4A14A]'
                      : 'bg-[#131820] border-[#232C3A] hover:border-[#34445B]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F1F5F9] min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: group.colorHex || '#D4A14A' }}
                      />
                      <span className="truncate max-w-[120px]">{group.name}</span>
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[10px] font-mono tabular-nums text-[#8C98AB]">
                        {memberCount}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onEditGroup(group);
                        }}
                        className="p-0.5 text-[#7E8B9E] hover:text-[#F1F5F9] rounded transition-colors"
                        title="Редактировать группу"
                        aria-label={`Редактировать группу ${group.name}`}
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (selectedGroupId === group.id) setSelectedGroupId('all');
                          onDeleteGroup(group.id);
                        }}
                        className="p-0.5 text-[#7E8B9E] hover:text-[#F87171] rounded transition-colors"
                        title="Удалить группу"
                        aria-label={`Удалить группу ${group.name}`}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                    <span className="text-[#E6B862]" title={formatFullNumber(adena)}>
                      {formatCompactNumber(adena)} ад.
                    </span>
                    <span
                      className={isEssence ? 'text-[#7DD3FC]' : 'text-[#F3CA7A]'}
                      title={formatFullNumber(coins)}
                    >
                      {formatCompactNumber(coins)} {coinShortLabel}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Server or Group totals KPI bar */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[#131820] border border-[#232C3A] rounded-lg px-4 py-3.5">
          <p className="text-[11px] text-[#7E8B9E] truncate">
            {activeGroup ? `Адена · ${activeGroup.name}` : 'Всего адены на сервере'}
          </p>
          <p
            className="mt-1 text-lg font-mono font-semibold tabular-nums text-[#E6B862] truncate"
            title={formatFullNumber(totalAdena)}
          >
            {formatCompactNumber(totalAdena)}
          </p>
        </div>
        <div className="bg-[#131820] border border-[#232C3A] rounded-lg px-4 py-3.5">
          <p className="text-[11px] text-[#7E8B9E] truncate">
            {activeGroup ? `${coinLabel} · ${activeGroup.name}` : `${coinLabel} (сумма)`}
          </p>
          <p
            className={`mt-1 text-lg font-mono font-semibold tabular-nums truncate ${
              isEssence ? 'text-[#7DD3FC]' : 'text-[#F3CA7A]'
            }`}
            title={formatFullNumber(totalCoins)}
          >
            {formatCompactNumber(totalCoins)}
          </p>
        </div>
        <div className="bg-[#131820] border border-[#232C3A] rounded-lg px-4 py-3.5">
          <p className="text-[11px] text-[#7E8B9E]">
            {activeGroup ? 'Персонажей в группе' : 'Персонажей в трекере'}
          </p>
          <p className="mt-1 text-lg font-mono font-semibold tabular-nums text-[#F1F5F9]">
            {kpiScopeChars.length}
          </p>
        </div>
        <div
          className={`bg-[#131820] border rounded-lg px-4 py-3.5 ${
            totalLowStock > 0 ? 'border-[#6B3A1B]' : 'border-[#232C3A]'
          }`}
        >
          <p className="text-[11px] text-[#7E8B9E]">Запас ниже порога</p>
          <p
            className={`mt-1 text-lg font-mono font-semibold tabular-nums flex items-center gap-1.5 ${
              totalLowStock > 0 ? 'text-[#FB923C]' : 'text-[#34D399]'
            }`}
          >
            {totalLowStock > 0 && <AlertTriangle className="w-4 h-4 shrink-0" />}
            <span>{totalLowStock}</span>
          </p>
        </div>
      </div>

      {/* Multi-Window Parallel Control & Live Monitor Bar */}
      {(() => {
        const monitorChars = activeGroup ? visibleCharacters : characters;
        const sourceReadyChars = monitorChars.filter((c) =>
          multiTracker.isCharSourceReady(c.id),
        );
        const readyChars = monitorChars.filter(
          (c) => multiTracker.isCharSourceReady(c.id) && multiTracker.hasConfiguredZones(c),
        );
        const activeOnServer = monitorChars.filter((c) => multiTracker.activeCharIds.has(c.id));
        const unstartedReadyCount = readyChars.filter(
          (c) => !multiTracker.activeCharIds.has(c.id),
        ).length;
        const autoDetectAllProgress = multiTracker.autoDetectAllProgress;

        if (
          monitorChars.length <= 1 &&
          multiTracker.activeCount === 0 &&
          sourceReadyChars.length === 0
        ) {
          return null;
        }

        const handleBatchAutoDetectAll = async () => {
          const orderedTargetIds = [
            ...sourceReadyChars
              .filter((c) => multiTracker.activeCharIds.has(c.id))
              .map((c) => c.id),
            ...sourceReadyChars
              .filter((c) => !multiTracker.activeCharIds.has(c.id))
              .map((c) => c.id),
          ];
          if (orderedTargetIds.length === 0) {
            onNotify(
              'Нет привязанных окон',
              'Сначала выберите окна игры для персонажей.',
              'info',
            );
            return;
          }
          const summary = await multiTracker.autoDetectZonesForChars(orderedTargetIds);
          if (summary.total === 0) return;
          if (summary.succeeded > 0) {
            onNotify(
              'Автопоиск зон завершён',
              `Настроено окон: ${summary.succeeded} из ${summary.total} · найдено зон: ${summary.totalZonesFound}`,
              'info',
            );
          } else {
            onNotify(
              'Автопоиск не нашёл зоны',
              'Проверьте, что окна игры открыты и не свёрнуты, затем попробуйте снова.',
              'expired',
            );
          }
        };

        return (
          <section className="bg-[#11161F] border border-[#243044] rounded-lg p-4 space-y-3.5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Layers
                  className={`w-4 h-4 shrink-0 ${
                    activeOnServer.length > 0 ? 'text-[#34D399]' : 'text-[#D4A14A]'
                  }`}
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-display font-semibold text-[#F1F5F9]">
                      Параллельный мониторинг окон
                    </h3>
                    <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded bg-[#0C0F14] border border-[#263141] text-[#CBD5E1]">
                      Активно: <strong className={activeOnServer.length > 0 ? 'text-[#34D399]' : 'text-[#9BA6B8]'}>{activeOnServer.length}</strong> / {monitorChars.length}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#7E8B9E]">
                    Привяжите к каждому персонажу своё окно игры, запустите массовый автопоиск зон и отслеживайте окна одновременно.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {desktopAvailable && (
                  <button
                    type="button"
                    onClick={() => void refreshDesktopWindows()}
                    disabled={loadingWindows || Boolean(autoDetectAllProgress)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#CBD5E1] rounded-md transition-colors disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingWindows ? 'animate-spin' : ''}`} />
                    <span>Обновить окна</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={
                    sourceReadyChars.length === 0 ||
                    Boolean(autoDetectAllProgress) ||
                    autoDetecting
                  }
                  onClick={() => void handleBatchAutoDetectAll()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#221D12] hover:bg-[#2E2718] border border-[#6E5626] text-[#E6B862] disabled:opacity-40 rounded-md transition-colors whitespace-nowrap"
                  title={
                    autoDetectAllProgress
                      ? `Автопоиск: ${autoDetectAllProgress.currentCharName} (${autoDetectAllProgress.current}/${autoDetectAllProgress.total})`
                      : 'Автоматически найти зоны уровня, опыта, адены, монет и зарядов сразу на всех отслеживаемых и привязанных окнах'
                  }
                >
                  {autoDetectAllProgress ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {autoDetectAllProgress
                      ? `Автопоиск ${autoDetectAllProgress.current}/${autoDetectAllProgress.total}…`
                      : `Автопоиск всех окон (${sourceReadyChars.length})`}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={
                    readyChars.length === 0 ||
                    unstartedReadyCount === 0 ||
                    Boolean(autoDetectAllProgress)
                  }
                  onClick={() => {
                    const res = multiTracker.startAllReady(monitorChars.map((c) => c.id));
                    if (res.started > 0) {
                      onNotify(
                        'Параллельный трекер запущен',
                        `Активных окон: ${res.started}${res.skipped > 0 ? ` · пропущено (не настроены): ${res.skipped}` : ''}`,
                        'info',
                      );
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] disabled:opacity-40 rounded-md transition-colors whitespace-nowrap"
                  title="Запустить live-опрос сразу для всех персонажей с выбранным окном и размеченными зонами"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>
                    Старт все готовые ({readyChars.length})
                  </span>
                </button>

                {multiTracker.activeCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      multiTracker.stopAllLive();
                      onNotify('Мониторинг остановлен', 'Все параллельные окна остановлены', 'info');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#2B171A] hover:bg-[#3A1E23] border border-[#5B252B] text-[#FCA5A5] rounded-md transition-colors whitespace-nowrap"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    <span>Стоп все ({multiTracker.activeCount})</span>
                  </button>
                )}
              </div>
            </div>

            {activeOnServer.length > 0 && (
              <div className="border border-[#1E2633] rounded-md overflow-x-auto bg-[#0C0F14]/70">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#1E2633] text-[10px] uppercase tracking-wider text-[#6F7E94]">
                      <th className="py-2 px-3">Персонаж / Окно</th>
                      <th className="py-2 px-2.5">Ур. · Опыт</th>
                      <th className="py-2 px-2.5 text-right">Адена</th>
                      <th className="py-2 px-2.5 text-right">{coinShortLabel}</th>
                      <th className="py-2 px-2.5 text-center">Заряды</th>
                      <th className="py-2 px-2.5 text-right">Опрос</th>
                      <th className="py-2 px-2.5 text-right w-16"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1A2230]">
                    {activeOnServer.map((ch) => {
                      const rt = multiTracker.getCharRuntime(ch.id);
                      const tr = getOrCreateTracker(ch);
                      const ct = getEffectiveCombatType(ch);
                      const winLabel = desktopAvailable
                        ? desktopWindows.find((w) => w.id === rt.windowId)?.name ||
                          tr.captureConfig?.sourceName ||
                          'Окно'
                        : rt.browserSourceName || 'Экран';
                      const isSel = ch.id === selectedChar.id;
                      const needSoul = showsSoulshots(ct);
                      const needSpirit = showsSpiritshots(ct);

                      return (
                        <tr
                          key={ch.id}
                          onClick={() => onSelectChar(ch.id)}
                          className={`cursor-pointer transition-colors ${
                            isSel ? 'bg-[#192130]' : 'hover:bg-[#141B26]'
                          }`}
                        >
                          <td className="py-2 px-3">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`w-2 h-2 rounded-full shrink-0 ${
                                  rt.scanningNow
                                    ? 'bg-[#E6B862] animate-ping'
                                    : 'bg-[#34D399] animate-pulse'
                                }`}
                              />
                              <span className="font-semibold text-[#F1F5F9] truncate max-w-[140px]">
                                {ch.name}
                              </span>
                              <span
                                className="text-[11px] text-[#6F7E94] truncate max-w-[180px] hidden sm:inline"
                                title={winLabel}
                              >
                                · {winLabel}
                              </span>
                            </div>
                          </td>
                          <td className="py-2 px-2.5 font-mono tabular-nums text-[#E6E9EF] whitespace-nowrap">
                            {ch.level} · <span className="text-[#E6B862]">{formatExpPercent(tr.expPercent)}</span>
                          </td>
                          <td
                            className="py-2 px-2.5 text-right font-mono tabular-nums text-[#E6B862] whitespace-nowrap"
                            title={formatFullNumber(tr.adena)}
                          >
                            {formatCompactNumber(tr.adena)}
                          </td>
                          <td
                            className={`py-2 px-2.5 text-right font-mono tabular-nums whitespace-nowrap ${
                              isEssence ? 'text-[#7DD3FC]' : 'text-[#F3CA7A]'
                            }`}
                            title={formatFullNumber(tr.coins)}
                          >
                            {formatCompactNumber(tr.coins)}
                          </td>
                          <td className="py-2 px-2.5 text-center whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5 text-[11px]">
                              {needSoul && (
                                <span
                                  className={
                                    tr.soulshots > 0 ? 'text-[#34D399]' : 'text-[#F87171] font-semibold'
                                  }
                                >
                                  Души: {tr.soulshots > 0 ? 'Есть' : 'Нет'}
                                </span>
                              )}
                              {needSpirit && (
                                <span
                                  className={
                                    tr.spiritshots > 0 ? 'text-[#34D399]' : 'text-[#F87171] font-semibold'
                                  }
                                >
                                  Духи: {tr.spiritshots > 0 ? 'Есть' : 'Нет'}
                                </span>
                              )}
                            </span>
                          </td>
                          <td className="py-2 px-2.5 text-right font-mono tabular-nums text-[11px] text-[#8C98AB] whitespace-nowrap">
                            {rt.scanningNow ? (
                              <span className="text-[#E6B862]">Чтение…</span>
                            ) : rt.captureError ? (
                              <span
                                className="text-[#F87171]"
                                title={rt.captureError}
                              >
                                Ошибка
                              </span>
                            ) : rt.lastScanAtMs ? (
                              `#${rt.pollCount} · ${formatDateTimeInTz(rt.lastScanAtMs, displayTimezone).slice(-8)}`
                            ) : (
                              'Ожидание'
                            )}
                          </td>
                          <td className="py-2 px-2.5 text-right">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                multiTracker.stopCharLive(ch.id);
                              }}
                              className="px-2 py-1 text-[10px] font-semibold bg-[#2B171A] hover:bg-[#3A1E23] border border-[#5B252B] text-[#FCA5A5] rounded transition-colors"
                              title={`Остановить опрос окна «${ch.name}»`}
                            >
                              Стоп
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      })()}

      {/* Character Selector Strip */}
      {activeGroup && visibleCharacters.length === 0 ? (
        <div className="border border-dashed border-[#2A3546] rounded-lg bg-[#131820]/60 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-[#CBD5E1]">
            В группе «{activeGroup.name}» пока нет персонажей.
          </p>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onEditGroup(activeGroup)}
              className="px-3 py-1.5 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors"
            >
              Изменить состав
            </button>
            <button
              type="button"
              onClick={() => setSelectedGroupId('all')}
              className="px-3 py-1.5 text-xs font-medium text-[#CBD5E1] bg-[#161D28] hover:bg-[#1E2736] border border-[#2A3546] rounded-md transition-colors"
            >
              Показать всех
            </button>
          </div>
        </div>
      ) : (
      <div className="flex gap-2.5 overflow-x-auto pb-1">
        {(activeGroup ? visibleCharacters : characters).map((ch) => {
          const isSelected = ch.id === selectedChar.id;
          const chTracker = ch.tracker;
          const chLow = countLowStockItems(ch);
          const chRt = multiTracker.getCharRuntime(ch.id);
          const chReady =
            multiTracker.isCharSourceReady(ch.id) && multiTracker.hasConfiguredZones(ch);
          const chWindowLabel = desktopAvailable
            ? desktopWindows.find((w) => w.id === chRt.windowId)?.name ||
              chTracker?.captureConfig?.sourceName ||
              ''
            : chRt.browserSourceName || chTracker?.captureConfig?.sourceName || '';

          return (
            <div
              key={ch.id}
              onClick={() => onSelectChar(ch.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectChar(ch.id);
                }
              }}
              className={`min-w-[220px] max-w-[265px] shrink-0 text-left px-3.5 py-3 rounded-lg border transition-colors flex items-center gap-3 cursor-pointer ${
                isSelected
                  ? 'bg-[#1A212C] border-[#D4A14A]'
                  : chRt.liveActive
                    ? 'bg-[#121D1A] border-[#25453A] hover:border-[#34D399]'
                    : 'bg-[#131820] border-[#232C3A] hover:border-[#334155]'
              }`}
            >
              <CharacterEmblem character={ch} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-sm font-medium text-[#F1F5F9] truncate">
                    {ch.name}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {chRt.liveActive && (
                      <span
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono font-semibold bg-[#172420] border border-[#25453A] text-[#34D399]"
                        title="Идёт параллельный live-опрос этого окна"
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-[#34D399] animate-pulse" />
                        LIVE
                      </span>
                    )}
                    {chLow > 0 && (
                      <span
                        className="w-2 h-2 rounded-full bg-[#FB923C] shrink-0"
                        title={`Мало запасов: ${chLow}`}
                      />
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (chRt.liveActive) {
                          multiTracker.stopCharLive(ch.id);
                        } else {
                          const ok = multiTracker.startCharLive(ch.id);
                          if (!ok) {
                            onSelectChar(ch.id);
                          }
                        }
                      }}
                      className={`p-1 rounded border transition-colors ${
                        chRt.liveActive
                          ? 'bg-[#2B171A] border-[#5B252B] text-[#FCA5A5] hover:bg-[#3A1E23]'
                          : chReady
                            ? 'bg-[#172420] border-[#25453A] text-[#34D399] hover:bg-[#1E312B]'
                            : 'bg-[#0C0F14] border-[#232C3A] text-[#64748B] hover:text-[#CBD5E1]'
                      }`}
                      title={
                        chRt.liveActive
                          ? `Остановить live-опрос «${ch.name}»`
                          : chReady
                            ? `Запустить live-опрос «${ch.name}»`
                            : 'Выберите окно и настройте зоны для запуска'
                      }
                      aria-label={chRt.liveActive ? `Стоп ${ch.name}` : `Старт ${ch.name}`}
                    >
                      {chRt.liveActive ? (
                        <Square className="w-2.5 h-2.5 fill-current" />
                      ) : (
                        <Play className="w-2.5 h-2.5 fill-current" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveFromTracker(ch.id);
                      }}
                      className="p-1 rounded text-[#64748B] hover:text-[#FCA5A5] hover:bg-[#2B171A] transition-colors"
                      title={`Убрать «${ch.name}» из трекера на этом устройстве (персонаж останется в общем списке)`}
                      aria-label={`Убрать ${ch.name} из трекера`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[#8C98AB] mt-0.5">
                  <span>Ур. {ch.level}</span>
                  <span>{formatExpPercent(chTracker?.expPercent ?? 0)}</span>
                </div>
                {chWindowLabel && (
                  <div
                    className="text-[10px] text-[#6F7E94] truncate mt-0.5"
                    title={chWindowLabel}
                  >
                    {chWindowLabel}
                  </div>
                )}
                <div className="w-full h-1 bg-[#0C0F14] rounded-full overflow-hidden mt-1.5">
                  <div
                    className="h-full bg-[#D4A14A] transition-all"
                    style={{
                      width: `${Math.max(0, Math.min(100, chTracker?.expPercent ?? 0))}%`,
                    }}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>
      )}

      {/* Selected Character Header & Combat Type & Snapshot Trigger */}
      <section className="bg-[#131820] border border-[#232C3A] rounded-lg p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <CharacterEmblem character={selectedChar} size="lg" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-display font-semibold text-[#F1F5F9] truncate">
                {selectedChar.name}
              </h2>
              <button
                type="button"
                onClick={() => onEditCharacter(selectedChar)}
                className="p-1 text-[#7E8B9E] hover:text-[#E6B862] hover:bg-[#1E2633] rounded transition-colors"
                title="Открыть настройки персонажа"
                aria-label="Редактировать персонажа"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onRemoveFromTracker(selectedChar.id)}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-[#8C98AB] hover:text-[#FCA5A5] bg-[#0C0F14] hover:bg-[#2B171A] border border-[#232C3A] hover:border-[#5B252B] rounded transition-colors"
                title="Убрать персонажа из трекера этого устройства (из общего списка он не удалится)"
              >
                <X className="w-3 h-3" />
                <span>Убрать из трекера</span>
              </button>
            </div>
            <p className="text-xs text-[#8C98AB] truncate">
              {selectedChar.charClass || 'Класс не указан'} · {selectedChar.server || activeServer.name}
            </p>
            <p className="text-[11px] font-mono tabular-nums text-[#6F7E94] mt-0.5">
              Обновлено: {formatDateTimeInTz(tracker.updatedAtMs, displayTimezone)}
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          {/* Combat Type Selector (determines Soulshots vs Spiritshots) */}
          <div
            className="inline-flex items-center p-0.5 bg-[#0C0F14] border border-[#232C3A] rounded-md"
            role="group"
            aria-label="Тип класса для отображения зарядов"
          >
            {(['physical', 'magic', 'hybrid'] as CharacterCombatType[]).map((ct) => {
              const active = combatType === ct;
              return (
                <button
                  key={ct}
                  type="button"
                  onClick={() => handleSetCombatType(ct)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#1F2735] text-[#E6B862]'
                      : 'text-[#8C98AB] hover:text-[#E6E9EF]'
                  }`}
                >
                  {ct === 'physical' && <Swords className="w-3.5 h-3.5" />}
                  {ct === 'magic' && <Wand2 className="w-3.5 h-3.5" />}
                  {ct === 'hybrid' && <Sparkles className="w-3.5 h-3.5" />}
                  <span>{COMBAT_TYPE_LABELS[ct]}</span>
                </button>
              );
            })}
          </div>

          <form onSubmit={handleRecordSnapshot} className="flex items-center gap-2">
            <input
              type="text"
              value={snapshotNote}
              onChange={(e) => setSnapshotNote(e.target.value)}
              placeholder="Комментарий к срезу"
              maxLength={140}
              className="w-40 sm:w-44 px-3 py-1.5 text-xs bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A]"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap shrink-0"
              title="Сохранить текущие показатели в историю для сравнения прогресса"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Записать срез</span>
            </button>
          </form>
        </div>
      </section>

      {/* Live Screen Capture & Configurable Polling Panel */}
      <section
        className={`bg-[#131820] border rounded-lg p-5 space-y-4 transition-colors ${
          liveActive ? 'border-[#D4A14A]/70' : 'border-[#232C3A]'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <ScanLine
              className={`w-4 h-4 shrink-0 ${
                liveActive ? 'text-[#34D399]' : 'text-[#D4A14A]'
              }`}
            />
            <div className="min-w-0">
              <h3 className="text-sm font-display font-semibold text-[#F1F5F9]">
                Чтение с экрана в реальном времени
              </h3>
              <p className="text-[11px] text-[#7E8B9E]">
                OCR читает только отмеченные числовые зоны и обновляет показатели «{selectedChar.name}» по расписанию.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleAutoDetectZones()}
              disabled={!sourceReady || capturingFrame || autoDetecting}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#221D12] hover:bg-[#2E2615] border border-[#6E5626] text-[#F3CA7A] rounded-md transition-colors disabled:opacity-40 whitespace-nowrap"
              title="Автоматически найти Уровень, % опыта, Адену, Монеты, Заряды Души/Духа и известные расходники на кадре игры"
            >
              <Sparkles className={`w-3.5 h-3.5 ${autoDetecting ? 'animate-pulse' : ''}`} />
              <span>{autoDetecting ? 'Поиск зон...' : 'Автопоиск зон'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleOpenCropModal()}
              disabled={!sourceReady || capturingFrame || autoDetecting}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#CBD5E1] hover:text-[#F1F5F9] rounded-md transition-colors disabled:opacity-40 whitespace-nowrap"
            >
              <Crop className="w-3.5 h-3.5 text-[#D4A14A]" />
              <span>{capturingFrame ? 'Снимок...' : 'Настроить зоны'}</span>
            </button>

            <button
              type="button"
              onClick={() => void multiTracker.scanCharNow(selectedChar.id)}
              disabled={!sourceReady || totalConfiguredZones === 0 || scanningNow}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#CBD5E1] hover:text-[#F1F5F9] rounded-md transition-colors disabled:opacity-40 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanningNow ? 'animate-spin' : ''}`} />
              <span>Считать сейчас</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (liveActive) {
                  multiTracker.stopCharLive(selectedChar.id);
                  return;
                }
                multiTracker.startCharLive(selectedChar.id);
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                liveActive
                  ? 'bg-[#2B171A] hover:bg-[#3A1E23] border border-[#5B252B] text-[#FCA5A5]'
                  : 'bg-[#D4A14A] hover:bg-[#E2B361] text-[#111317]'
              }`}
            >
              {liveActive ? (
                <>
                  <Square className="w-3 h-3 fill-current" />
                  <span>Стоп</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Старт live</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Source & Polling Frequency Row */}
        <div className="grid grid-cols-1 xl:grid-cols-[1fr_auto] gap-3 pt-3 border-t border-[#1E2633]">
          {/* Source picker */}
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <Monitor className="w-3.5 h-3.5 text-[#7E8B9E] shrink-0" />
            {desktopAvailable ? (
              <>
                <select
                  value={selectedWindowId}
                  onChange={(e) => {
                    multiTracker.setCharWindowId(selectedChar.id, e.target.value);
                  }}
                  className="flex-1 min-w-[200px] max-w-md px-3 py-1.5 text-xs bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
                >
                  <option value="">— Выберите окно для «{selectedChar.name}» —</option>
                  {desktopWindows.map((w) => {
                    const ownerChar = characters.find(
                      (c) =>
                        c.id !== selectedChar.id &&
                        multiTracker.getCharRuntime(c.id).windowId === w.id,
                    );
                    return (
                      <option key={w.id} value={w.id}>
                        {w.kind === 'screen' ? 'Экран: ' : ''}
                        {w.name}
                        {ownerChar ? ` [привязано: ${ownerChar.name}]` : ''}
                      </option>
                    );
                  })}
                </select>
                <button
                  type="button"
                  onClick={() => void refreshDesktopWindows()}
                  disabled={loadingWindows}
                  className="px-2.5 py-1.5 text-xs bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#CBD5E1] rounded-md transition-colors disabled:opacity-50"
                  title="Обновить список окон"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingWindows ? 'animate-spin' : ''}`} />
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void multiTracker.connectBrowserScreen(selectedChar.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#0C0F14] hover:bg-[#1A212C] border border-[#283344] text-[#E6E9EF] rounded-md transition-colors whitespace-nowrap"
                >
                  <Monitor className="w-3.5 h-3.5 text-[#D4A14A]" />
                  <span>{browserStreamActive ? 'Сменить окно / экран' : 'Выбрать окно / экран'}</span>
                </button>
                {browserStreamActive ? (
                  <>
                    <span className="text-xs text-[#34D399] truncate max-w-[260px]" title={browserSourceName}>
                      Подключено: {browserSourceName}
                    </span>
                    <button
                      type="button"
                      onClick={() => multiTracker.disconnectBrowserScreen(selectedChar.id)}
                      className="text-[11px] text-[#F87171] hover:text-[#FCA5A5] transition-colors whitespace-nowrap"
                    >
                      Отключить
                    </button>
                  </>
                ) : (
                  <span className="text-[11px] text-[#6F7E94]">
                    {captureConfig.sourceName
                      ? `Ранее использовалось: ${captureConfig.sourceName}`
                      : 'Можно подключить отдельное окно игры для каждого персонажа'}
                  </span>
                )}
              </>
            )}
          </div>

          {/* Polling Interval Controls */}
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <span className="text-[11px] text-[#7E8B9E] mr-1">Частота опроса:</span>
            {[2, 5, 10, 15, 30, 60].map((sec) => {
              const active = currentIntervalSec === sec;
              return (
                <button
                  key={sec}
                  type="button"
                  onClick={() => commitIntervalSec(sec)}
                  className={`px-2 py-1 text-[11px] font-mono tabular-nums rounded border transition-colors ${
                    active
                      ? 'bg-[#221D12] border-[#D4A14A] text-[#E6B862]'
                      : 'bg-[#0C0F14] border-[#232C3A] text-[#8C98AB] hover:text-[#E6E9EF]'
                  }`}
                >
                  {sec} с
                </button>
              );
            })}
            <div className="inline-flex items-center gap-1 ml-1">
              <input
                type="number"
                min={2}
                max={300}
                value={intervalDraft}
                onChange={(e) => setIntervalDraft(e.target.value)}
                onBlur={() => commitIntervalSec(intervalDraft)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitIntervalSec(intervalDraft);
                  }
                }}
                aria-label="Интервал опроса в секундах"
                className="w-14 px-2 py-1 text-[11px] font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A] text-right"
              />
              <span className="text-[11px] text-[#6F7E94]">сек</span>
            </div>
          </div>
        </div>

        {/* Zone status chips & feedback */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {configuredFieldList.map(({ field, label }) => {
              const configured = Boolean(captureConfig.zones[field]);
              return (
                <span
                  key={field}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded border ${
                    configured
                      ? 'bg-[#172420]/70 border-[#25453A] text-[#6EE7B7]'
                      : 'bg-[#0C0F14] border-[#232C3A] text-[#6F7E94]'
                  }`}
                >
                  {configured && <Check className="w-3 h-3 shrink-0" />}
                  <span>{label}</span>
                </span>
              );
            })}
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded border ${
                configuredConsumableCount > 0
                  ? 'bg-[#172420]/70 border-[#25453A] text-[#6EE7B7]'
                  : 'bg-[#0C0F14] border-[#232C3A] text-[#6F7E94]'
              }`}
            >
              Слоты: {configuredConsumableCount}/{tracker.consumables.length}
            </span>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded border ${
                hasInventoryZone
                  ? 'bg-[#172420]/70 border-[#25453A] text-[#6EE7B7]'
                  : 'bg-[#0C0F14] border-[#232C3A] text-[#6F7E94]'
              }`}
            >
              {hasInventoryZone && <Check className="w-3 h-3 shrink-0" />}
              <span>Инвентарь</span>
            </span>
            {hasInventoryZone && (
              <label className="inline-flex items-center gap-1.5 ml-1 text-[11px] text-[#9BA6B8] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={Boolean(captureConfig.syncInventoryOnPoll)}
                  onChange={(e) =>
                    updateCaptureConfig({ syncInventoryOnPoll: e.target.checked })
                  }
                  className="accent-[#D4A14A]"
                />
                <span>Сверять при опросе</span>
              </label>
            )}
          </div>

          <div className="text-[11px] font-mono tabular-nums text-[#8C98AB] shrink-0">
            {scanningNow
              ? 'Распознавание...'
              : lastScanAtMs
                ? `Опрос #${pollCount} · считано ${lastReadFields} · ${formatDateTimeInTz(lastScanAtMs, displayTimezone)}`
                : totalConfiguredZones === 0
                  ? 'Зоны ещё не размечены'
                  : `Готово зон: ${totalConfiguredZones}`}
          </div>
        </div>

        {captureError && (
          <div className="px-3 py-2 text-xs text-[#FCA5A5] bg-[#2B171A] border border-[#5B252B] rounded-md">
            {captureError}
          </div>
        )}
      </section>

      {/* Level & Experience Card */}
      <section className="bg-[#131820] border border-[#232C3A] rounded-lg p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div>
              <span className="block text-[11px] text-[#7E8B9E] mb-1">Уровень</span>
              <div className="inline-flex items-center bg-[#0C0F14] border border-[#283344] rounded-md overflow-hidden">
                <button
                  type="button"
                  onClick={() => handleLevelChange(selectedChar.level - 1)}
                  className="px-2.5 py-2 text-[#9BA6B8] hover:text-[#F1F5F9] hover:bg-[#1A212C] transition-colors"
                  aria-label="Уменьшить уровень"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <input
                  type="number"
                  min={1}
                  max={140}
                  value={selectedChar.level}
                  onChange={(e) => handleLevelChange(Number(e.target.value))}
                  className="w-16 text-center py-1.5 text-lg font-mono font-semibold tabular-nums bg-transparent text-[#F1F5F9] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => handleLevelChange(selectedChar.level + 1)}
                  className="px-2.5 py-2 text-[#9BA6B8] hover:text-[#F1F5F9] hover:bg-[#1A212C] transition-colors"
                  aria-label="Увеличить уровень"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div>
              <span className="block text-[11px] text-[#7E8B9E] mb-1">Текущий опыт</span>
              <div className="flex items-center gap-2">
                <span className="text-2xl font-mono font-semibold tabular-nums text-[#E6B862]">
                  {formatExpPercent(tracker.expPercent)}
                </span>
                {deltaFromLast && (
                  <>
                    <DeltaPill value={deltaFromLast.level} suffix=" ур." />
                    <DeltaPill value={deltaFromLast.expPercent} suffix="%" />
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-[#7E8B9E]">% опыта</span>
              <input
                type="text"
                value={expPctDraft}
                onChange={(e) => setExpPctDraft(e.target.value)}
                onBlur={commitExpPercent}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitExpPercent();
                  }
                }}
                className="w-20 px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A] text-right"
              />
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-[#7E8B9E]">Опыт (число)</span>
              <input
                type="text"
                value={expRawDraft}
                onChange={(e) => setExpRawDraft(e.target.value)}
                onBlur={commitExpRaw}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitExpRaw();
                  }
                }}
                placeholder="необязательно"
                className="w-32 px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded text-[#F1F5F9] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A] text-right"
              />
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <div className="w-full h-3 bg-[#0C0F14] border border-[#1E2633] rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-[#9E742E] via-[#D4A14A] to-[#F3CA7A] transition-all duration-300"
              style={{ width: `${Math.max(0, Math.min(100, tracker.expPercent))}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-mono tabular-nums text-[#6F7E94]">
              {typeof tracker.expRaw === 'number'
                ? `Значение XP: ${formatFullNumber(tracker.expRaw)}`
                : 'Укажите процент опыта или точное число XP'}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {[-5, -1, 1, 5, 10].map((step) => (
                <button
                  key={step}
                  type="button"
                  onClick={() => {
                    const rawNext = Number((tracker.expPercent + step).toFixed(2));
                    if (rawNext >= 100) {
                      patchTracker({ expPercent: Number((rawNext - 100).toFixed(2)) }, selectedChar.level + 1);
                    } else {
                      patchTracker({ expPercent: Math.max(0, rawNext) });
                    }
                  }}
                  className="px-2 py-0.5 text-[11px] font-mono tabular-nums bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#CBD5E1] rounded transition-colors"
                >
                  {step > 0 ? `+${step}%` : `${step}%`}
                </button>
              ))}
              <button
                type="button"
                onClick={() => patchTracker({ expPercent: 0 })}
                className="px-2 py-0.5 text-[11px] font-mono tabular-nums bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#9BA6B8] hover:text-[#F1F5F9] rounded transition-colors"
              >
                0%
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Currencies: Adena + Chronicle Coins */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <NumericEditCard
          title="Адена"
          icon={<Coins className="w-4 h-4 text-[#D4A14A] shrink-0" />}
          accentClass="text-[#E6B862]"
          value={tracker.adena}
          delta={deltaFromLast ? deltaFromLast.adena : null}
          quickSteps={[-10_000_000, -1_000_000, 1_000_000, 10_000_000, 100_000_000]}
          placeholder="Сумма (напр. 1.2ккк)"
          onChangeValue={(next) => patchTracker({ adena: next })}
        />

        <NumericEditCard
          title={coinLabel}
          icon={
            <Coins
              className={`w-4 h-4 shrink-0 ${
                isEssence ? 'text-[#38BDF8]' : 'text-[#F3CA7A]'
              }`}
            />
          }
          accentClass={isEssence ? 'text-[#7DD3FC]' : 'text-[#F3CA7A]'}
          value={tracker.coins}
          delta={deltaFromLast ? deltaFromLast.coins : null}
          quickSteps={isEssence ? [-1000, -100, 100, 1000, 5000] : [-100, -10, 10, 100, 500]}
          placeholder="Количество монет"
          badge={
            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#0C0F14] border border-[#232C3A] text-[#8C98AB]">
              {isEssence ? 'Essence' : 'Main'}
            </span>
          }
          onChangeValue={(next) => patchTracker({ coins: next })}
        />
      </div>

      {/* Shots: Soulshots (physical) / Spiritshots (magic) / both (hybrid) — presence only */}
      <div className={`grid grid-cols-1 ${showSoul && showSpirit ? 'lg:grid-cols-2' : ''} gap-4`}>
        {showSoul && (
          <ShotPresenceCard
            title="Заряды души (физ. классы)"
            icon={<Swords className="w-4 h-4 text-[#FB923C] shrink-0" />}
            present={soulPresent}
            hasZone={Boolean(captureConfig.zones.soulshots)}
            onToggle={(nextPresent) => {
              multiTracker.clearCharShotStreak(selectedChar.id, 'soulshots');
              patchTracker({
                soulshots: nextPresent ? Math.max(1, tracker.soulshots || 1) : 0,
              });
            }}
          />
        )}

        {showSpirit && (
          <ShotPresenceCard
            title="Заряды духа (маг. классы)"
            icon={<Wand2 className="w-4 h-4 text-[#5B8DEF] shrink-0" />}
            present={spiritPresent}
            hasZone={Boolean(captureConfig.zones.spiritshots)}
            onToggle={(nextPresent) => {
              multiTracker.clearCharShotStreak(selectedChar.id, 'spiritshots');
              patchTracker({
                spiritshots: nextPresent ? Math.max(1, tracker.spiritshots || 1) : 0,
              });
            }}
          />
        )}
      </div>

      {/* Consumables */}
      <section className="bg-[#131820] border border-[#232C3A] rounded-lg p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <FlaskConical className="w-4 h-4 text-[#34D399] shrink-0" />
            <h3 className="text-sm font-display font-semibold text-[#F1F5F9]">
              Расходные предметы
            </h3>
            <span className="text-xs font-mono tabular-nums text-[#6F7E94]">
              ({tracker.consumables.length})
            </span>
            <span className="hidden md:inline-flex items-center px-2 py-0.5 text-[10px] font-medium rounded bg-[#0C0F14] border border-[#232C3A] text-[#8C98AB]">
              Комбинированный режим: слоты · инвентарь · таймеры
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {lastInventorySummary && (
              <span className="text-[11px] font-mono tabular-nums text-[#6EE7B7]">
                {lastInventorySummary}
              </span>
            )}
            <button
              type="button"
              onClick={() => void handleScanInventoryNow()}
              disabled={!sourceReady || !hasInventoryZone || scanningInventory}
              title={
                !hasInventoryZone
                  ? 'Выделите зону «Инвентарь (список)» в кнопке «Настроить зоны»'
                  : 'Считать список предметов из зоны инвентаря и обновить совпадения'
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#CBD5E1] hover:text-[#F1F5F9] rounded-md transition-colors disabled:opacity-40 whitespace-nowrap"
            >
              <ListChecks className={`w-3.5 h-3.5 text-[#34D399] ${scanningInventory ? 'animate-pulse' : ''}`} />
              <span>{scanningInventory ? 'Сканирую...' : 'Сверить инвентарь'}</span>
            </button>
          </div>
        </div>

        {/* Add consumable form */}
        <form onSubmit={handleAddConsumableSubmit} className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_100px_100px_auto] gap-2">
            <input
              type="text"
              value={newConsumableName}
              onChange={(e) => setNewConsumableName(e.target.value)}
              placeholder="Название предмета (например: Зелье HP)"
              maxLength={60}
              className="px-3 py-2 text-xs bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A]"
            />
            <input
              type="text"
              value={newConsumableCount}
              onChange={(e) => setNewConsumableCount(e.target.value)}
              placeholder="Кол-во"
              className="px-3 py-2 text-xs font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A]"
            />
            <input
              type="text"
              value={newConsumableThreshold}
              onChange={(e) => setNewConsumableThreshold(e.target.value)}
              placeholder="Порог (опц.)"
              className="px-3 py-2 text-xs font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A]"
            />
            <button
              type="submit"
              disabled={!newConsumableName.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Добавить</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr_110px] gap-2">
            <select
              value={newConsumableMode}
              onChange={(e) => setNewConsumableMode(e.target.value as ConsumableTrackingMode)}
              className="px-2.5 py-1.5 text-[11px] bg-[#0C0F14] border border-[#232C3A] rounded-md text-[#CBD5E1] focus:outline-none focus:border-[#D4A14A]"
              aria-label="Режим отслеживания"
            >
              <option value="auto">Режим: Комбинированный</option>
              <option value="slot_ocr">Только слот панели (OCR)</option>
              <option value="inventory">Только инвентарь (OCR)</option>
              <option value="timer">Только по таймеру</option>
              <option value="manual">Только вручную</option>
            </select>

            <select
              value={newConsumableTimerId}
              onChange={(e) => setNewConsumableTimerId(e.target.value)}
              className="px-2.5 py-1.5 text-[11px] bg-[#0C0F14] border border-[#232C3A] rounded-md text-[#CBD5E1] focus:outline-none focus:border-[#D4A14A]"
              aria-label="Связанный таймер для автосписания"
            >
              <option value="">Без привязки к таймеру</option>
              {availableLinkTimers.map((tm) => (
                <option key={tm.id} value={tm.id}>
                  Списывать по таймеру: {tm.title}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-[#6F7E94] whitespace-nowrap">−шт./цикл</span>
              <input
                type="number"
                min={1}
                max={9999}
                value={newConsumablePerCycle}
                onChange={(e) => setNewConsumablePerCycle(e.target.value)}
                disabled={!newConsumableTimerId}
                className="w-full min-w-[52px] px-2 py-1.5 text-[11px] font-mono tabular-nums bg-[#0C0F14] border border-[#232C3A] rounded-md text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A] text-right disabled:opacity-40"
              />
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-[11px] text-[#9BA6B8] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={newConsumableTrackCooldown}
              onChange={(e) => setNewConsumableTrackCooldown(e.target.checked)}
              className="accent-[#D4A14A]"
            />
            <span>Учитывать градиент перезарядки (не затирать кол-во при затемнении и отмечать готовность)</span>
          </label>
        </form>

        {/* Quick presets */}
        {isArcaneWorldServer(activeServer) && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-[#E6B862] mr-1">
              ArcaneWorld GoD EU:
            </span>
            {ARCANEWORLD_CONSUMABLE_PRESETS.map((preset) => {
              const alreadyAdded = tracker.consumables.some(
                (item) => item.name.toLowerCase() === preset.name.toLowerCase(),
              );
              return (
                <button
                  key={preset.name}
                  type="button"
                  onClick={() => addConsumable(preset.name, alreadyAdded ? 0 : 1, undefined, preset.hasCooldownSweep)}
                  title="Добавить предмет с учётом градиента перезарядки (КД) и отметки 99+"
                  className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded border transition-colors ${
                    alreadyAdded
                      ? 'bg-[#221D12]/60 border-[#5D4921] text-[#E6B862]/80 hover:border-[#D4A14A]'
                      : 'bg-[#221D12] hover:bg-[#2E2615] border-[#5D4921] text-[#F3CA7A]'
                  }`}
                >
                  {alreadyAdded ? (
                    <Check className="w-3 h-3 shrink-0" />
                  ) : (
                    <Plus className="w-3 h-3 shrink-0" />
                  )}
                  <span>{preset.name}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Unmatched items discovered in inventory scan */}
        {unmatchedInvItems.length > 0 && (
          <div className="bg-[#0C0F14] border border-[#23322E] rounded-md p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[#6EE7B7]">
                Найдено в инвентаре (не в списке): {unmatchedInvItems.length}
              </span>
              <button
                type="button"
                onClick={() =>
                  multiTracker.setCharInventoryFeedback(selectedChar.id, [], lastInventorySummary)
                }
                className="text-[11px] text-[#7E8B9E] hover:text-[#CBD5E1]"
              >
                Скрыть
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {unmatchedInvItems.map((inv, idx) => (
                <button
                  key={`${inv.name}_${idx}`}
                  type="button"
                  onClick={() => {
                    addConsumable(inv.name, inv.count);
                    multiTracker.setCharInventoryFeedback(
                      selectedChar.id,
                      unmatchedInvItems.filter((_, i) => i !== idx),
                      lastInventorySummary,
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-2 py-1 text-[11px] bg-[#131820] hover:bg-[#1B2524] border border-[#25453A] text-[#E6E9EF] rounded transition-colors"
                >
                  <Plus className="w-3 h-3 text-[#34D399]" />
                  <span className="truncate max-w-[160px]">{inv.name}</span>
                  <span className="font-mono tabular-nums text-[#6EE7B7]">
                    {formatCompactNumber(inv.count)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Consumables list */}
        {tracker.consumables.length === 0 ? (
          <div className="border border-dashed border-[#232C3A] rounded-md py-6 text-center text-xs text-[#6F7E94]">
            Список расходников пуст. Добавьте зелья, свитки, руду или коктейли выше.
          </div>
        ) : (
          <div className="border border-[#1E2633] rounded-md overflow-hidden divide-y divide-[#1E2633]">
            {tracker.consumables.map((item) => {
              const isLow = isShotLow(item.count, item.lowThreshold);
              const isEditing = editingConsumableId === item.id;
              const hasSlotZone = Boolean(captureConfig.consumableZones?.[item.id]);
              const linkedTimer = item.linkedTimerId ? timerById.get(item.linkedTimerId) : undefined;
              const modeLabel =
                item.trackingMode === 'manual'
                  ? 'Вручную'
                  : item.trackingMode === 'slot_ocr'
                    ? 'Слот'
                    : item.trackingMode === 'inventory'
                      ? 'Инвентарь'
                      : item.trackingMode === 'timer'
                        ? 'Таймер'
                        : null;

              if (isEditing) {
                return (
                  <div key={item.id} className="p-3 bg-[#0F141B] space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-[1fr_100px_100px_auto] gap-2 items-center">
                      <input
                        type="text"
                        value={editConsumableName}
                        onChange={(e) => setEditConsumableName(e.target.value)}
                        maxLength={60}
                        className="px-2.5 py-1.5 text-xs bg-[#0C0F14] border border-[#283344] rounded text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
                      />
                      <input
                        type="text"
                        value={editConsumableCount}
                        onChange={(e) => setEditConsumableCount(e.target.value)}
                        placeholder="Кол-во"
                        className="px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
                      />
                      <input
                        type="text"
                        value={editConsumableThreshold}
                        onChange={(e) => setEditConsumableThreshold(e.target.value)}
                        placeholder="Порог"
                        className="px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
                      />
                      <div className="flex items-center gap-1.5 justify-end">
                        <button
                          type="button"
                          onClick={handleSaveEditConsumable}
                          className="px-2.5 py-1.5 text-xs font-medium bg-[#D4A14A] text-[#111317] rounded hover:bg-[#E2B361] transition-colors"
                        >
                          Сохранить
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingConsumableId(null)}
                          className="px-2.5 py-1.5 text-xs bg-[#1A212C] text-[#CBD5E1] rounded hover:bg-[#232D3C] transition-colors"
                        >
                          Отмена
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr_110px] gap-2">
                      <select
                        value={editConsumableMode}
                        onChange={(e) =>
                          setEditConsumableMode(e.target.value as ConsumableTrackingMode)
                        }
                        className="px-2.5 py-1.5 text-[11px] bg-[#0C0F14] border border-[#232C3A] rounded text-[#CBD5E1] focus:outline-none focus:border-[#D4A14A]"
                      >
                        <option value="auto">Режим: Комбинированный</option>
                        <option value="slot_ocr">Только слот панели (OCR)</option>
                        <option value="inventory">Только инвентарь (OCR)</option>
                        <option value="timer">Только по таймеру</option>
                        <option value="manual">Только вручную</option>
                      </select>
                      <select
                        value={editConsumableTimerId}
                        onChange={(e) => setEditConsumableTimerId(e.target.value)}
                        className="px-2.5 py-1.5 text-[11px] bg-[#0C0F14] border border-[#232C3A] rounded text-[#CBD5E1] focus:outline-none focus:border-[#D4A14A]"
                      >
                        <option value="">Без привязки к таймеру</option>
                        {availableLinkTimers.map((tm) => (
                          <option key={tm.id} value={tm.id}>
                            Списывать по таймеру: {tm.title}
                          </option>
                        ))}
                      </select>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] text-[#6F7E94] whitespace-nowrap">−шт.</span>
                        <input
                          type="number"
                          min={1}
                          max={9999}
                          value={editConsumablePerCycle}
                          onChange={(e) => setEditConsumablePerCycle(e.target.value)}
                          disabled={!editConsumableTimerId}
                          className="w-full min-w-[52px] px-2 py-1.5 text-[11px] font-mono tabular-nums bg-[#0C0F14] border border-[#232C3A] rounded text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A] text-right disabled:opacity-40"
                        />
                      </div>
                    </div>
                    <label className="inline-flex items-center gap-2 text-[11px] text-[#9BA6B8] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={editConsumableTrackCooldown}
                        onChange={(e) => setEditConsumableTrackCooldown(e.target.checked)}
                        className="accent-[#D4A14A]"
                      />
                      <span>Учитывать градиент затемнения перезарядки (КД)</span>
                    </label>
                  </div>
                );
              }

              const syncTip = item.lastSyncedAtMs
                ? `Обновлено (${
                    item.lastSyncedSource === 'slot_ocr'
                      ? 'слот'
                      : item.lastSyncedSource === 'inventory'
                        ? 'инвентарь'
                        : 'таймер'
                  }): ${formatDateTimeInTz(item.lastSyncedAtMs, displayTimezone)}`
                : undefined;

              return (
                <div
                  key={item.id}
                  className={`px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition-colors ${
                    isLow ? 'bg-[#1F1510]/60' : 'hover:bg-[#171E29]'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    {isLow ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-[#FB923C] shrink-0" />
                    ) : (
                      <span className="w-2 h-2 rounded-full bg-[#34D399]/70 shrink-0" />
                    )}
                    <span className="text-sm text-[#E6E9EF] truncate" title={syncTip}>
                      {item.name}
                    </span>
                    {typeof item.lowThreshold === 'number' && item.lowThreshold > 0 && (
                      <span className="text-[10px] font-mono tabular-nums text-[#6F7E94] shrink-0">
                        порог: {formatCompactNumber(item.lowThreshold)}
                      </span>
                    )}
                    {hasSlotZone && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] rounded bg-[#172420]/70 border border-[#25453A] text-[#6EE7B7]">
                        <Crop className="w-2.5 h-2.5" />
                        Слот
                      </span>
                    )}
                    {(() => {
                      const runtime = slotRuntimeStatus[item.id];
                      if (item.trackCooldown && hasSlotZone && runtime?.cooldownState === 'cooldown') {
                        return (
                          <span
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono tabular-nums rounded bg-[#1C2230] border border-[#3B4B66] text-[#93C5FD]"
                            title="Обнаружена перезарядка — обновление количества пропущено"
                          >
                            <Clock className="w-2.5 h-2.5 shrink-0" />
                            {typeof runtime.cooldownSeconds === 'number'
                              ? `КД ${runtime.cooldownSeconds}с`
                              : 'Перезарядка'}
                          </span>
                        );
                      }
                      if (item.trackCooldown && hasSlotZone && runtime?.cooldownState === 'ready') {
                        return (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] rounded bg-[#172420] border border-[#25453A] text-[#34D399]">
                            <Check className="w-2.5 h-2.5 shrink-0" />
                            Готов
                          </span>
                        );
                      }
                      if (item.trackCooldown && !hasSlotZone) {
                        return (
                          <span
                            className="px-1.5 py-0.5 text-[10px] rounded bg-[#0C0F14] border border-[#232C3A] text-[#7E8B9E]"
                            title="При разметке слота выделяйте всю иконку, чтобы определять затемнение перезарядки"
                          >
                            КД
                          </span>
                        );
                      }
                      return null;
                    })()}
                    {slotRuntimeStatus[item.id]?.capped99Plus && (
                      <span
                        className="px-1.5 py-0.5 text-[10px] font-mono tabular-nums rounded bg-[#221D12] border border-[#5D4921] text-[#E6B862]"
                        title="На панели отображается 99+ — точное количество сохранено (обновляйте через сверку инвентаря)"
                      >
                        99+
                      </span>
                    )}
                    {linkedTimer && (
                      <span
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] rounded bg-[#221D12] border border-[#5D4921] text-[#E6B862] max-w-[180px] truncate"
                        title={`Автосписание −${item.consumePerCycle ?? 1} шт. при каждом цикле/перезапуске «${linkedTimer.title}»`}
                      >
                        <Clock className="w-2.5 h-2.5 shrink-0" />
                        <span className="truncate">
                          {linkedTimer.title} (−{item.consumePerCycle ?? 1})
                        </span>
                      </span>
                    )}
                    {modeLabel && !hasSlotZone && !linkedTimer && (
                      <span className="px-1.5 py-0.5 text-[10px] rounded bg-[#0C0F14] border border-[#232C3A] text-[#8C98AB]">
                        {modeLabel}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <span
                      className={`text-sm font-mono font-semibold tabular-nums min-w-[64px] text-right ${
                        isLow ? 'text-[#FB923C]' : 'text-[#F1F5F9]'
                      }`}
                      title={syncTip}
                    >
                      {formatFullNumber(item.count)}
                    </span>

                    <div className="flex items-center gap-1">
                      {[-10, -1, 1, 10].map((step) => (
                        <button
                          key={step}
                          type="button"
                          onClick={() => handleUpdateConsumableCount(item.id, item.count + step)}
                          className="px-1.5 py-0.5 text-[11px] font-mono tabular-nums bg-[#1A212C] hover:bg-[#232D3C] border border-[#2A3546] text-[#CBD5E1] rounded transition-colors"
                        >
                          {step > 0 ? `+${step}` : step}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-0.5 ml-1">
                      <button
                        type="button"
                        onClick={() => handleStartEditConsumable(item)}
                        className="p-1 text-[#8C98AB] hover:text-[#F1F5F9] hover:bg-[#232D3C] rounded transition-colors"
                        title="Изменить"
                        aria-label={`Изменить ${item.name}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteConsumable(item.id)}
                        className="p-1 text-[#8C98AB] hover:text-[#F87171] hover:bg-[#2A171B] rounded transition-colors"
                        title="Удалить"
                        aria-label={`Удалить ${item.name}`}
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
      </section>

      {/* Snapshot History */}
      <section className="bg-[#131820] border border-[#232C3A] rounded-lg p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[#D4A14A]" />
            <h3 className="text-sm font-display font-semibold text-[#F1F5F9]">
              История срезов
            </h3>
            <span className="text-xs font-mono tabular-nums text-[#6F7E94]">
              ({tracker.history.length})
            </span>
          </div>
        </div>

        {tracker.history.length === 0 ? (
          <div className="border border-dashed border-[#232C3A] rounded-md py-6 text-center text-xs text-[#6F7E94]">
            Срезов пока нет. Нажмите «Записать срез» выше, чтобы фиксировать прогресс и видеть разницу по опыту, адене, монетам и зарядам.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E2633] text-[11px] font-medium text-[#6F7E94]">
                  <th className="py-2 pr-4">Дата</th>
                  <th className="py-2 px-3">Ур. / Опыт</th>
                  <th className="py-2 px-3 text-right">Адена</th>
                  <th className="py-2 px-3 text-right">{coinShortLabel}</th>
                  {showSoul && <th className="py-2 px-3 text-right">Заряды души</th>}
                  {showSpirit && <th className="py-2 px-3 text-right">Заряды духа</th>}
                  <th className="py-2 px-3">Заметка</th>
                  <th className="py-2 pl-2 text-right w-10"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2633] text-xs">
                {tracker.history.map((snap, idx) => {
                  const prev = tracker.history[idx + 1];
                  const d = computeDelta(snap, prev);
                  return (
                    <tr key={snap.id} className="hover:bg-[#171E29] transition-colors">
                      <td className="py-2.5 pr-4 font-mono tabular-nums text-[#9BA6B8] whitespace-nowrap">
                        {formatDateTimeInTz(snap.recordedAtMs, displayTimezone)}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-[#F1F5F9] whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span>
                            {snap.level} · {formatExpPercent(snap.expPercent)}
                          </span>
                          {d && <DeltaPill value={d.expPercent} suffix="%" />}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#E6B862] whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {d && <DeltaPill value={d.adena} />}
                          <span title={formatFullNumber(snap.adena)}>
                            {formatCompactNumber(snap.adena)}
                          </span>
                        </div>
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                          isEssence ? 'text-[#7DD3FC]' : 'text-[#F3CA7A]'
                        }`}
                      >
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {d && <DeltaPill value={d.coins} />}
                          <span>{formatFullNumber(snap.coins)}</span>
                        </div>
                      </td>
                      {showSoul && (
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          {typeof snap.soulshots === 'number' ? (
                            <span
                              className={`font-medium ${
                                snap.soulshots > 0 ? 'text-[#34D399]' : 'text-[#F87171]'
                              }`}
                            >
                              {snap.soulshots > 0 ? 'Есть' : 'Нет'}
                            </span>
                          ) : (
                            <span className="text-[#6F7E94]">—</span>
                          )}
                        </td>
                      )}
                      {showSpirit && (
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          {typeof snap.spiritshots === 'number' ? (
                            <span
                              className={`font-medium ${
                                snap.spiritshots > 0 ? 'text-[#34D399]' : 'text-[#F87171]'
                              }`}
                            >
                              {snap.spiritshots > 0 ? 'Есть' : 'Нет'}
                            </span>
                          ) : (
                            <span className="text-[#6F7E94]">—</span>
                          )}
                        </td>
                      )}
                      <td className="py-2.5 px-3 text-[#8C98AB] max-w-[200px] truncate">
                        {snap.note || '—'}
                      </td>
                      <td className="py-2.5 pl-2 text-right">
                        <button
                          type="button"
                          onClick={() => handleDeleteSnapshot(snap.id)}
                          className="p-1 text-[#6F7E94] hover:text-[#F87171] hover:bg-[#2A171B] rounded transition-colors"
                          title="Удалить срез"
                          aria-label="Удалить срез"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <TrackerAddCharactersModal
        open={addCharsModalOpen}
        activeServer={activeServer}
        deviceName={deviceName}
        allCharacters={allServerCharacters}
        groups={groups}
        trackedCharIds={trackedCharIds}
        onClose={() => setAddCharsModalOpen(false)}
        onSave={onSaveServerTrackerCharIds}
      />

      <TrackerRegionCropModal
        open={cropOpen}
        frameDataUrl={cropFrameUrl}
        windowName={activeSourceLabel}
        coinLabel={coinLabel}
        showSoulshots={showSoul}
        showSpiritshots={showSpirit}
        consumables={tracker.consumables}
        initialZones={captureConfig.zones}
        initialConsumableZones={captureConfig.consumableZones ?? {}}
        initialInventoryRect={captureConfig.inventoryRect ?? null}
        capturing={capturingFrame}
        autoDetecting={autoDetecting}
        onAutoDetect={handleAutoDetectZones}
        onRefreshFrame={() => void handleRefreshCropFrame()}
        onClose={() => setCropOpen(false)}
        onSave={handleSaveZones}
      />
    </div>
  );
}
