import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Bell,
  CalendarClock,
  CalendarDays,
  Clock,
  Cloud,
  HelpCircle,
  LayoutDashboard,
  Menu,
  PictureInPicture2,
  Plus,
  Server,
  Settings,
  SlidersHorizontal,
  Smartphone,
  TrendingUp,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { CharacterGroupModal } from './components/CharacterGroupModal';
import { CharacterModal } from './components/CharacterModal';
import { CloudErrorBoundary } from './components/CloudErrorBoundary';
import { MobileAppShell } from './components/mobile/MobileAppShell';
import { PWAInstallButton } from './components/PWAInstallButton';
import { type NewServerPreset, ServerModal } from './components/ServerModal';
import { TabHelpModal } from './components/TabHelpModal';
import { TemplateModal } from './components/TemplateModal';
import { TimerModal } from './components/TimerModal';
import { type ActiveToast, ToastStack } from './components/ToastStack';
import { ARCANEWORLD_EVENT_TEMPLATES, EVENT_TEMPLATES } from './constants';
import { useCloudTrackerSync } from './hooks/useCloudTrackerSync';
import { useMobileMode } from './hooks/useMobileMode';
import { useMultiWindowTracker } from './hooks/useMultiWindowTracker';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { App as CapApp } from '@capacitor/app';
import {
  initNativeAndroidChrome,
  isNativeMobileApp,
  loadCloudPushAlertsEnabled,
  saveCloudPushAlertsEnabled,
  sendPushNotification,
  syncNativeTimerNotifications,
} from './lib/pushNotifications';
import {
  clearAllCustomSounds,
  deleteCustomSound,
  type ExportedCustomAudio,
  importCustomSounds,
  listCustomSounds,
  saveCustomSound,
} from './lib/customAudioDb';
import {
  createId,
  extractBoostThresholds,
  formatClockRu,
  formatLeadMinutes,
  getAssignedCharacters,
  getCharacterBoost,
  getRepeatIntervalSec,
  isWithinQuietHours,
  resolveSoundLabel,
} from './lib/format';
import {
  cloneWeeklySchedule,
  formatClockInTz,
  getLocalTimezoneLabel,
  getNextTopOfHourMs,
  getNextWeeklyOccurrenceMs,
  getTimezoneLabel,
  getTimezoneShortLabel,
  isTimezoneDifferentFromLocal,
  SERVER_TIMEZONES,
} from './lib/schedule';
import {
  getAudioContextState,
  playSound,
  playSoundSequence,
  revokeCachedCustomAudio,
  unlockAudio,
} from './lib/soundEngine';
import {
  createEmptyData,
  createStarterData,
  isDesktopApp,
  loadDesktopDataIfAvailable,
  loadDeviceTrackerCharIds,
  loadLocalData,
  mergeBackupData,
  mergeCharactersFromBackup,
  saveDeviceTrackerCharIds,
  saveLocalData,
  stripEventGroupLabel,
} from './lib/storage';
import {
  isUntouchedStarterCharacters,
  loadLocalDeviceConfig,
  type SyncedCharacterRecord,
  type SyncedTrackerReportRecord,
} from './lib/cloudSync';
import { DEFAULT_KING_RUNE_BONUS } from './constants';
import {
  ADENA_RATE_SAMPLE_INTERVAL_MS,
  type AdenaRateSample,
  loadAdena24hSamples,
  loadAdenaRateSamples,
  recordAdena24hSample,
  recordAdenaRateSample,
  resetAdena24hSamples,
  resetAdenaRateSamples,
} from './lib/adenaFarmRate';
import {
  applyTimerDeductionsToCharacters,
  countLowStockItems,
  getOrCreateTracker,
} from './lib/tracker';
import type {
  ActiveView,
  AlertLogEntry,
  AppDataState,
  AppSettings,
  Character,
  CharacterGroup,
  CharacterTrackerState,
  CustomAudioMeta,
  EventTemplate,
  ServerProfile,
  TimerItem,
} from './types';
import { CalendarView } from './views/CalendarView';
import { type CharacterBoostKind, CharactersView } from './views/CharactersView';
import { CloudHubView } from './views/CloudHubView';
import { DataBackupView } from './views/DataBackupView';
import { DEFAULT_FARM_CONFIG, FarmReportView } from './views/FarmReportView';
import { OverviewView } from './views/OverviewView';
import { ServersView } from './views/ServersView';
import { SoundsView } from './views/SoundsView';
import { TemplatesView } from './views/TemplatesView';
import { TimersView } from './views/TimersView';
import { TrackerView } from './views/TrackerView';

const NAV_ITEMS: {
  id: ActiveView;
  label: string;
  icon: typeof LayoutDashboard;
  desktopOnly?: boolean;
}[] = [
  { id: 'overview', label: 'Обзор', icon: LayoutDashboard },
  { id: 'calendar', label: 'Расписание', icon: CalendarDays },
  { id: 'timers', label: 'Таймеры', icon: Clock },
  { id: 'farm', label: 'Фарм-отчёт', icon: BarChart3, desktopOnly: true },
  { id: 'characters', label: 'Персонажи', icon: Users },
  { id: 'tracker', label: 'Трекер окон', icon: TrendingUp },
  { id: 'cloud', label: 'Облако', icon: Cloud },
  { id: 'servers', label: 'Серверы', icon: Server },
  { id: 'sounds', label: 'Оповещения', icon: Bell },
  { id: 'templates', label: 'События L2', icon: CalendarClock },
  { id: 'data', label: 'Настройки', icon: Settings },
];

const VIEW_TITLES: Record<ActiveView, string> = {
  overview: 'Обзор',
  calendar: 'Расписание событий',
  timers: 'Таймеры',
  tracker: 'Трекер окон L2',
  cloud: 'Облачный мониторинг',
  farm: 'Фарм-отчёт',
  characters: 'Персонажи',
  servers: 'Серверы и профили',
  sounds: 'Оповещения и звук',
  templates: 'Шаблоны событий L2',
  data: 'Настройки, обновления и копии',
};

export default function App() {
  const [data, setData] = useState<AppDataState>(() => loadLocalData());
  const [activeView, setActiveView] = useState<ActiveView>('overview');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [customSounds, setCustomSounds] = useState<CustomAudioMeta[]>([]);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [cloudPushEnabled, setCloudPushEnabled] = useState<boolean>(() =>
    loadCloudPushAlertsEnabled(),
  );
  const { isMobileMode, setViewMode } = useMobileMode();
  const isOnline = useOnlineStatus();

  const handleSetCloudPushEnabled = useCallback((enabled: boolean) => {
    setCloudPushEnabled(enabled);
    saveCloudPushAlertsEnabled(enabled);
  }, []);

  const handleUpdateCharacterTracker = useCallback(
    (charId: string, tracker: CharacterTrackerState, level?: number) => {
      setData((prev) => ({
        ...prev,
        characters: prev.characters.map((c) =>
          c.id === charId
            ? {
                ...c,
                ...(typeof level === 'number'
                  ? { level: Math.max(1, Math.min(140, Math.round(level))) }
                  : {}),
                tracker,
              }
            : c,
        ),
      }));
    },
    [],
  );

  const latestCloudCharsRef = useRef<SyncedCharacterRecord[]>([]);

  const handleSyncCloudCharacters = useCallback(
    (cloudChars: SyncedCharacterRecord[], deletedIds: string[]) => {
      latestCloudCharsRef.current = cloudChars;
      if (cloudChars.length === 0 && deletedIds.length === 0) return;

      setData((prev) => {
        const deletedSet = new Set(deletedIds);
        const nextServers = [...prev.servers];

        const resolveServerForCloud = (rec: SyncedCharacterRecord): ServerProfile => {
          const byId = nextServers.find((s) => s.id === rec.serverId);
          if (byId) return byId;
          const byName = nextServers.find(
            (s) => s.name.trim().toLowerCase() === rec.serverName.trim().toLowerCase(),
          );
          if (byName) return byName;

          const created: ServerProfile = {
            id: rec.serverId || createId('srv'),
            name: rec.serverName || 'Сервер',
            chronicle: rec.chronicle,
            bonusDefinitions: [{ ...DEFAULT_KING_RUNE_BONUS }],
            colorHex: rec.colorHex || '#D4A14A',
            defaultLoginUrl: 'https://arcaneworld.net/login',
            defaultTimezone: prev.settings.serverTimezone || 'utc+3',
            createdAtMs: Date.now(),
          };
          nextServers.push(created);
          return created;
        };

        const replaceStarters =
          cloudChars.length > 0 && isUntouchedStarterCharacters(prev.characters);
        const baseChars = replaceStarters
          ? []
          : prev.characters.filter((c) => !deletedSet.has(c.id));

        // Deduplicate incoming cloud roster by normalized name + serverName (newest wins)
        const dedupedCloudByIdentity = new Map<string, SyncedCharacterRecord>();
        for (const rec of cloudChars) {
          const identityKey = `${rec.name.trim().toLowerCase()}::${rec.serverName.trim().toLowerCase()}`;
          const prevRec = dedupedCloudByIdentity.get(identityKey);
          if (
            !prevRec ||
            (rec.trackerUpdatedAtMs || rec.updatedAtMs || 0) >
              (prevRec.trackerUpdatedAtMs || prevRec.updatedAtMs || 0)
          ) {
            dedupedCloudByIdentity.set(identityKey, rec);
          }
        }
        const uniqueCloudChars = Array.from(dedupedCloudByIdentity.values());

        const merged = [...baseChars];
        const matchedLocalIndices = new Set<number>();

        const remappedIds = new Map<string, string>();
        for (const rec of uniqueCloudChars) {
          const srv = resolveServerForCloud(rec);
          let idx = merged.findIndex((c) => c.id === rec.characterId);
          if (idx < 0) {
            idx = merged.findIndex(
              (c, i) =>
                !matchedLocalIndices.has(i) &&
                c.name.trim().toLowerCase() === rec.name.trim().toLowerCase() &&
                (c.serverId === srv.id ||
                  c.server.trim().toLowerCase() === srv.name.trim().toLowerCase()),
            );
          }

          const premiumAccount = rec.premiumActive
            ? {
                active: true,
                expiresAtMs: rec.premiumExpiresAtMs > 0 ? rec.premiumExpiresAtMs : null,
              }
            : { active: false, expiresAtMs: null };
          const kingRune = rec.kingRuneActive
            ? {
                active: true,
                expiresAtMs: rec.kingRuneExpiresAtMs > 0 ? rec.kingRuneExpiresAtMs : null,
              }
            : { active: false, expiresAtMs: null };

          if (idx >= 0) {
            matchedLocalIndices.add(idx);
            const existing = merged[idx];
            if (existing.id !== rec.characterId) {
              remappedIds.set(existing.id, rec.characterId);
            }
            const prevTracker = getOrCreateTracker(existing);
            const cloudIsNewer = rec.trackerUpdatedAtMs >= (prevTracker.updatedAtMs || 0);

            const mergedConsumables = cloudIsNewer
              ? rec.consumables.map((item) => {
                  const prevItem = prevTracker.consumables.find(
                    (pc) => pc.name.trim().toLowerCase() === item.name.trim().toLowerCase(),
                  );
                  return {
                    id: prevItem?.id ?? createId('cns'),
                    name: item.name,
                    count: item.count,
                    lowThreshold: item.lowThreshold ?? prevItem?.lowThreshold,
                    trackingMode: prevItem?.trackingMode ?? ('manual' as const),
                    linkedTimerId: prevItem?.linkedTimerId,
                    consumePerCycle: prevItem?.consumePerCycle,
                    trackCooldown: prevItem?.trackCooldown,
                    lastSyncedAtMs: rec.trackerUpdatedAtMs || Date.now(),
                  };
                })
              : prevTracker.consumables;

            const nextTracker: CharacterTrackerState = cloudIsNewer
              ? {
                  ...prevTracker,
                  combatType: rec.combatType,
                  expPercent: rec.expPercent,
                  adena: rec.adena,
                  coins: rec.coins,
                  soulshots: rec.soulshots,
                  spiritshots: rec.spiritshots,
                  consumables: mergedConsumables,
                  updatedAtMs: rec.trackerUpdatedAtMs || prevTracker.updatedAtMs,
                }
              : {
                  ...prevTracker,
                  combatType: rec.combatType,
                };

            merged[idx] = {
              ...existing,
              id: rec.characterId,
              serverId: srv.id,
              server: srv.name,
              name: rec.name,
              charClass: rec.charClass,
              level: cloudIsNewer ? rec.level : existing.level,
              colorHex: rec.colorHex,
              crest: rec.crest,
              soundPreset: existing.soundPreset.startsWith('custom:')
                ? existing.soundPreset
                : rec.soundPreset,
              volume: rec.volume,
              muted: rec.muted,
              premiumAccount,
              kingRune,
              customBoosts: {
                ...(existing.customBoosts ?? {}),
                king_rune: kingRune,
              },
              notes: rec.notes,
              tracker: nextTracker,
            };
          } else {
            const newChar: Character = {
              id: rec.characterId,
              serverId: srv.id,
              name: rec.name,
              server: srv.name,
              charClass: rec.charClass,
              level: rec.level,
              colorHex: rec.colorHex,
              crest: rec.crest,
              soundPreset: rec.soundPreset,
              volume: rec.volume,
              muted: rec.muted,
              premiumAccount,
              kingRune,
              customBoosts: { king_rune: kingRune },
              notes: rec.notes,
              createdAtMs: rec.charCreatedAtMs || Date.now(),
              tracker: {
                combatType: rec.combatType,
                expPercent: rec.expPercent,
                expRaw: null,
                adena: rec.adena,
                coins: rec.coins,
                soulshots: rec.soulshots,
                spiritshots: rec.spiritshots,
                consumables: rec.consumables.map((item) => ({
                  id: createId('cns'),
                  name: item.name,
                  count: item.count,
                  lowThreshold: item.lowThreshold,
                  trackingMode: 'manual' as const,
                  lastSyncedAtMs: rec.trackerUpdatedAtMs || Date.now(),
                })),
                history: [],
                updatedAtMs: rec.trackerUpdatedAtMs || Date.now(),
              },
            };
            merged.push(newChar);
          }
        }

        const nextTimers =
          deletedSet.size > 0
            ? prev.timers.map((t) => ({
                ...t,
                characterIds: t.characterIds.filter((id) => !deletedSet.has(id)),
              }))
            : prev.timers;

        const nextGroups =
          (deletedSet.size > 0 || remappedIds.size > 0) && prev.characterGroups
            ? prev.characterGroups.map((g) => ({
                ...g,
                characterIds: Array.from(
                  new Set(
                    g.characterIds
                      .filter((id) => !deletedSet.has(id))
                      .map((id) => remappedIds.get(id) ?? id),
                  ),
                ),
              }))
            : prev.characterGroups;

        let nextDeviceTrackers = prev.deviceTrackerCharIds;
        if ((deletedSet.size > 0 || remappedIds.size > 0) && prev.deviceTrackerCharIds) {
          const updatedMap: Record<string, string[]> = {};
          for (const [devId, ids] of Object.entries(prev.deviceTrackerCharIds)) {
            updatedMap[devId] = Array.from(
              new Set(
                ids
                  .filter((id) => !deletedSet.has(id))
                  .map((id) => remappedIds.get(id) ?? id),
              ),
            );
          }
          nextDeviceTrackers = updatedMap;
        }

        return {
          ...prev,
          servers: nextServers,
          characters: merged,
          timers: nextTimers,
          ...(nextGroups ? { characterGroups: nextGroups } : {}),
          ...(nextDeviceTrackers ? { deviceTrackerCharIds: nextDeviceTrackers } : {}),
        };
      });
    },
    [],
  );

  const [localDeviceId] = useState<string>(() => loadLocalDeviceConfig().deviceId);

  const hasStateDeviceTracker = Boolean(
    data.deviceTrackerCharIds && localDeviceId in data.deviceTrackerCharIds,
  );
  const rawDeviceTrackerIds = data.deviceTrackerCharIds?.[localDeviceId];
  const currentDeviceTrackerIds = useMemo(
    () =>
      hasStateDeviceTracker
        ? rawDeviceTrackerIds ?? []
        : loadDeviceTrackerCharIds(localDeviceId),
    [hasStateDeviceTracker, rawDeviceTrackerIds, localDeviceId],
  );
  const deviceTrackerKey = currentDeviceTrackerIds.join(',');
  const currentDeviceTrackerIdSet = useMemo(
    () => new Set(deviceTrackerKey ? deviceTrackerKey.split(',') : []),
    [deviceTrackerKey],
  );
  const deviceTrackerCharacters = useMemo(
    () => data.characters.filter((c) => currentDeviceTrackerIdSet.has(c.id)),
    [data.characters, currentDeviceTrackerIdSet],
  );

  const multiTracker = useMultiWindowTracker(
    deviceTrackerCharacters,
    handleUpdateCharacterTracker,
  );
  const cloudSync = useCloudTrackerSync(
    data.characters,
    data.servers,
    isOnline,
    multiTracker.activeCharIds,
    currentDeviceTrackerIdSet,
    handleSyncCloudCharacters,
  );

  // Track last sent cloud shot-alert push timestamps to avoid spam
  const cloudShotPushSentRef = useRef<Map<string, number>>(new Map());
  const prevCloudShotOkRef = useRef<Map<string, { soul: boolean; spirit: boolean }>>(
    new Map(),
  );

  useEffect(() => {
    if (!cloudSync.user || !cloudPushEnabled || !data.settings.browserNotifications) return;
    const now = Date.now();
    const COOLDOWN_MS = 10 * 60 * 1000;

    for (const rep of cloudSync.reports) {
      // Only push alerts from other devices (e.g. desktop PCs reporting to this phone)
      if (rep.deviceId === cloudSync.deviceConfig.deviceId) continue;
      if (!rep.pollingActive) continue;
      const freshnessMs = now - (rep.sourceUpdatedAtMs || rep.updatedAtMs || 0);
      if (freshnessMs > 4 * 60 * 1000) continue;

      const prevState = prevCloudShotOkRef.current.get(rep.id);
      const needsSoul = rep.combatType === 'physical' || rep.combatType === 'hybrid';
      const needsSpirit = rep.combatType === 'magic' || rep.combatType === 'hybrid';

      const soulMissingNow = needsSoul && !rep.soulshotsPresent;
      const spiritMissingNow = needsSpirit && !rep.spiritshotsPresent;

      // Fire when transitioning from present -> missing OR first live alert if cooldown allows
      if (soulMissingNow && (!prevState || prevState.soul)) {
        const key = `${rep.id}:soul`;
        const lastSent = cloudShotPushSentRef.current.get(key) ?? 0;
        if (now - lastSent > COOLDOWN_MS) {
          cloudShotPushSentRef.current.set(key, now);
          void sendPushNotification({
            title: `Нет Зарядов Души — ${rep.characterName}`,
            body: `${rep.serverName} · ${rep.deviceName}`,
            tag: `cloud-soul-${rep.characterId}`,
            urgent: true,
          });
        }
      }

      if (spiritMissingNow && (!prevState || prevState.spirit)) {
        const key = `${rep.id}:spirit`;
        const lastSent = cloudShotPushSentRef.current.get(key) ?? 0;
        if (now - lastSent > COOLDOWN_MS) {
          cloudShotPushSentRef.current.set(key, now);
          void sendPushNotification({
            title: `Нет Зарядов Духа — ${rep.characterName}`,
            body: `${rep.serverName} · ${rep.deviceName}`,
            tag: `cloud-spirit-${rep.characterId}`,
            urgent: true,
          });
        }
      }

      prevCloudShotOkRef.current.set(rep.id, {
        soul: rep.soulshotsPresent,
        spirit: rep.spiritshotsPresent,
      });
    }
  }, [
    cloudSync.user,
    cloudSync.reports,
    cloudSync.deviceConfig.deviceId,
    cloudPushEnabled,
    data.settings.browserNotifications,
  ]);

  const [timerModalOpen, setTimerModalOpen] = useState(false);
  const [editingTimer, setEditingTimer] = useState<TimerItem | null>(null);
  const [timerDraft, setTimerDraft] = useState<Partial<TimerItem> | null>(null);

  const [charModalOpen, setCharModalOpen] = useState(false);
  const [editingCharacter, setEditingCharacter] = useState<Character | null>(null);
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<CharacterGroup | null>(null);
  const [selectedTrackerCharId, setSelectedTrackerCharId] = useState<string | null>(null);
  const [credentialCharIds, setCredentialCharIds] = useState<Set<string>>(() => new Set());
  const [hasDesktopUpdate, setHasDesktopUpdate] = useState(false);

  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<EventTemplate | null>(null);

  const [serverModalOpen, setServerModalOpen] = useState(false);
  const [editingServer, setEditingServer] = useState<ServerProfile | null>(null);

  const [toasts, setToasts] = useState<ActiveToast[]>([]);
  const [audioNeedsUnlock, setAudioNeedsUnlock] = useState<boolean>(
    () => getAudioContextState() === 'suspended',
  );

  const dataRef = useRef(data);
  dataRef.current = data;
  const customSoundsRef = useRef(customSounds);
  customSoundsRef.current = customSounds;
  const lastExpiredRepeatRef = useRef<Record<string, number>>({});
  const desktopHydratedRef = useRef(!isDesktopApp());
  const notifiedUpdateVersionRef = useRef<string | null>(null);

  // On Electron desktop launch, hydrate from real disk file (aden-data.json) first
  useEffect(() => {
    if (!isDesktopApp()) return;
    let active = true;
    void loadDesktopDataIfAvailable().then((diskState) => {
      if (!active) return;
      desktopHydratedRef.current = true;
      if (diskState) {
        const localSavedIds = loadDeviceTrackerCharIds(localDeviceId);
        const hydratedState =
          localSavedIds.length > 0 &&
          !(diskState.deviceTrackerCharIds && localDeviceId in diskState.deviceTrackerCharIds)
            ? {
                ...diskState,
                deviceTrackerCharIds: {
                  ...(diskState.deviceTrackerCharIds ?? {}),
                  [localDeviceId]: localSavedIds,
                },
              }
            : diskState;
        setData(hydratedState);
        if (latestCloudCharsRef.current.length > 0) {
          handleSyncCloudCharacters(latestCloudCharsRef.current, []);
        }
      } else {
        saveLocalData(dataRef.current, true);
      }
    });
    return () => {
      active = false;
    };
  }, [handleSyncCloudCharacters, localDeviceId]);

  // Persist to localStorage (and aden-data.json in Electron) on every state update
  useEffect(() => {
    saveLocalData(data, desktopHydratedRef.current);
    if (data.deviceTrackerCharIds && localDeviceId in data.deviceTrackerCharIds) {
      saveDeviceTrackerCharIds(localDeviceId, data.deviceTrackerCharIds[localDeviceId]);
    }
  }, [data, localDeviceId]);

  // Load locally saved custom audio metadata (IndexedDB or Electron disk folder)
  useEffect(() => {
    void listCustomSounds().then(setCustomSounds);
  }, []);

  const refreshCredentialIds = useCallback(async () => {
    if (!isDesktopApp() || !window.adenDesktop?.listCredentialIds) return;
    try {
      const ids = await window.adenDesktop.listCredentialIds();
      setCredentialCharIds(new Set(ids));
    } catch {
      // ignore IPC errors
    }
  }, []);

  useEffect(() => {
    void refreshCredentialIds();
  }, [refreshCredentialIds]);

  // Unlock Web Audio on first user interaction
  useEffect(() => {
    const handleGesture = () => {
      void unlockAudio().then((ok) => {
        if (ok) setAudioNeedsUnlock(false);
      });
    };
    window.addEventListener('pointerdown', handleGesture, { once: true });
    window.addEventListener('keydown', handleGesture, { once: true });
    return () => {
      window.removeEventListener('pointerdown', handleGesture);
      window.removeEventListener('keydown', handleGesture);
    };
  }, []);

  const pushToast = useCallback((toast: Omit<ActiveToast, 'id'>) => {
    const id = createId('toast');
    setToasts((prev) => [{ ...toast, id }, ...prev].slice(0, 4));
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 9000);

    const { settings } = dataRef.current;
    if (
      (toast.kind === 'lead' || toast.kind === 'expired') &&
      settings.overlayNotifications &&
      isDesktopApp() &&
      window.adenDesktop?.showOverlayToast
    ) {
      void window.adenDesktop.showOverlayToast({
        id,
        title: toast.title,
        subtitle: toast.subtitle,
        kind: toast.kind,
        durationSec: settings.overlayDurationSec,
        corner: settings.overlayCorner,
      });
    }
  }, []);

  useEffect(() => {
    const bridge = typeof window !== 'undefined' ? window.adenDesktop : undefined;
    if (!bridge?.isDesktop) return;

    const applyUpdateState = (state: {
      status: string;
      latestVersion: string | null;
      isPrerelease?: boolean;
    }) => {
      const hasUpdate = state.status === 'available' || state.status === 'downloaded';
      setHasDesktopUpdate(hasUpdate);
      if (
        hasUpdate &&
        state.latestVersion &&
        notifiedUpdateVersionRef.current !== `${state.status}:${state.latestVersion}`
      ) {
        notifiedUpdateVersionRef.current = `${state.status}:${state.latestVersion}`;
        pushToast({
          timerId: '',
          kind: 'info',
          title:
            state.status === 'downloaded'
              ? state.isPrerelease
                ? `Бета-версия v${state.latestVersion} готова`
                : `Обновление v${state.latestVersion} готово`
              : state.isPrerelease
                ? `Доступна бета-версия v${state.latestVersion}`
                : `Доступно обновление v${state.latestVersion}`,
          subtitle: 'Откройте раздел «Настройки» для установки.',
        });
      }
    };

    if (bridge.getUpdateState) {
      void bridge.getUpdateState().then(applyUpdateState);
    }
    const unsubscribe = bridge.onUpdateStatus?.(applyUpdateState);
    return () => {
      unsubscribe?.();
    };
  }, [pushToast]);

  const triggerTimerAudio = useCallback(
    async (timer: TimerItem, bypassQuietHours = false) => {
      const current = dataRef.current;
      const { settings, characters } = current;
      if (!bypassQuietHours) {
        if (timer.soundEnabled === false) return;
        if (settings.globalMuted) return;
        if (
          isWithinQuietHours(
            settings.quietHoursEnabled,
            settings.quietHoursStart,
            settings.quietHoursEnd,
            Date.now(),
          )
        ) {
          return;
        }
      }

      const assigned = getAssignedCharacters(timer, characters);
      const unmuted = assigned.filter((c) => !c.muted);

      // If timer belongs to specific characters and all of them are muted, skip sound
      if (!bypassQuietHours && timer.scope !== 'global' && assigned.length > 0 && unmuted.length === 0) {
        return;
      }

      const effectiveGlobalVol = bypassQuietHours
        ? Math.max(40, settings.globalVolume)
        : settings.globalVolume;

      if (timer.soundPreset !== 'inherit') {
        const charFactor =
          unmuted.length > 0 ? Math.max(...unmuted.map((c) => c.volume)) / 100 : 1;
        const vol = Math.round(effectiveGlobalVol * (bypassQuietHours ? 1 : charFactor));
        await playSound(timer.soundPreset, vol, settings.defaultSound);
        return;
      }

      // Inherit sound(s) from assigned unmuted characters
      if (unmuted.length > 0) {
        if (settings.queueCharacterSounds && unmuted.length > 1) {
          await playSoundSequence(
            unmuted.map((c) => ({
              sound: c.soundPreset,
              volumePercent: Math.round((c.volume / 100) * effectiveGlobalVol),
            })),
            settings.defaultSound,
          );
        } else {
          const primary = unmuted[0];
          const vol = Math.round((primary.volume / 100) * effectiveGlobalVol);
          await playSound(primary.soundPreset, vol, settings.defaultSound);
        }
      } else {
        await playSound(settings.defaultSound, effectiveGlobalVol, settings.defaultSound);
      }
    },
    [],
  );

  // Live 1-second tick + alert evaluation loop
  useEffect(() => {
    const interval = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);

      const current = dataRef.current;
      const newFired: Record<string, number> = {};
      const newLogs: AlertLogEntry[] = [];
      const rolledTimers = new Map<string, number>();
      const soundsToTrigger: TimerItem[] = [];

      for (const timer of current.timers) {
        if (timer.status !== 'active') continue;

        const timerServer = current.servers.find((s) => s.id === timer.serverId);
        const serverPrefix =
          current.servers.length > 1 && timerServer ? `${timerServer.name} · ` : '';
        const remainingMs = timer.targetTimeMs - now;
        const alertsEnabled = timer.alertEnabled !== false;
        const soundEnabled = timer.soundEnabled !== false;
        const assigned = getAssignedCharacters(timer, current.characters);
        const charNames =
          timer.scope === 'global'
            ? 'Все персонажи'
            : assigned.length > 0
              ? assigned.map((c) => c.name).join(', ')
              : 'Без персонажа';
        const soundLabel = soundEnabled
          ? resolveSoundLabel(timer.soundPreset, customSoundsRef.current)
          : 'Без звука';

        // Check lead-time alerts only when timer alerts are enabled
        if (alertsEnabled) {
          for (const leadMin of timer.leadAlertMinutes) {
            const thresholdMs = leadMin * 60 * 1000;
            const fireKey = `${timer.id}:${timer.targetTimeMs}:lead_${leadMin}`;
            if (
              remainingMs <= thresholdMs &&
              remainingMs > Math.max(0, thresholdMs - 15000) &&
              !current.firedAlerts[fireKey]
            ) {
              newFired[fireKey] = now;
              if (soundEnabled) {
                soundsToTrigger.push(timer);
              }
              const subtitle = `${serverPrefix}Через ${formatLeadMinutes(leadMin)} · ${charNames}`;
              pushToast({
                timerId: timer.id,
                title: timer.title,
                subtitle,
                kind: 'lead',
              });
              newLogs.push({
                id: createId('log'),
                serverId: timer.serverId,
                timerId: timer.id,
                timerTitle: timer.title,
                characterNames: charNames,
                alertType: 'lead',
                leadMinutes: leadMin,
                soundLabel,
                triggeredAtMs: now,
              });
              if (current.settings.browserNotifications) {
                void sendPushNotification({
                  title: timer.title,
                  body: subtitle,
                  tag: `timer-lead-${timer.id}-${leadMin}`,
                });
              }
            }
          }
        }

        // Check expiration alert and auto-rollover
        if (remainingMs <= 0) {
          const expiredKey = `${timer.id}:${timer.targetTimeMs}:expired`;
          const alreadyFired = Boolean(current.firedAlerts[expiredKey]);

          if (alertsEnabled) {
            if (!alreadyFired) {
              newFired[expiredKey] = now;
              lastExpiredRepeatRef.current[timer.id] = now;
              if (soundEnabled) {
                soundsToTrigger.push(timer);
              }
              const subtitle = `${serverPrefix}Срок истёк · ${charNames}`;
              pushToast({
                timerId: timer.id,
                title: timer.title,
                subtitle,
                kind: 'expired',
              });
              newLogs.push({
                id: createId('log'),
                serverId: timer.serverId,
                timerId: timer.id,
                timerTitle: timer.title,
                characterNames: charNames,
                alertType: 'expired',
                leadMinutes: 0,
                soundLabel,
                triggeredAtMs: now,
              });
              if (current.settings.browserNotifications) {
                void sendPushNotification({
                  title: timer.title,
                  body: subtitle,
                  tag: `timer-expired-${timer.id}`,
                  urgent: true,
                });
              }
            } else if (
              current.settings.repeatExpiredAlert &&
              timer.repeatMode === 'none'
            ) {
              const lastRepeat = lastExpiredRepeatRef.current[timer.id] ?? 0;
              if (now - lastRepeat >= current.settings.alertRepeatSec * 1000) {
                lastExpiredRepeatRef.current[timer.id] = now;
                if (soundEnabled) {
                  soundsToTrigger.push(timer);
                }
              }
            }
          }

          // Always auto-cycle weekly schedules, top-of-hour events (e.g. Snow Alpaca),
          // and recurring interval timers even when sound alerts are disabled
          if (
            timer.repeatMode === 'weekly_schedule' &&
            timer.weeklySchedule &&
            timer.weeklySchedule.slots.length > 0
          ) {
            const nextMs = getNextWeeklyOccurrenceMs(
              timer.weeklySchedule,
              now + 1500,
              timerServer?.defaultTimezone ?? current.settings.serverTimezone,
            );
            if (nextMs !== null) {
              rolledTimers.set(timer.id, nextMs);
            }
          } else if (timer.alignToTopOfHour && timer.repeatMode === 'hourly') {
            rolledTimers.set(timer.id, getNextTopOfHourMs(now + 1500));
          } else {
            const repeatSec = getRepeatIntervalSec(timer);
            if (repeatSec > 0) {
              let nextTarget = timer.targetTimeMs + repeatSec * 1000;
              while (nextTarget <= now) {
                nextTarget += repeatSec * 1000;
              }
              rolledTimers.set(timer.id, nextTarget);
            }
          }
        }
      }

      // Evaluate character boost alerts (Premium Account + custom server bonuses)
      const boostSoundsToTrigger: Character[] = [];
      for (const ch of current.characters) {
        const chServer = current.servers.find((s) => s.id === ch.serverId);
        const chSrvPrefix =
          current.servers.length > 1 && chServer ? `${chServer.name} · ` : '';
        const chSoundLabel = resolveSoundLabel(ch.soundPreset, customSoundsRef.current);
        const serverBonuses = chServer?.bonusDefinitions ?? [];
        const boostItems = [
          {
            key: 'premiumAccount',
            label: 'Премиум аккаунт',
            boost: ch.premiumAccount,
          },
          ...serverBonuses.map((def) => ({
            key: def.id,
            label: def.label,
            boost: getCharacterBoost(ch, def.id),
          })),
        ];
        for (const def of boostItems) {
          const boost = def.boost;
          if (!boost?.active || boost.expiresAtMs === null) continue;
          const remainingMs = boost.expiresAtMs - now;

          // Lead alerts: 24h and 1h before expiration
          for (const leadMin of [1440, 60]) {
            const thresholdMs = leadMin * 60 * 1000;
            const fireKey = `boost:${ch.id}:${def.key}:${boost.expiresAtMs}:lead_${leadMin}`;
            if (
              remainingMs <= thresholdMs &&
              remainingMs > Math.max(0, thresholdMs - 15000) &&
              !current.firedAlerts[fireKey]
            ) {
              newFired[fireKey] = now;
              boostSoundsToTrigger.push(ch);
              const title = `${def.label} — ${ch.name}`;
              const subtitle = `${chSrvPrefix}Истекает через ${formatLeadMinutes(leadMin)}`;
              pushToast({ timerId: '', title, subtitle, kind: 'lead' });
              newLogs.push({
                id: createId('log'),
                serverId: ch.serverId,
                timerId: '',
                timerTitle: def.label,
                characterNames: ch.name,
                alertType: 'lead',
                leadMinutes: leadMin,
                soundLabel: chSoundLabel,
                triggeredAtMs: now,
              });
              if (current.settings.browserNotifications) {
                void sendPushNotification({
                  title,
                  body: subtitle,
                  tag: `boost-lead-${ch.id}-${def.key}-${leadMin}`,
                });
              }
            }
          }

          // Expired alert
          if (remainingMs <= 0) {
            const expiredKey = `boost:${ch.id}:${def.key}:${boost.expiresAtMs}:expired`;
            if (!current.firedAlerts[expiredKey]) {
              newFired[expiredKey] = now;
              boostSoundsToTrigger.push(ch);
              const title = `${def.label} — ${ch.name}`;
              const subtitle = `${chSrvPrefix}Срок действия истёк`;
              pushToast({ timerId: '', title, subtitle, kind: 'expired' });
              newLogs.push({
                id: createId('log'),
                serverId: ch.serverId,
                timerId: '',
                timerTitle: def.label,
                characterNames: ch.name,
                alertType: 'expired',
                leadMinutes: 0,
                soundLabel: chSoundLabel,
                triggeredAtMs: now,
              });
              if (current.settings.browserNotifications) {
                void sendPushNotification({
                  title,
                  body: subtitle,
                  tag: `boost-expired-${ch.id}-${def.key}`,
                  urgent: true,
                });
              }
            }
          }
        }
      }

      if (soundsToTrigger.length > 0) {
        void triggerTimerAudio(soundsToTrigger[0], false);
      } else if (
        boostSoundsToTrigger.length > 0 &&
        !current.settings.globalMuted &&
        !isWithinQuietHours(
          current.settings.quietHoursEnabled,
          current.settings.quietHoursStart,
          current.settings.quietHoursEnd,
          now,
        )
      ) {
        const ch = boostSoundsToTrigger[0];
        if (!ch.muted) {
          const vol = Math.round((ch.volume / 100) * current.settings.globalVolume);
          void playSound(ch.soundPreset, vol, current.settings.defaultSound);
        }
      }

      if (
        Object.keys(newFired).length > 0 ||
        newLogs.length > 0 ||
        rolledTimers.size > 0
      ) {
        const rolledIds = Array.from(rolledTimers.keys());
        const previewDeductions =
          rolledIds.length > 0
            ? applyTimerDeductionsToCharacters(
                current.characters,
                current.timers,
                rolledIds,
                now,
              )
            : null;
        if (previewDeductions?.changed) {
          for (const ev of previewDeductions.events) {
            pushToast({
              timerId: '',
              title: ev.isLow
                ? `Мало: ${ev.consumableName} (${ev.charName})`
                : `Списано: ${ev.consumableName} (−${ev.deducted})`,
              subtitle: `${ev.charName} · таймер «${ev.timerTitle}» · осталось ${ev.remaining}`,
              kind: ev.isLow ? 'lead' : 'info',
            });
          }
        }
        setData((prev) => {
          const nextDed =
            rolledIds.length > 0
              ? applyTimerDeductionsToCharacters(prev.characters, prev.timers, rolledIds, now)
              : null;
          return {
            ...prev,
            firedAlerts: { ...prev.firedAlerts, ...newFired },
            alertLogs: [...newLogs, ...prev.alertLogs].slice(0, 100),
            timers:
              rolledTimers.size > 0
                ? prev.timers.map((t) =>
                    rolledTimers.has(t.id)
                      ? { ...t, targetTimeMs: rolledTimers.get(t.id)! }
                      : t,
                  )
                : prev.timers,
            characters: nextDed?.changed ? nextDed.characters : prev.characters,
          };
        });
      }
    }, 1000);

    return () => window.clearInterval(interval);
  }, [pushToast, triggerTimerAudio]);

  // Active server derived slices
  const activeServer: ServerProfile =
    data.servers.find((s) => s.id === data.activeServerId) ?? data.servers[0];
  const activeBonusDefs = activeServer.bonusDefinitions ?? [];
  const boostThresholds = extractBoostThresholds(data.settings);
  const activeCharacters = data.characters.filter((c) => c.serverId === activeServer.id);
  const activeTrackerCharacters = activeCharacters.filter((c) =>
    currentDeviceTrackerIdSet.has(c.id),
  );
  const activeGroups = (data.characterGroups ?? []).filter((g) => g.serverId === activeServer.id);
  const activeTimers = data.timers.filter((t) => t.serverId === activeServer.id);
  const activeAlertLogs = data.alertLogs.filter((l) => l.serverId === activeServer.id);

  // Sync UI theme ('l2' default vs 'default' classic slate) onto <html data-ui-theme> and localStorage
  const activeUiTheme = data.settings.uiTheme === 'default' ? 'default' : 'l2';
  useEffect(() => {
    document.documentElement.setAttribute('data-ui-theme', activeUiTheme);
    try {
      window.localStorage.setItem('aden_ui_theme', activeUiTheme);
    } catch {
      // ignore storage errors
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', activeUiTheme === 'l2' ? '#0B0A08' : '#0C0F14');
    }
  }, [activeUiTheme]);

  // Rolling 15-second Adena/hour sampler + independent 24-hour Adena ledger across all characters on the active server
  const [adenaRateSamples, setAdenaRateSamples] = useState<AdenaRateSample[]>(() =>
    loadAdenaRateSamples(activeServer.id),
  );
  const [adena24hSamples, setAdena24hSamples] = useState<AdenaRateSample[]>(() =>
    loadAdena24hSamples(activeServer.id),
  );

  useEffect(() => {
    const serverId = activeServer.id;
    const captureRateNow = (prev?: AdenaRateSample[]) => {
      const serverChars = dataRef.current.characters.filter((c) => c.serverId === serverId);
      return recordAdenaRateSample(serverId, serverChars, Date.now(), prev);
    };
    const capture24hNow = (prev?: AdenaRateSample[]) => {
      const serverChars = dataRef.current.characters.filter((c) => c.serverId === serverId);
      return recordAdena24hSample(serverId, serverChars, Date.now(), prev);
    };

    const initialRate = loadAdenaRateSamples(serverId);
    setAdenaRateSamples(captureRateNow(initialRate));
    const initial24h = loadAdena24hSamples(serverId);
    setAdena24hSamples(capture24hNow(initial24h));

    const timer = window.setInterval(() => {
      setAdenaRateSamples((prev) => captureRateNow(prev));
      setAdena24hSamples((prev) => capture24hNow(prev));
    }, ADENA_RATE_SAMPLE_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [activeServer.id]);

  // Map of characterId -> source PC label for characters actively live-tracked right now (local + cloud)
  const liveTrackedByCharId = useMemo(() => {
    const map = new Map<string, string>();
    for (const id of multiTracker.activeCharIds) {
      map.set(id, 'Этот ПК');
    }
    const freshCutoffMs = 3 * 60 * 1000;
    for (const rep of cloudSync.reports) {
      if (map.has(rep.characterId)) continue;
      const ts = rep.updatedAtMs || rep.sourceUpdatedAtMs || 0;
      if (rep.pollingActive && ts > 0 && nowMs - ts < freshCutoffMs) {
        map.set(rep.characterId, rep.deviceName || 'Другой ПК');
      }
    }
    return map;
  }, [multiTracker.activeCharIds, cloudSync.reports, nowMs]);

  const handleResetAdenaRate = useCallback(() => {
    const serverId = dataRef.current.activeServerId;
    const serverChars = dataRef.current.characters.filter((c) => c.serverId === serverId);
    setAdenaRateSamples(resetAdenaRateSamples(serverId, serverChars, Date.now()));
  }, []);

  const handleResetAdena24h = useCallback(() => {
    const serverId = dataRef.current.activeServerId;
    const serverChars = dataRef.current.characters.filter((c) => c.serverId === serverId);
    setAdena24hSamples(resetAdena24hSamples(serverId, serverChars, Date.now()));
  }, []);
  const activeHiddenSet = new Set(activeServer.hiddenTemplateIds ?? []);
  const activeTemplates = data.templates
    .filter((tpl) => !tpl.serverId || tpl.serverId === activeServer.id)
    .map((tpl) =>
      activeHiddenSet.has(tpl.id) || tpl.hidden ? { ...tpl, hidden: true } : tpl,
    );

  // Initialize native Android status bar, notification channel, and hardware back button
  const nativeModalStateRef = useRef({
    timerModalOpen,
    charModalOpen,
    groupModalOpen,
    helpOpen,
  });
  nativeModalStateRef.current = {
    timerModalOpen,
    charModalOpen,
    groupModalOpen,
    helpOpen,
  };

  useEffect(() => {
    if (!isNativeMobileApp()) return;
    void initNativeAndroidChrome();

    let disposed = false;
    let removeBackListener: (() => Promise<void>) | null = null;
    void CapApp.addListener('backButton', () => {
      const m = nativeModalStateRef.current;
      if (m.timerModalOpen) {
        setTimerModalOpen(false);
        return;
      }
      if (m.charModalOpen) {
        setCharModalOpen(false);
        return;
      }
      if (m.groupModalOpen) {
        setGroupModalOpen(false);
        return;
      }
      if (m.helpOpen) {
        setHelpOpen(false);
        return;
      }
      void CapApp.minimizeApp();
    }).then((handle) => {
      if (disposed) {
        void handle.remove();
      } else {
        removeBackListener = () => handle.remove();
      }
    });

    return () => {
      disposed = true;
      void removeBackListener?.();
    };
  }, []);

  // Keep native Android OS notification schedule synchronized with active timers
  useEffect(() => {
    if (!isNativeMobileApp()) return;
    void syncNativeTimerNotifications(
      activeTimers,
      activeCharacters,
      activeServer.name,
      data.settings.browserNotifications,
    );
  }, [
    activeTimers,
    activeCharacters,
    activeServer.name,
    data.settings.browserNotifications,
  ]);

  const handleImportCloudReport = useCallback(
    (report: SyncedTrackerReportRecord) => {
      const now = Date.now();
      let updatedExisting = false;

      setData((prev) => {
        const targetServer =
          prev.servers.find(
            (s) => s.name.trim().toLowerCase() === report.serverName.trim().toLowerCase(),
          ) ??
          prev.servers.find((s) => s.id === prev.activeServerId) ??
          prev.servers[0];

        const matchIdx = prev.characters.findIndex(
          (c) =>
            c.name.trim().toLowerCase() === report.characterName.trim().toLowerCase() &&
            (c.serverId === targetServer.id ||
              c.server.trim().toLowerCase() === report.serverName.trim().toLowerCase()),
        );

        const buildConsumables = () =>
          report.consumables.map((item) => ({
            id: createId('cns'),
            name: item.name,
            count: item.count,
            lowThreshold: item.lowThreshold,
            trackingMode: 'manual' as const,
            lastSyncedAtMs: report.sourceUpdatedAtMs || now,
          }));

        if (matchIdx >= 0) {
          updatedExisting = true;
          const existing = prev.characters[matchIdx];
          const prevTracker = getOrCreateTracker(existing);
          const nextTracker: CharacterTrackerState = {
            ...prevTracker,
            combatType: report.combatType,
            expPercent: report.expPercent,
            adena: report.adena,
            coins: report.coins,
            soulshots: report.soulshotsPresent ? Math.max(99, prevTracker.soulshots || 99) : 0,
            spiritshots: report.spiritshotsPresent
              ? Math.max(99, prevTracker.spiritshots || 99)
              : 0,
            consumables:
              report.consumables.length > 0 ? buildConsumables() : prevTracker.consumables,
            updatedAtMs: report.sourceUpdatedAtMs || now,
          };
          const nextChars = prev.characters.map((ch, idx) =>
            idx === matchIdx
              ? {
                  ...ch,
                  level: report.level,
                  charClass: report.charClass || ch.charClass,
                  tracker: nextTracker,
                }
              : ch,
          );
          return { ...prev, characters: nextChars };
        }

        const newChar: Character = {
          id: createId('chr'),
          serverId: targetServer.id,
          name: report.characterName,
          server: targetServer.name,
          charClass: report.charClass || '',
          level: report.level,
          colorHex: report.colorHex || '#D4A14A',
          crest: 'monogram',
          soundPreset: prev.settings.defaultSound,
          volume: 85,
          muted: false,
          notes: `Импортировано из облака (${report.deviceName})`,
          createdAtMs: now,
          tracker: {
            combatType: report.combatType,
            expPercent: report.expPercent,
            expRaw: null,
            adena: report.adena,
            coins: report.coins,
            soulshots: report.soulshotsPresent ? 99 : 0,
            spiritshots: report.spiritshotsPresent ? 99 : 0,
            consumables: buildConsumables(),
            history: [],
            updatedAtMs: report.sourceUpdatedAtMs || now,
          },
        };
        return {
          ...prev,
          characters: [...prev.characters, newChar],
        };
      });

      pushToast({
        timerId: '',
        title: updatedExisting
          ? `Обновлён: ${report.characterName}`
          : `Добавлен: ${report.characterName}`,
        subtitle: `Данные трекера загружены с устройства «${report.deviceName}»`,
        kind: 'info',
      });
    },
    [pushToast],
  );

  // Server profile handlers
  const handleSelectServer = (serverId: string) => {
    setData((prev) =>
      prev.servers.some((s) => s.id === serverId)
        ? { ...prev, activeServerId: serverId }
        : prev,
    );
  };

  const buildArcaneTimersForServer = (
    serverId: string,
    _region: 'eu' | 'br',
    sourceTemplates: EventTemplate[],
    targetCharIds: string[] = [],
    isGlobal = true,
  ): TimerItem[] => {
    const now = Date.now();
    const currentArcane = sourceTemplates.filter((tpl) => tpl.id.startsWith('aw-'));
    const selectedTemplates =
      currentArcane.length > 0
        ? currentArcane.filter((tpl) => !tpl.hidden)
        : ARCANEWORLD_EVENT_TEMPLATES;

    return selectedTemplates.map((tpl) => {
      const scheduleWithTz = cloneWeeklySchedule(tpl.weeklySchedule, 'utc+3');
      const isTopOfHour = Boolean(tpl.alignToTopOfHour && tpl.repeatMode === 'hourly');
      const nextMs =
        getNextWeeklyOccurrenceMs(scheduleWithTz, now, 'utc+3') ??
        (isTopOfHour ? getNextTopOfHourMs(now) : now + tpl.defaultDurationSec * 1000);
      return {
        id: createId('tmr'),
        serverId,
        title: stripEventGroupLabel(tpl.title),
        category: tpl.category,
        scope: isGlobal ? 'global' : targetCharIds.length > 1 ? 'multi' : 'single',
        characterIds: isGlobal ? [] : targetCharIds,
        targetTimeMs: nextMs,
        durationSec: Math.max(60, Math.round((nextMs - now) / 1000)),
        repeatMode: tpl.repeatMode,
        repeatIntervalSec: tpl.repeatIntervalSec,
        ...(isTopOfHour ? { alignToTopOfHour: true } : {}),
        weeklySchedule: scheduleWithTz,
        leadAlertMinutes: [...tpl.leadAlertMinutes],
        soundPreset: tpl.recommendedSound,
        alertEnabled: true,
        status: 'active',
        pausedRemainingSec: 0,
        notes: tpl.description,
        createdAtMs: now,
      };
    });
  };

  const handleSaveServer = (server: ServerProfile, preset?: NewServerPreset) => {
    const isNew = !dataRef.current.servers.some((s) => s.id === server.id);
    setData((prev) => {
      const exists = prev.servers.some((s) => s.id === server.id);
      const nextServers = exists
        ? prev.servers.map((s) => (s.id === server.id ? server : s))
        : [...prev.servers, server];
      const nextChars = exists
        ? prev.characters.map((c) =>
            c.serverId === server.id ? { ...c, server: server.name } : c,
          )
        : prev.characters;
      let extraTimers: TimerItem[] = [];
      if (!exists && (preset === 'aw-eu' || preset === 'aw-br')) {
        extraTimers = buildArcaneTimersForServer(
          server.id,
          preset === 'aw-eu' ? 'eu' : 'br',
          prev.templates,
        );
      }
      return {
        ...prev,
        servers: nextServers,
        activeServerId: !exists ? server.id : prev.activeServerId,
        characters: nextChars,
        timers: extraTimers.length > 0 ? [...extraTimers, ...prev.timers] : prev.timers,
      };
    });
    pushToast({
      timerId: '',
      title: isNew ? 'Сервер добавлен' : 'Сервер обновлён',
      subtitle: server.name,
      kind: 'info',
    });
  };

  const handleDuplicateServer = (source: ServerProfile) => {
    const copy: ServerProfile = {
      ...source,
      id: createId('srv'),
      name: `${source.name} (копия)`.slice(0, 40),
      hiddenTemplateIds: [...(source.hiddenTemplateIds ?? [])],
      createdAtMs: Date.now(),
    };
    setData((prev) => ({
      ...prev,
      servers: [...prev.servers, copy],
      activeServerId: copy.id,
    }));
    pushToast({
      timerId: '',
      title: 'Сервер продублирован',
      subtitle: copy.name,
      kind: 'info',
    });
  };

  const handleDeleteServer = (serverId: string) => {
    const current = dataRef.current;
    if (current.servers.length <= 1) return;
    const removedChars = current.characters.filter((c) => c.serverId === serverId);
    const removedCharIds = new Set(removedChars.map((c) => c.id));
    if (isDesktopApp() && window.adenDesktop?.deleteCredentials && removedChars.length > 0) {
      for (const ch of removedChars) {
        void window.adenDesktop.deleteCredentials(ch.id);
      }
      setCredentialCharIds((prev) => {
        const next = new Set(prev);
        for (const id of removedCharIds) next.delete(id);
        return next;
      });
    }
    const targetName = current.servers.find((s) => s.id === serverId)?.name ?? '';
    setData((prev) => {
      const remainingServers = prev.servers.filter((s) => s.id !== serverId);
      if (remainingServers.length === 0) return prev;
      return {
        ...prev,
        servers: remainingServers,
        activeServerId:
          prev.activeServerId === serverId ? remainingServers[0].id : prev.activeServerId,
        characters: prev.characters.filter((c) => c.serverId !== serverId),
        characterGroups: (prev.characterGroups ?? []).filter((g) => g.serverId !== serverId),
        deviceTrackerCharIds: prev.deviceTrackerCharIds
          ? Object.fromEntries(
              Object.entries(prev.deviceTrackerCharIds).map(([devId, ids]) => [
                devId,
                ids.filter((id) => !removedCharIds.has(id)),
              ]),
            )
          : prev.deviceTrackerCharIds,
        timers: prev.timers.filter((t) => t.serverId !== serverId),
        templates: prev.templates.filter((tpl) => tpl.serverId !== serverId),
        alertLogs: prev.alertLogs.filter((l) => l.serverId !== serverId),
      };
    });
    pushToast({
      timerId: '',
      title: 'Сервер удалён',
      subtitle: targetName,
      kind: 'info',
    });
  };

  // Handlers
  const openNewTimer = (draft?: Partial<TimerItem>) => {
    setEditingTimer(null);
    setTimerDraft(draft ?? null);
    setTimerModalOpen(true);
  };

  const openEditTimer = (timer: TimerItem) => {
    setEditingTimer(timer);
    setTimerDraft(null);
    setTimerModalOpen(true);
  };

  const handleSaveTimer = (timer: TimerItem) => {
    const normalized: TimerItem = {
      ...timer,
      title: stripEventGroupLabel(timer.title).slice(0, 80),
      notes: stripEventGroupLabel(timer.notes).slice(0, 300),
      serverId: timer.serverId ?? activeServer.id,
    };
    setData((prev) => {
      const exists = prev.timers.some((t) => t.id === normalized.id);
      return {
        ...prev,
        timers: exists
          ? prev.timers.map((t) => (t.id === normalized.id ? normalized : t))
          : [normalized, ...prev.timers],
      };
    });
    pushToast({
      timerId: '',
      title: 'Таймер сохранён',
      subtitle: normalized.title,
      kind: 'info',
    });
  };

  const handleDeleteTimer = (timerId: string) => {
    setData((prev) => ({
      ...prev,
      timers: prev.timers.filter((t) => t.id !== timerId),
    }));
  };

  const handleTogglePause = (timerId: string) => {
    const now = Date.now();
    setData((prev) => ({
      ...prev,
      timers: prev.timers.map((t) => {
        if (t.id !== timerId) return t;
        if (t.status === 'paused') {
          return {
            ...t,
            status: 'active',
            targetTimeMs: now + Math.max(1, t.pausedRemainingSec) * 1000,
            pausedRemainingSec: 0,
          };
        }
        return {
          ...t,
          status: 'paused',
          pausedRemainingSec: Math.max(0, Math.round((t.targetTimeMs - now) / 1000)),
        };
      }),
    }));
  };

  const handleResetTimer = (timerId: string) => {
    const now = Date.now();
    delete lastExpiredRepeatRef.current[timerId];
    const current = dataRef.current;
    const previewDeductions = applyTimerDeductionsToCharacters(
      current.characters,
      current.timers,
      [timerId],
      now,
    );
    setData((prev) => {
      const nextDed = applyTimerDeductionsToCharacters(
        prev.characters,
        prev.timers,
        [timerId],
        now,
      );
      return {
        ...prev,
        characters: nextDed.changed ? nextDed.characters : prev.characters,
        timers: prev.timers.map((t) => {
          if (t.id !== timerId) return t;
          const srvTz =
            prev.servers.find((s) => s.id === t.serverId)?.defaultTimezone ??
            prev.settings.serverTimezone;
          if (
            t.repeatMode === 'weekly_schedule' &&
            t.weeklySchedule &&
            t.weeklySchedule.slots.length > 0
          ) {
            const nextMs =
              getNextWeeklyOccurrenceMs(
                t.weeklySchedule,
                now + 1000,
                srvTz,
              ) ?? now + Math.max(60, t.durationSec || 3600) * 1000;
            return {
              ...t,
              status: 'active',
              targetTimeMs: nextMs,
              pausedRemainingSec: 0,
            };
          }
          if (t.alignToTopOfHour && t.repeatMode === 'hourly') {
            const nextMs = getNextTopOfHourMs(now + 1000);
            return {
              ...t,
              status: 'active',
              targetTimeMs: nextMs,
              durationSec: Math.max(60, Math.round((nextMs - now) / 1000)),
              pausedRemainingSec: 0,
            };
          }
          return {
            ...t,
            status: 'active',
            targetTimeMs: now + Math.max(60, t.durationSec || 3600) * 1000,
            pausedRemainingSec: 0,
          };
        }),
      };
    });
    if (previewDeductions.changed) {
      for (const ev of previewDeductions.events) {
        pushToast({
          timerId: '',
          title: ev.isLow
            ? `Мало: ${ev.consumableName} (${ev.charName})`
            : `Списано: ${ev.consumableName} (−${ev.deducted})`,
          subtitle: `${ev.charName} · таймер «${ev.timerTitle}» · осталось ${ev.remaining}`,
          kind: ev.isLow ? 'lead' : 'info',
        });
      }
    }
  };

  const handleExtendTimer = (timerId: string, extraSec: number) => {
    const now = Date.now();
    setData((prev) => ({
      ...prev,
      timers: prev.timers.map((t) => {
        if (t.id !== timerId) return t;
        if (t.status === 'paused') {
          return { ...t, pausedRemainingSec: t.pausedRemainingSec + extraSec };
        }
        const base = Math.max(now, t.targetTimeMs);
        return { ...t, targetTimeMs: base + extraSec * 1000 };
      }),
    }));
  };

  const handleBulkTimerAction = (
    ids: string[],
    action: 'pause' | 'resume' | 'reset' | 'delete',
  ) => {
    const idSet = new Set(ids);
    const now = Date.now();
    if (action === 'delete') {
      setData((prev) => ({
        ...prev,
        timers: prev.timers.filter((t) => !idSet.has(t.id)),
      }));
      return;
    }
    setData((prev) => ({
      ...prev,
      timers: prev.timers.map((t) => {
        if (!idSet.has(t.id)) return t;
        if (action === 'pause' && t.status !== 'paused') {
          return {
            ...t,
            status: 'paused',
            pausedRemainingSec: Math.max(0, Math.round((t.targetTimeMs - now) / 1000)),
          };
        }
        if (action === 'resume' && t.status === 'paused') {
          return {
            ...t,
            status: 'active',
            targetTimeMs: now + Math.max(1, t.pausedRemainingSec) * 1000,
            pausedRemainingSec: 0,
          };
        }
        if (action === 'reset') {
          return {
            ...t,
            status: 'active',
            targetTimeMs: now + Math.max(60, t.durationSec || 3600) * 1000,
            pausedRemainingSec: 0,
          };
        }
        return t;
      }),
    }));
  };

  const handleSaveCharacter = (character: Character, selectedGroupIds?: string[]) => {
    setData((prev) => {
      const targetSrvId = character.serverId ?? prev.activeServerId;
      const targetSrv = prev.servers.find((s) => s.id === targetSrvId);
      const normalized: Character = {
        ...character,
        serverId: targetSrvId,
        server: targetSrv?.name ?? character.server,
      };
      const exists = prev.characters.some((c) => c.id === normalized.id);
      const nextCharacters = exists
        ? prev.characters.map((c) => (c.id === normalized.id ? normalized : c))
        : [...prev.characters, normalized];

      let nextGroups = prev.characterGroups ?? [];
      if (selectedGroupIds !== undefined) {
        const chosenSet = new Set(selectedGroupIds);
        nextGroups = nextGroups.map((g) => {
          if (g.serverId !== targetSrvId) {
            // If the character changed servers, remove them from other servers' groups
            return g.characterIds.includes(normalized.id)
              ? { ...g, characterIds: g.characterIds.filter((id) => id !== normalized.id) }
              : g;
          }
          const hasChar = g.characterIds.includes(normalized.id);
          const shouldHave = chosenSet.has(g.id);
          if (shouldHave && !hasChar) {
            return { ...g, characterIds: [...g.characterIds, normalized.id] };
          }
          if (!shouldHave && hasChar) {
            return { ...g, characterIds: g.characterIds.filter((id) => id !== normalized.id) };
          }
          return g;
        });
      }

      return {
        ...prev,
        characters: nextCharacters,
        characterGroups: nextGroups,
      };
    });
  };

  const handleSaveGroup = (group: CharacterGroup) => {
    const isNew = !(dataRef.current.characterGroups ?? []).some((g) => g.id === group.id);
    setData((prev) => {
      const existing = prev.characterGroups ?? [];
      const exists = existing.some((g) => g.id === group.id);
      return {
        ...prev,
        characterGroups: exists
          ? existing.map((g) => (g.id === group.id ? group : g))
          : [...existing, group],
      };
    });
    pushToast({
      timerId: '',
      title: isNew ? 'Группа создана' : 'Группа обновлена',
      subtitle: `${group.name} · персонажей: ${group.characterIds.length}`,
      kind: 'info',
    });
  };

  const handleDeleteGroup = (groupId: string) => {
    const target = (dataRef.current.characterGroups ?? []).find((g) => g.id === groupId);
    setData((prev) => ({
      ...prev,
      characterGroups: (prev.characterGroups ?? []).filter((g) => g.id !== groupId),
    }));
    if (target) {
      pushToast({
        timerId: '',
        title: 'Группа удалена',
        subtitle: target.name,
        kind: 'info',
      });
    }
  };

  const handleDeleteCharacter = (charId: string) => {
    multiTracker.stopCharLive(charId);
    setData((prev) => ({
      ...prev,
      characters: prev.characters.filter((c) => c.id !== charId),
      characterGroups: (prev.characterGroups ?? []).map((g) => ({
        ...g,
        characterIds: g.characterIds.filter((id) => id !== charId),
      })),
      deviceTrackerCharIds: prev.deviceTrackerCharIds
        ? Object.fromEntries(
            Object.entries(prev.deviceTrackerCharIds).map(([devId, ids]) => [
              devId,
              ids.filter((id) => id !== charId),
            ]),
          )
        : prev.deviceTrackerCharIds,
      timers: prev.timers.map((t) => ({
        ...t,
        characterIds: t.characterIds.filter((id) => id !== charId),
      })),
    }));
    void cloudSync.deleteCharacterFromCloud(charId);
    if (isDesktopApp() && window.adenDesktop?.deleteCredentials) {
      void window.adenDesktop.deleteCredentials(charId);
      setCredentialCharIds((prev) => {
        if (!prev.has(charId)) return prev;
        const next = new Set(prev);
        next.delete(charId);
        return next;
      });
    }
  };

  const handleOpenCabinet = async (ch: Character) => {
    if (!isDesktopApp() || !window.adenDesktop?.openCabinetWindow) {
      pushToast({
        timerId: '',
        title: 'Доступно в настольной версии',
        subtitle: 'Изолированное окно входа работает только в приложении для ПК.',
        kind: 'info',
      });
      return;
    }
    try {
      const res = await window.adenDesktop.openCabinetWindow({
        charId: ch.id,
        charName: ch.name,
      });
      if (!res.ok) {
        pushToast({
          timerId: '',
          title: 'Не удалось открыть кабинет',
          subtitle: res.error || 'Проверьте настройки входа в профиле персонажа.',
          kind: 'expired',
        });
      }
    } catch {
      pushToast({
        timerId: '',
        title: 'Ошибка открытия окна',
        subtitle: 'Не удалось запустить изолированное окно входа.',
        kind: 'expired',
      });
    }
  };

  const handleToggleCharacterMute = (charId: string) => {
    setData((prev) => ({
      ...prev,
      characters: prev.characters.map((c) =>
        c.id === charId ? { ...c, muted: !c.muted } : c,
      ),
    }));
  };

  const handleCharacterVolumeChange = (charId: string, volume: number) => {
    setData((prev) => ({
      ...prev,
      characters: prev.characters.map((c) =>
        c.id === charId ? { ...c, volume } : c,
      ),
    }));
  };

  const handleExtendCharacterBoost = (
    charId: string,
    kind: CharacterBoostKind,
    durationMs: number,
    mode: 'add' | 'set' = 'add',
  ) => {
    const now = Date.now();
    setData((prev) => ({
      ...prev,
      characters: prev.characters.map((c) => {
        if (c.id !== charId) return c;
        if (kind === 'premiumAccount') {
          const current = c.premiumAccount;
          const baseMs =
            mode === 'add' && current?.active && current.expiresAtMs && current.expiresAtMs > now
              ? current.expiresAtMs
              : now;
          return {
            ...c,
            premiumAccount: { active: true, expiresAtMs: baseMs + durationMs },
          };
        }
        const current = getCharacterBoost(c, kind);
        const baseMs =
          mode === 'add' && current?.active && current.expiresAtMs && current.expiresAtMs > now
            ? current.expiresAtMs
            : now;
        const nextStatus = { active: true, expiresAtMs: baseMs + durationMs };
        return {
          ...c,
          customBoosts: { ...(c.customBoosts ?? {}), [kind]: nextStatus },
          ...(kind === 'king_rune' ? { kingRune: nextStatus } : {}),
        };
      }),
    }));
  };

  const handleClearCharacterBoost = (charId: string, kind: CharacterBoostKind) => {
    const cleared = { active: false, expiresAtMs: null };
    setData((prev) => ({
      ...prev,
      characters: prev.characters.map((c) => {
        if (c.id !== charId) return c;
        if (kind === 'premiumAccount') {
          return { ...c, premiumAccount: cleared };
        }
        return {
          ...c,
          customBoosts: { ...(c.customBoosts ?? {}), [kind]: cleared },
          ...(kind === 'king_rune' ? { kingRune: cleared } : {}),
        };
      }),
    }));
  };

  const handleSaveServerTrackerCharIds = (nextTrackedIdsForServer: string[]) => {
    const serverCharIds = new Set(activeCharacters.map((c) => c.id));
    const nextServerSet = new Set(
      nextTrackedIdsForServer.filter((id) => serverCharIds.has(id)),
    );
    // Stop live polling on any character removed from this device's tracker
    for (const prevId of currentDeviceTrackerIds) {
      if (serverCharIds.has(prevId) && !nextServerSet.has(prevId)) {
        multiTracker.stopCharLive(prevId);
      }
    }
    setData((prev) => {
      const existing =
        prev.deviceTrackerCharIds && localDeviceId in prev.deviceTrackerCharIds
          ? prev.deviceTrackerCharIds[localDeviceId]
          : loadDeviceTrackerCharIds(localDeviceId);
      const otherServerIds = existing.filter((id) => !serverCharIds.has(id));
      const mergedIds = Array.from(new Set([...otherServerIds, ...nextServerSet]));
      saveDeviceTrackerCharIds(localDeviceId, mergedIds);
      return {
        ...prev,
        deviceTrackerCharIds: {
          ...(prev.deviceTrackerCharIds ?? {}),
          [localDeviceId]: mergedIds,
        },
      };
    });
    if (nextServerSet.size > 0 && (!selectedTrackerCharId || !nextServerSet.has(selectedTrackerCharId))) {
      setSelectedTrackerCharId(Array.from(nextServerSet)[0]);
    }
    pushToast({
      timerId: '',
      title: 'Список трекера обновлён',
      subtitle: `${cloudSync.deviceConfig.deviceName} · персонажей в трекере: ${nextServerSet.size}`,
      kind: 'info',
    });
  };

  const handleRemoveFromTracker = (charId: string) => {
    const chName = dataRef.current.characters.find((c) => c.id === charId)?.name ?? '';
    multiTracker.stopCharLive(charId);
    setData((prev) => {
      const existing =
        prev.deviceTrackerCharIds && localDeviceId in prev.deviceTrackerCharIds
          ? prev.deviceTrackerCharIds[localDeviceId]
          : loadDeviceTrackerCharIds(localDeviceId);
      const nextIds = existing.filter((id) => id !== charId);
      saveDeviceTrackerCharIds(localDeviceId, nextIds);
      return {
        ...prev,
        deviceTrackerCharIds: {
          ...(prev.deviceTrackerCharIds ?? {}),
          [localDeviceId]: nextIds,
        },
      };
    });
    if (chName) {
      pushToast({
        timerId: '',
        title: `Убран из трекера: ${chName}`,
        subtitle: `Сохранено для устройства «${cloudSync.deviceConfig.deviceName}»`,
        kind: 'info',
      });
    }
  };

  const handleOpenCharacterTracker = (ch: Character) => {
    if (!currentDeviceTrackerIdSet.has(ch.id)) {
      setData((prev) => {
        const existing =
          prev.deviceTrackerCharIds && localDeviceId in prev.deviceTrackerCharIds
            ? prev.deviceTrackerCharIds[localDeviceId]
            : loadDeviceTrackerCharIds(localDeviceId);
        const nextIds = Array.from(new Set([...existing, ch.id]));
        saveDeviceTrackerCharIds(localDeviceId, nextIds);
        return {
          ...prev,
          deviceTrackerCharIds: {
            ...(prev.deviceTrackerCharIds ?? {}),
            [localDeviceId]: nextIds,
          },
        };
      });
    }
    setSelectedTrackerCharId(ch.id);
    setActiveView('tracker');
    setMobileMenuOpen(false);
  };

  const handleUpdateSettings = (patch: Partial<AppSettings>) => {
    // Changing settings.serverTimezone ONLY sets the default server timezone for newly created events;
    // already-created timers keep their anchored sourceTimezone and exact targetTimeMs without shifting!
    setData((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
  };

  const handleUploadCustomSound = async (file: File) => {
    const saved = await saveCustomSound(file);
    setCustomSounds((prev) => [saved, ...prev]);
    pushToast({
      timerId: '',
      title: 'Аудиофайл добавлен',
      subtitle: `${saved.name} сохранён локально в браузере`,
      kind: 'info',
    });
  };

  const handleDeleteCustomSound = async (id: string) => {
    await deleteCustomSound(id);
    revokeCachedCustomAudio(id);
    setCustomSounds((prev) => prev.filter((s) => s.id !== id));
    const key = `custom:${id}`;
    setData((prev) => ({
      ...prev,
      characters: prev.characters.map((c) =>
        c.soundPreset === key ? { ...c, soundPreset: prev.settings.defaultSound } : c,
      ),
      timers: prev.timers.map((t) =>
        t.soundPreset === key ? { ...t, soundPreset: 'inherit' } : t,
      ),
    }));
  };

  const handleRequestBrowserNotifications = async () => {
    if (typeof Notification === 'undefined') return;
    if (data.settings.browserNotifications) {
      handleUpdateSettings({ browserNotifications: false });
      return;
    }
    if (Notification.permission === 'granted') {
      handleUpdateSettings({ browserNotifications: true });
      return;
    }
    const perm = await Notification.requestPermission();
    handleUpdateSettings({ browserNotifications: perm === 'granted' });
  };

  const handleQuickAddTemplate = (
    tpl: EventTemplate,
    targetCharIds: string[],
    isGlobal: boolean,
  ) => {
    const now = Date.now();
    const isTopOfHour = Boolean(tpl.alignToTopOfHour && tpl.repeatMode === 'hourly');
    const nextFromSchedule = tpl.weeklySchedule
      ? getNextWeeklyOccurrenceMs(
          tpl.weeklySchedule,
          now,
          activeServer.defaultTimezone,
        )
      : null;
    const targetTimeMs =
      nextFromSchedule ?? (isTopOfHour ? getNextTopOfHourMs(now) : now + tpl.defaultDurationSec * 1000);
    const durationSec =
      nextFromSchedule || isTopOfHour
        ? Math.max(60, Math.round((targetTimeMs - now) / 1000))
        : tpl.defaultDurationSec;
    const timer: TimerItem = {
      id: createId('tmr'),
      serverId: activeServer.id,
      title: tpl.title,
      category: tpl.category,
      scope: isGlobal ? 'global' : targetCharIds.length > 1 ? 'multi' : 'single',
      characterIds: isGlobal ? [] : targetCharIds,
      targetTimeMs,
      durationSec,
      repeatMode: tpl.repeatMode,
      repeatIntervalSec: tpl.repeatIntervalSec,
      ...(isTopOfHour ? { alignToTopOfHour: true } : {}),
      weeklySchedule: cloneWeeklySchedule(tpl.weeklySchedule, activeServer.defaultTimezone),
      leadAlertMinutes: [...tpl.leadAlertMinutes],
      soundPreset: tpl.recommendedSound,
      alertEnabled: true,
      status: 'active',
      pausedRemainingSec: 0,
      notes: tpl.description,
      createdAtMs: now,
    };
    handleSaveTimer(timer);
  };

  const handleCustomizeTemplate = (
    tpl: EventTemplate,
    targetCharIds: string[],
    isGlobal: boolean,
  ) => {
    const isTopOfHour = Boolean(tpl.alignToTopOfHour && tpl.repeatMode === 'hourly');
    const now = Date.now();
    openNewTimer({
      serverId: activeServer.id,
      title: tpl.title,
      category: tpl.category,
      scope: isGlobal ? 'global' : targetCharIds.length > 1 ? 'multi' : 'single',
      characterIds: isGlobal ? [] : targetCharIds,
      ...(isTopOfHour ? { targetTimeMs: getNextTopOfHourMs(now), alignToTopOfHour: true } : {}),
      durationSec: isTopOfHour
        ? Math.max(60, Math.round((getNextTopOfHourMs(now) - now) / 1000))
        : tpl.defaultDurationSec,
      repeatMode: tpl.repeatMode,
      repeatIntervalSec: tpl.repeatIntervalSec,
      weeklySchedule: tpl.weeklySchedule
        ? {
            slots: [...tpl.weeklySchedule.slots],
            timezoneMode: tpl.weeklySchedule.timezoneMode,
            sourceTimezone:
              tpl.weeklySchedule.timezoneMode === 'local'
                ? 'local'
                : (tpl.weeklySchedule.sourceTimezone ?? activeServer.defaultTimezone),
          }
        : undefined,
      leadAlertMinutes: [...tpl.leadAlertMinutes],
      soundPreset: tpl.recommendedSound,
      alertEnabled: true,
      notes: tpl.description,
    });
  };

  const handleSaveTemplate = (template: EventTemplate) => {
    const cleaned: EventTemplate = {
      ...template,
      title: stripEventGroupLabel(template.title).slice(0, 80),
      description: stripEventGroupLabel(template.description).slice(0, 300),
    };
    setData((prev) => {
      const exists = prev.templates.some((t) => t.id === cleaned.id);
      return {
        ...prev,
        templates: exists
          ? prev.templates.map((t) => (t.id === cleaned.id ? cleaned : t))
          : [cleaned, ...prev.templates],
      };
    });
    pushToast({
      timerId: '',
      title: 'Шаблон сохранён',
      subtitle: cleaned.title,
      kind: 'info',
    });
  };

  const handleDuplicateTemplate = (source: EventTemplate) => {
    const copy: EventTemplate = {
      ...source,
      id: createId('tpl'),
      title: stripEventGroupLabel(`${source.title} (копия)`).slice(0, 80),
      leadAlertMinutes: [...source.leadAlertMinutes],
      weeklySchedule: cloneWeeklySchedule(source.weeklySchedule),
      hidden: undefined,
    };
    setData((prev) => {
      const idx = prev.templates.findIndex((t) => t.id === source.id);
      if (idx === -1) return { ...prev, templates: [copy, ...prev.templates] };
      const next = [...prev.templates];
      next.splice(idx + 1, 0, copy);
      return { ...prev, templates: next };
    });
    pushToast({
      timerId: '',
      title: 'Шаблон продублирован',
      subtitle: copy.title,
      kind: 'info',
    });
  };

  const handleToggleHideTemplate = (templateId: string) => {
    const target = dataRef.current.templates.find((t) => t.id === templateId);
    if (!target) return;
    const isCurrentlyHidden =
      Boolean(target.hidden) ||
      Boolean(activeServer.hiddenTemplateIds?.includes(templateId));
    const nextHidden = !isCurrentlyHidden;
    setData((prev) => ({
      ...prev,
      servers: prev.servers.map((s) => {
        if (s.id !== activeServer.id) return s;
        const currentIds = new Set(s.hiddenTemplateIds ?? []);
        if (nextHidden) currentIds.add(templateId);
        else currentIds.delete(templateId);
        return { ...s, hiddenTemplateIds: Array.from(currentIds) };
      }),
      templates: !nextHidden && target.hidden
        ? prev.templates.map((t) => {
            if (t.id !== templateId) return t;
            const rest = { ...t };
            delete rest.hidden;
            return rest;
          })
        : prev.templates,
    }));
    pushToast({
      timerId: '',
      title: nextHidden ? 'Шаблон скрыт' : 'Шаблон восстановлен',
      subtitle: `${activeServer.name} · ${target.title}`,
      kind: 'info',
    });
  };

  const handleRestoreAllHiddenTemplates = () => {
    const restoredCount = activeTemplates.filter((t) => t.hidden).length;
    if (restoredCount === 0) return;
    setData((prev) => ({
      ...prev,
      servers: prev.servers.map((s) =>
        s.id === activeServer.id ? { ...s, hiddenTemplateIds: [] } : s,
      ),
      templates: prev.templates.map((t) => {
        if (!t.hidden) return t;
        const rest = { ...t };
        delete rest.hidden;
        return rest;
      }),
    }));
    pushToast({
      timerId: '',
      title: 'Скрытые шаблоны восстановлены',
      subtitle: `${activeServer.name}: возвращено ${restoredCount}.`,
      kind: 'info',
    });
  };

  const handleDeleteTemplate = (templateId: string) => {
    setData((prev) => ({
      ...prev,
      templates: prev.templates.filter((t) => t.id !== templateId),
    }));
  };

  const handleRestoreDefaultTemplates = () => {
    let added = 0;
    setData((prev) => {
      const existingIds = new Set(prev.templates.map((t) => t.id));
      const missing = EVENT_TEMPLATES.filter((t) => !existingIds.has(t.id)).map(
        (tpl) => ({
          ...tpl,
          leadAlertMinutes: [...tpl.leadAlertMinutes],
          weeklySchedule: tpl.weeklySchedule
            ? {
                slots: tpl.weeklySchedule.slots.map((s) => ({ ...s })),
                timezoneMode: tpl.weeklySchedule.timezoneMode,
                ...(tpl.weeklySchedule.sourceTimezone
                  ? { sourceTimezone: tpl.weeklySchedule.sourceTimezone }
                  : {}),
              }
            : undefined,
        }),
      );
      added = missing.length;
      if (missing.length === 0) return prev;
      return {
        ...prev,
        templates: [...prev.templates, ...missing],
      };
    });
    pushToast({
      timerId: '',
      title: 'Стандартные шаблоны',
      subtitle:
        added > 0
          ? `Восстановлено шаблонов: ${added}.`
          : 'Все стандартные шаблоны уже на месте.',
      kind: 'info',
    });
  };

  const handleLoadArcaneWorldPack = (
    region: 'eu' | 'br',
    targetCharIds: string[] = [],
    isGlobal = true,
  ) => {
    let addedCount = 0;
    setData((prev) => {
      const targetSrvId = activeServer.id;
      const existingTitles = new Set(
        prev.timers
          .filter((t) => t.serverId === targetSrvId)
          .map((t) => t.title.toLowerCase()),
      );
      const targetSrv = prev.servers.find((s) => s.id === targetSrvId);
      const hiddenSet = new Set(targetSrv?.hiddenTemplateIds ?? []);
      const scopedTemplates = prev.templates.map((tpl) =>
        hiddenSet.has(tpl.id) || tpl.hidden ? { ...tpl, hidden: true } : tpl,
      );
      const candidates = buildArcaneTimersForServer(
        targetSrvId,
        region,
        scopedTemplates,
        targetCharIds,
        isGlobal,
      );
      const newTimers = candidates.filter(
        (t) => !existingTitles.has(t.title.toLowerCase()),
      );
      addedCount = newTimers.length;
      if (newTimers.length === 0) return prev;
      return {
        ...prev,
        timers: [...newTimers, ...prev.timers],
      };
    });

    pushToast({
      timerId: '',
      title: `ArcaneWorld GoD ${region === 'eu' ? 'Europe' : 'Brazil'}`,
      subtitle:
        addedCount > 0
          ? `${activeServer.name}: добавлено событий ${addedCount} (${getTimezoneLabel('utc+3')}).`
          : `Все события уже добавлены на ${activeServer.name}.`,
      kind: 'info',
    });
  };

  const handleClearAll = async () => {
    await clearAllCustomSounds();
    setCustomSounds([]);
    lastExpiredRepeatRef.current = {};
    setData(createEmptyData());
  };

  const activeExpiredCount = activeTimers.filter(
    (t) => t.status === 'active' && t.targetTimeMs <= nowMs,
  ).length;
  const activeLowStockCount = activeTrackerCharacters.reduce(
    (sum, ch) => sum + countLowStockItems(ch),
    0,
  );

  const navigate = (view: ActiveView) => {
    setActiveView(view);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#0C0F14] text-[#E6E9EF] flex">
      {isMobileMode ? (
        <MobileAppShell
          nowMs={nowMs}
          isOnline={isOnline}
          servers={data.servers}
          activeServer={activeServer}
          timers={activeTimers}
          characters={activeCharacters}
          allCharacters={data.characters}
          groups={activeGroups}
          allGroups={data.characterGroups ?? []}
          displayTimezone={data.settings.displayTimezone}
          globalMuted={data.settings.globalMuted}
          browserNotificationsEnabled={data.settings.browserNotifications}
          cloudPushEnabled={cloudPushEnabled}
          boostThresholds={boostThresholds}
          cloud={cloudSync}
          onSelectServer={handleSelectServer}
          onToggleMute={() =>
            handleUpdateSettings({ globalMuted: !data.settings.globalMuted })
          }
          onSetBrowserNotifications={(enabled) =>
            handleUpdateSettings({ browserNotifications: enabled })
          }
          onSetCloudPushEnabled={handleSetCloudPushEnabled}
          onChangeTimezone={(tz) => handleUpdateSettings({ displayTimezone: tz })}
          uiTheme={activeUiTheme}
          onChangeUiTheme={(theme) => handleUpdateSettings({ uiTheme: theme })}
          onNewTimer={() => openNewTimer()}
          onEditTimer={openEditTimer}
          onResetTimer={handleResetTimer}
          onTogglePause={handleTogglePause}
          onDeleteTimer={handleDeleteTimer}
          onAddCharacter={() => {
            setEditingCharacter(null);
            setCharModalOpen(true);
          }}
          onEditCharacter={(ch) => {
            setEditingCharacter(ch);
            setCharModalOpen(true);
          }}
          onCreateGroup={() => {
            setEditingGroup(null);
            setGroupModalOpen(true);
          }}
          onEditGroup={(grp) => {
            setEditingGroup(grp);
            setGroupModalOpen(true);
          }}
          onImportCloudReport={handleImportCloudReport}
          onNotify={(title, subtitle, kind = 'info') =>
            pushToast({ timerId: '', title, subtitle, kind })
          }
          onSwitchToDesktopView={() => setViewMode('desktop')}
          onOpenHelpForView={(view) => {
            setActiveView(view);
            setHelpOpen(true);
          }}
        />
      ) : (
        <>
          {/* Mobile Sidebar Backdrop */}
          {mobileMenuOpen && (
            <div
              className="fixed inset-0 z-40 bg-black/70 lg:hidden"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
          )}

      {/* Left Sidebar Rail */}
      <aside
        className={`l2-sidebar fixed inset-y-0 left-0 z-50 w-64 bg-[#10141C] border-r border-[#202836] flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 shrink-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="l2-brand-bar h-16 px-6 flex items-center justify-between border-b border-[#202836] shrink-0">
          <button
            type="button"
            onClick={() => navigate('overview')}
            className="l2-brand-title text-base font-display font-bold tracking-tight text-[#F1F5F9] whitespace-nowrap shrink-0"
          >
            Хронометр Адена
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="p-1 text-[#8C98AB] hover:text-[#F1F5F9] lg:hidden"
            aria-label="Закрыть меню"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Active Server Switcher */}
        <div className="px-3 pt-3 pb-2 border-b border-[#202836]/80">
          <div className="flex items-center justify-between gap-2 mb-1.5 px-0.5">
            <span className="text-[11px] font-medium text-[#7E8B9E]">Активный сервер</span>
            <button
              type="button"
              onClick={() => navigate('servers')}
              className="p-0.5 text-[#7E8B9E] hover:text-[#E6B862] rounded transition-colors"
              title="Настройка серверов"
              aria-label="Настройка серверов"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex items-center gap-2 bg-[#0C0F14] border border-[#283344] rounded-md px-2.5 py-1.5">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: activeServer.colorHex || '#D4A14A' }}
              aria-hidden="true"
            />
            <select
              value={activeServer.id}
              onChange={(e) => handleSelectServer(e.target.value)}
              aria-label="Выбор активного сервера"
              className="flex-1 min-w-0 bg-transparent text-xs font-medium text-[#F1F5F9] focus:outline-none cursor-pointer"
            >
              {data.servers.map((srv) => (
                <option key={srv.id} value={srv.id} className="bg-[#0C0F14] text-[#F1F5F9]">
                  {srv.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <nav className="flex-1 px-3 py-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.filter((item) => !item.desktopOnly || isDesktopApp()).map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(item.id)}
                className={`l2-nav-item w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-md text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'l2-nav-active bg-[#1B222E] text-[#E6B862]'
                    : 'text-[#9BA6B8] hover:text-[#F1F5F9] hover:bg-[#161C26]'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'timers' && activeExpiredCount > 0 && (
                  <span className="text-xs font-mono tabular-nums text-[#F87171]">
                    {activeExpiredCount}
                  </span>
                )}
                {item.id === 'tracker' &&
                  (multiTracker.activeCount > 0 || activeLowStockCount > 0) && (
                    <span className="inline-flex items-center gap-1.5 shrink-0">
                      {multiTracker.activeCount > 0 && (
                        <span
                          className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums text-[#34D399]"
                          title={`Параллельно отслеживается окон: ${multiTracker.activeCount}`}
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-[#34D399] animate-pulse" />
                          {multiTracker.activeCount}
                        </span>
                      )}
                      {activeLowStockCount > 0 && (
                        <span
                          className="text-xs font-mono tabular-nums text-[#FB923C]"
                          title="Есть заряды или расходники ниже порога"
                        >
                          {activeLowStockCount}
                        </span>
                      )}
                    </span>
                  )}
                {item.id === 'cloud' && cloudSync.user && (
                  <span
                    className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-[#4ADE80]"
                    title="Устройства онлайн в облаке"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-[#4ADE80]" />
                    {cloudSync.onlineDevicesCount}
                  </span>
                )}
                {item.id === 'data' && hasDesktopUpdate && (
                  <span
                    className="w-2 h-2 rounded-full bg-[#D4A14A] shrink-0"
                    title="Доступно обновление приложения"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#202836] space-y-2.5">
          {!isDesktopApp() && (
            <button
              type="button"
              onClick={() => setViewMode('mobile')}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium bg-[#18202C] hover:bg-[#212B3B] border border-[#2B3749] text-[#E6E9EF] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Smartphone className="w-3.5 h-3.5 text-[#D4A14A]" />
              <span>Мобильная версия</span>
            </button>
          )}
          <PWAInstallButton variant="sidebar" />
          {audioNeedsUnlock && (
            <button
              type="button"
              onClick={() => {
                void unlockAudio().then((ok) => {
                  if (ok) setAudioNeedsUnlock(false);
                });
                void playSound(data.settings.defaultSound, data.settings.globalVolume);
              }}
              className="w-full px-3 py-2 text-xs font-medium bg-[#262016] hover:bg-[#31281B] border border-[#D4A14A]/50 text-[#E6B862] rounded-md transition-colors"
            >
              Активировать звук браузера
            </button>
          )}
          <div className="space-y-2 text-xs text-[#7E8B9E]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-[#7E8B9E]">Стиль</span>
              <div
                className="l2-theme-switch inline-flex items-center p-0.5 bg-[#0C0F14] border border-[#283344] rounded"
                role="group"
                aria-label="Стиль оформления"
              >
                <button
                  type="button"
                  onClick={() => handleUpdateSettings({ uiTheme: 'l2' })}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded-sm transition-colors ${
                    activeUiTheme === 'l2'
                      ? 'bg-[#D4A14A] text-[#111317] font-semibold'
                      : 'text-[#8C98AB] hover:text-[#F1F5F9]'
                  }`}
                  title="Оформление в стиле клиента Lineage 2"
                >
                  Lineage 2
                </button>
                <button
                  type="button"
                  onClick={() => handleUpdateSettings({ uiTheme: 'default' })}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded-sm transition-colors ${
                    activeUiTheme === 'default'
                      ? 'bg-[#1F2735] text-[#E6B862]'
                      : 'text-[#8C98AB] hover:text-[#F1F5F9]'
                  }`}
                  title="Стандартная тёмная тема"
                >
                  Стандарт
                </button>
              </div>
            </div>
            <div>
              <label
                className="block text-[11px] text-[#7E8B9E] mb-1"
                title="В каком часовом поясе показывать расписание и время событий. Таймеры и пояс сервера внутри событий не меняются."
              >
                Мой часовой пояс
              </label>
              <select
                value={data.settings.displayTimezone}
                onChange={(e) =>
                  handleUpdateSettings({ displayTimezone: e.target.value })
                }
                title="Отображение времени всех событий в выбранном поясе (обратный отсчёт не сдвигается)"
                className="w-full px-2 py-1.5 text-[11px] bg-[#0C0F14] border border-[#283344] rounded text-[#E6E9EF] focus:outline-none focus:border-[#D4A14A]"
              >
                {SERVER_TIMEZONES.map((tz) => (
                  <option key={tz.value} value={tz.value}>
                    {tz.value === 'local'
                      ? `Локальное ПК (${getLocalTimezoneLabel()})`
                      : tz.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center justify-between">
              <span>Мой пояс ({getTimezoneShortLabel(data.settings.displayTimezone)})</span>
              <span className="font-mono tabular-nums text-[#E6B862]">
                {formatClockInTz(nowMs, data.settings.displayTimezone)}
              </span>
            </div>
            {isTimezoneDifferentFromLocal(data.settings.displayTimezone) && (
              <div className="flex items-center justify-between">
                <span>ПК ({getLocalTimezoneLabel()})</span>
                <span className="font-mono tabular-nums text-[#CBD5E1]">
                  {formatClockRu(nowMs)}
                </span>
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract */}
        <header className="l2-header h-16 px-4 sm:px-6 lg:px-8 border-b border-[#202836] bg-[#0C0F14]/95 sticky top-0 z-30 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="p-2 text-[#9BA6B8] hover:text-[#F1F5F9] rounded-md hover:bg-[#161C26] lg:hidden shrink-0"
              aria-label="Открыть меню"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-base sm:text-lg font-display font-semibold text-[#F1F5F9] truncate">
              {VIEW_TITLES[activeView]}
            </h1>
            {activeView !== 'servers' && (
              <button
                type="button"
                onClick={() => navigate('servers')}
                className="hidden sm:inline-flex items-center gap-1.5 text-xs text-[#8C98AB] hover:text-[#E6E9EF] transition-colors shrink-0"
                title="Перейти к управлению серверами"
              >
                <span className="text-[#3A4658]">/</span>
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: activeServer.colorHex || '#D4A14A' }}
                  aria-hidden="true"
                />
                <span className="truncate max-w-[160px]">{activeServer.name}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border bg-[#131820] hover:bg-[#1B222E] border-[#263141] text-[#CBD5E1] transition-colors whitespace-nowrap shrink-0"
              title={`Открыть руководство для вкладки «${VIEW_TITLES[activeView]}»`}
            >
              <HelpCircle className="w-4 h-4 text-[#D4A14A]" />
              <span className="hidden sm:inline">Помощь</span>
            </button>
            {isDesktopApp() && window.adenDesktop?.toggleWidget && (
              <button
                type="button"
                onClick={() => void window.adenDesktop?.toggleWidget?.()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border bg-[#131820] hover:bg-[#1B222E] border-[#263141] text-[#CBD5E1] transition-colors whitespace-nowrap shrink-0"
                title="Показать или скрыть мини-виджет поверх всех окон"
              >
                <PictureInPicture2 className="w-4 h-4 text-[#D4A14A]" />
                <span className="hidden sm:inline">Виджет</span>
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                handleUpdateSettings({ globalMuted: !data.settings.globalMuted })
              }
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                data.settings.globalMuted
                  ? 'bg-[#2B171A] border-[#5B252B] text-[#FCA5A5]'
                  : 'bg-[#131820] hover:bg-[#1B222E] border-[#263141] text-[#CBD5E1]'
              }`}
              title={data.settings.globalMuted ? 'Включить звук' : 'Отключить весь звук'}
            >
              {data.settings.globalMuted ? (
                <>
                  <VolumeX className="w-4 h-4" />
                  <span className="hidden sm:inline">Без звука</span>
                </>
              ) : (
                <>
                  <Volume2 className="w-4 h-4 text-[#D4A14A]" />
                  <span className="hidden sm:inline font-mono tabular-nums">
                    {data.settings.globalVolume}%
                  </span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => openNewTimer()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span className="hidden sm:inline">Новый таймер</span>
            </button>
          </div>
        </header>

        {/* Active View Viewport */}
        <main
          className={
            activeView === 'calendar'
              ? 'flex-1 px-4 sm:px-5 lg:px-6 py-3 max-w-full w-full mx-auto'
              : 'flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-[1360px] w-full mx-auto'
          }
        >
          {activeView === 'overview' && (
            <OverviewView
              nowMs={nowMs}
              serverTimezone={activeServer.defaultTimezone}
              displayTimezone={data.settings.displayTimezone}
              servers={data.servers}
              activeServer={activeServer}
              allCharacters={data.characters}
              allTimers={data.timers}
              characters={activeCharacters}
              timers={activeTimers}
              alertLogs={activeAlertLogs}
              customSounds={customSounds}
              boostThresholds={boostThresholds}
              onSelectServer={handleSelectServer}
              onNewTimer={() => openNewTimer()}
              onEditTimer={openEditTimer}
              onTogglePause={handleTogglePause}
              onResetTimer={handleResetTimer}
              onExtendTimer={handleExtendTimer}
              onTestTimerSound={(timer) => void triggerTimerAudio(timer, true)}
              onToggleCharacterMute={handleToggleCharacterMute}
              onTestCharacterSound={(ch) =>
                void playSound(ch.soundPreset, ch.volume, data.settings.defaultSound)
              }
              onGoToView={(view) => setActiveView(view)}
              onClearLogs={() =>
                setData((prev) => ({
                  ...prev,
                  alertLogs: prev.alertLogs.filter((l) => l.serverId !== activeServer.id),
                }))
              }
            />
          )}

          {activeView === 'calendar' && (
            <CalendarView
              nowMs={nowMs}
              timers={activeTimers}
              characters={activeCharacters}
              serverTimezone={activeServer.defaultTimezone}
              displayTimezone={data.settings.displayTimezone}
              onChangeDisplayTimezone={(tz) => handleUpdateSettings({ displayTimezone: tz })}
              onEditTimer={openEditTimer}
              onAddForDay={(weekday) =>
                openNewTimer({
                  serverId: activeServer.id,
                  category: 'event',
                  repeatMode: 'weekly_schedule',
                  weeklySchedule: {
                    slots: [{ weekday, time: '20:00' }],
                    timezoneMode: 'server',
                    sourceTimezone: activeServer.defaultTimezone,
                  },
                })
              }
              onTestSound={(timer) => void triggerTimerAudio(timer, true)}
              onLoadArcaneWorldPack={(region) => handleLoadArcaneWorldPack(region)}
            />
          )}

          {activeView === 'timers' && (
            <TimersView
              nowMs={nowMs}
              serverTimezone={activeServer.defaultTimezone}
              displayTimezone={data.settings.displayTimezone}
              timers={activeTimers}
              characters={activeCharacters}
              customSounds={customSounds}
              onNewTimer={() => openNewTimer()}
              onEditTimer={openEditTimer}
              onDeleteTimer={handleDeleteTimer}
              onTogglePause={handleTogglePause}
              onToggleSound={(timerId) =>
                setData((prev) => ({
                  ...prev,
                  timers: prev.timers.map((t) =>
                    t.id === timerId ? { ...t, soundEnabled: t.soundEnabled === false } : t,
                  ),
                }))
              }
              onResetTimer={handleResetTimer}
              onTestSound={(timer) => void triggerTimerAudio(timer, true)}
              onBulkAction={handleBulkTimerAction}
            />
          )}

          {activeView === 'farm' && isDesktopApp() && (
            <FarmReportView
              activeServerId={activeServer.id}
              activeServerName={activeServer.name}
              config={data.farmConfig ?? DEFAULT_FARM_CONFIG}
              sessions={data.farmSessions ?? []}
              onUpdateConfig={(patch) =>
                setData((prev) => ({
                  ...prev,
                  farmConfig: {
                    ...(prev.farmConfig ?? DEFAULT_FARM_CONFIG),
                    ...patch,
                  },
                }))
              }
              onSaveSession={(record) =>
                setData((prev) => ({
                  ...prev,
                  farmSessions: [record, ...(prev.farmSessions ?? [])].slice(0, 200),
                }))
              }
              onDeleteSession={(sessionId) =>
                setData((prev) => ({
                  ...prev,
                  farmSessions: (prev.farmSessions ?? []).filter((s) => s.id !== sessionId),
                }))
              }
              onNotify={(title, subtitle, kind = 'info') =>
                pushToast({ timerId: '', title, subtitle, kind })
              }
              onPlayFinishSound={() => {
                if (!data.settings.globalMuted) {
                  void playSound(
                    data.settings.defaultSound,
                    data.settings.globalVolume,
                    data.settings.defaultSound,
                  );
                }
              }}
            />
          )}

          {activeView === 'tracker' && (
            <TrackerView
              activeServer={activeServer}
              characters={activeTrackerCharacters}
              allServerCharacters={activeCharacters}
              deviceName={cloudSync.deviceConfig.deviceName}
              groups={activeGroups}
              timers={activeTimers}
              selectedCharId={selectedTrackerCharId}
              displayTimezone={data.settings.displayTimezone}
              multiTracker={multiTracker}
              onSelectChar={(charId) => setSelectedTrackerCharId(charId)}
              onUpdateTracker={handleUpdateCharacterTracker}
              onSaveServerTrackerCharIds={handleSaveServerTrackerCharIds}
              onRemoveFromTracker={handleRemoveFromTracker}
              onEditCharacter={(ch) => {
                setEditingCharacter(ch);
                setCharModalOpen(true);
              }}
              onAddCharacter={() => {
                setEditingCharacter(null);
                setCharModalOpen(true);
              }}
              onAddGroup={() => {
                setEditingGroup(null);
                setGroupModalOpen(true);
              }}
              onEditGroup={(grp) => {
                setEditingGroup(grp);
                setGroupModalOpen(true);
              }}
              onDeleteGroup={handleDeleteGroup}
              onGoToCharacters={() => navigate('characters')}
              onNotify={(title, subtitle, kind = 'info') =>
                pushToast({ timerId: '', title, subtitle, kind })
              }
            />
          )}

          {activeView === 'cloud' && (
            <CloudErrorBoundary onReset={cloudSync.clearError}>
              <CloudHubView
                nowMs={nowMs}
                isOnline={isOnline}
                localCharacterCount={data.characters.length}
                groups={data.characterGroups ?? []}
                localCharacters={data.characters}
                cloud={cloudSync}
                onImportReportToLocal={handleImportCloudReport}
                onNotify={(title, subtitle, kind = 'info') =>
                  pushToast({ timerId: '', title, subtitle, kind })
                }
              />
            </CloudErrorBoundary>
          )}

          {activeView === 'characters' && (
            <CharactersView
              nowMs={nowMs}
              displayTimezone={data.settings.displayTimezone}
              chronicle={activeServer.chronicle}
              characters={activeCharacters}
              groups={activeGroups}
              timers={activeTimers}
              customSounds={customSounds}
              bonusDefinitions={activeBonusDefs}
              boostThresholds={boostThresholds}
              adenaRateSamples={adenaRateSamples}
              onResetAdenaRate={handleResetAdenaRate}
              adena24hSamples={adena24hSamples}
              onResetAdena24h={handleResetAdena24h}
              liveTrackedByCharId={liveTrackedByCharId}
              onAddCharacter={() => {
                setEditingCharacter(null);
                setCharModalOpen(true);
              }}
              onEditCharacter={(ch) => {
                setEditingCharacter(ch);
                setCharModalOpen(true);
              }}
              onDeleteCharacter={handleDeleteCharacter}
              onAddGroup={() => {
                setEditingGroup(null);
                setGroupModalOpen(true);
              }}
              onEditGroup={(grp) => {
                setEditingGroup(grp);
                setGroupModalOpen(true);
              }}
              onDeleteGroup={handleDeleteGroup}
              onToggleMute={handleToggleCharacterMute}
              onTestSound={(ch) =>
                void playSound(ch.soundPreset, ch.volume, data.settings.defaultSound)
              }
              onVolumeChange={handleCharacterVolumeChange}
              onExtendBoost={handleExtendCharacterBoost}
              onClearBoost={handleClearCharacterBoost}
              onOpenTracker={handleOpenCharacterTracker}
              credentialCharIds={credentialCharIds}
              onOpenCabinet={(ch) => void handleOpenCabinet(ch)}
            />
          )}

          {activeView === 'servers' && (
            <ServersView
              servers={data.servers}
              activeServerId={activeServer.id}
              characters={data.characters}
              timers={data.timers}
              onSelectServer={(serverId) => {
                handleSelectServer(serverId);
                pushToast({
                  timerId: '',
                  title: 'Сервер переключён',
                  subtitle: data.servers.find((s) => s.id === serverId)?.name ?? '',
                  kind: 'info',
                });
              }}
              onAddServer={() => {
                setEditingServer(null);
                setServerModalOpen(true);
              }}
              onEditServer={(srv) => {
                setEditingServer(srv);
                setServerModalOpen(true);
              }}
              onDuplicateServer={handleDuplicateServer}
              onDeleteServer={handleDeleteServer}
            />
          )}

          {activeView === 'sounds' && (
            <SoundsView
              settings={data.settings}
              characters={activeCharacters}
              customSounds={customSounds}
              onUpdateSettings={handleUpdateSettings}
              onUploadCustomSound={handleUploadCustomSound}
              onDeleteCustomSound={handleDeleteCustomSound}
              onRequestBrowserNotifications={() => void handleRequestBrowserNotifications()}
              onTestOverlayNotification={() => {
                const { settings } = dataRef.current;
                const payload = {
                  title: 'Тестовое уведомление',
                  subtitle: `${activeServer.name} · Отображается ${settings.overlayDurationSec} сек поверх окна L2`,
                  kind: 'lead' as const,
                  durationSec: settings.overlayDurationSec,
                  corner: settings.overlayCorner,
                };
                if (isDesktopApp() && window.adenDesktop?.showOverlayToast) {
                  void window.adenDesktop.showOverlayToast(payload);
                } else {
                  pushToast({
                    timerId: '',
                    title: payload.title,
                    subtitle: 'В настольной версии для ПК появится поверх окна L2 без потери фокуса.',
                    kind: 'lead',
                  });
                }
              }}
            />
          )}

          {activeView === 'templates' && (
            <TemplatesView
              templates={activeTemplates}
              characters={activeCharacters}
              serverTimezone={activeServer.defaultTimezone}
              displayTimezone={data.settings.displayTimezone}
              onQuickAddTemplate={handleQuickAddTemplate}
              onCustomizeTemplate={handleCustomizeTemplate}
              onCreateTemplate={() => {
                setEditingTemplate(null);
                setTemplateModalOpen(true);
              }}
              onEditTemplate={(tpl) => {
                setEditingTemplate(tpl);
                setTemplateModalOpen(true);
              }}
              onDuplicateTemplate={handleDuplicateTemplate}
              onToggleHideTemplate={handleToggleHideTemplate}
              onRestoreAllHiddenTemplates={handleRestoreAllHiddenTemplates}
              onDeleteTemplate={handleDeleteTemplate}
              onRestoreDefaultTemplates={handleRestoreDefaultTemplates}
              onLoadArcaneWorldPack={handleLoadArcaneWorldPack}
            />
          )}

          {activeView === 'data' && (
            <DataBackupView
              data={data}
              customSounds={customSounds}
              onImportReplace={async (incoming, audioFiles: ExportedCustomAudio[]) => {
                for (const s of customSoundsRef.current) {
                  revokeCachedCustomAudio(s.id);
                }
                const nextSounds = await importCustomSounds(audioFiles, 'replace');
                setCustomSounds(nextSounds);
                lastExpiredRepeatRef.current = {};
                setData(incoming);
              }}
              onImportMerge={async (incoming, audioFiles: ExportedCustomAudio[]) => {
                if (audioFiles.length > 0) {
                  for (const af of audioFiles) {
                    revokeCachedCustomAudio(af.id);
                  }
                  const nextSounds = await importCustomSounds(audioFiles, 'merge');
                  setCustomSounds(nextSounds);
                }
                setData((prev) => mergeBackupData(prev, incoming));
              }}
              onImportCharacters={async (incoming, audioFiles: ExportedCustomAudio[], options) => {
                const candidateChars = incoming.characters.filter((c) =>
                  options.sourceServerId === 'all' ? true : c.serverId === options.sourceServerId,
                );
                const usedSoundIds = new Set<string>(
                  candidateChars.map((c) => c.soundPreset),
                );
                const relevantAudio = audioFiles.filter((af) => usedSoundIds.has(af.id));
                if (relevantAudio.length > 0) {
                  for (const af of relevantAudio) {
                    revokeCachedCustomAudio(af.id);
                  }
                  const nextSounds = await importCustomSounds(relevantAudio, 'merge');
                  setCustomSounds(nextSounds);
                }
                const result = mergeCharactersFromBackup(dataRef.current, incoming, options);
                setData(result.nextState);
                return {
                  importedCount: result.importedCount,
                  updatedCount: result.updatedCount,
                };
              }}
              onLoadStarter={() => {
                lastExpiredRepeatRef.current = {};
                setData(createStarterData());
              }}
              onClearAll={() => void handleClearAll()}
            />
          )}
        </main>
      </div>
        </>
      )}

      {/* Modals */}
      <TimerModal
        open={timerModalOpen}
        editingTimer={editingTimer}
        initialDraft={timerDraft}
        servers={data.servers}
        activeServer={activeServer}
        characters={data.characters}
        customSounds={customSounds}
        settings={data.settings}
        onClose={() => setTimerModalOpen(false)}
        onSave={handleSaveTimer}
      />

      <CharacterModal
        open={charModalOpen}
        editingCharacter={editingCharacter}
        servers={data.servers}
        activeServer={activeServer}
        groups={data.characterGroups ?? []}
        customSounds={customSounds}
        displayTimezone={data.settings.displayTimezone}
        onClose={() => setCharModalOpen(false)}
        onSave={handleSaveCharacter}
        onCredentialsChanged={() => void refreshCredentialIds()}
      />

      <CharacterGroupModal
        open={groupModalOpen}
        editingGroup={editingGroup}
        activeServer={activeServer}
        characters={activeCharacters}
        onClose={() => setGroupModalOpen(false)}
        onSave={handleSaveGroup}
      />

      <TemplateModal
        open={templateModalOpen}
        editingTemplate={editingTemplate}
        settings={data.settings}
        activeServerId={activeServer.id}
        activeServerName={activeServer.name}
        defaultServerTimezone={activeServer.defaultTimezone}
        onClose={() => setTemplateModalOpen(false)}
        onSave={handleSaveTemplate}
      />

      <ServerModal
        open={serverModalOpen}
        editingServer={editingServer}
        defaultTimezone={data.settings.serverTimezone}
        onClose={() => setServerModalOpen(false)}
        onSave={handleSaveServer}
      />

      <TabHelpModal
        open={helpOpen}
        activeView={activeView}
        onClose={() => setHelpOpen(false)}
      />

      {/* Active Notification Toasts */}
      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        onResetTimer={handleResetTimer}
      />

      {!isOnline && (
        <div
          className={`fixed left-4 z-40 px-3 py-1.5 text-xs font-medium bg-[#262016] border border-[#D4A14A]/50 text-[#E6B862] rounded-md shadow-lg ${
            isMobileMode ? 'bottom-20 right-4 text-center' : 'bottom-4'
          }`}
        >
          Автономный режим — все локальные данные доступны
        </div>
      )}
    </div>
  );
}
