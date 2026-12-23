import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CalendarClock,
  CalendarDays,
  Clock,
  HardDrive,
  LayoutDashboard,
  Menu,
  Plus,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { CharacterModal } from './components/CharacterModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { TemplateModal } from './components/TemplateModal';
import { TimerModal } from './components/TimerModal';
import { type ActiveToast, ToastStack } from './components/ToastStack';
import { ARCANEWORLD_EVENT_TEMPLATES, EVENT_TEMPLATES } from './constants';
import { useOnlineStatus } from './hooks/useOnlineStatus';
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
  formatClockRu,
  formatLeadMinutes,
  getAssignedCharacters,
  getRepeatIntervalSec,
  isWithinQuietHours,
  resolveSoundLabel,
} from './lib/format';
import {
  formatClockInTz,
  getLocalTimezoneLabel,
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
  loadLocalData,
  mergeBackupData,
  saveLocalData,
} from './lib/storage';
import type {
  ActiveView,
  AlertLogEntry,
  AppDataState,
  AppSettings,
  Character,
  CustomAudioMeta,
  EventTemplate,
  TimerItem,
} from './types';
import { CalendarView } from './views/CalendarView';
import { type CharacterBoostKind, CharactersView } from './views/CharactersView';
import { DataBackupView } from './views/DataBackupView';
import { OverviewView } from './views/OverviewView';
import { SoundsView } from './views/SoundsView';
import { TemplatesView } from './views/TemplatesView';
import { TimersView } from './views/TimersView';

const NAV_ITEMS: { id: ActiveView; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'Обзор', icon: LayoutDashboard },
  { id: 'calendar', label: 'Неделя', icon: CalendarDays },
  { id: 'timers', label: 'Таймеры', icon: Clock },
  { id: 'characters', label: 'Персонажи', icon: Users },
  { id: 'sounds', label: 'Звуки и сигналы', icon: Volume2 },
  { id: 'templates', label: 'Шаблоны L2', icon: CalendarClock },
  { id: 'data', label: 'Данные и копия', icon: HardDrive },
];

const VIEW_TITLES: Record<ActiveView, string> = {
  overview: 'Обзор',
  calendar: 'Расписание на неделю',
  timers: 'Таймеры',
  characters: 'Персонажи',
  sounds: 'Звуки и сигналы',
  templates: 'Шаблоны событий L2',
  data: 'Локальные данные и копия',
};

export default function App() {
  const [data, setData] = useState<AppDataState>(() => loadLocalData());
  const [activeView, setActiveView] = useState<ActiveView>('overview');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [customSounds, setCustomSounds] = useState<CustomAudioMeta[]>([]);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const isOnline = useOnlineStatus();

  const [timerModalOpen, setTimerModalOpen] = useState(false);
  const [editingTimer, setEditingTimer] = useState<TimerItem | null>(null);
  const [timerDraft, setTimerDraft] = useState<Partial<TimerItem> | null>(null);

  const [charModalOpen, setCharModalOpen] = useState(false);
  const [editingCharacter, setEditingCharacter] = useState<Character | null>(null);
  const [credentialCharIds, setCredentialCharIds] = useState<Set<string>>(() => new Set());

  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<EventTemplate | null>(null);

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

  // On Electron desktop launch, hydrate from real disk file (aden-data.json) first
  useEffect(() => {
    if (!isDesktopApp()) return;
    let active = true;
    void loadDesktopDataIfAvailable().then((diskState) => {
      if (!active) return;
      desktopHydratedRef.current = true;
      if (diskState) {
        setData(diskState);
      } else {
        saveLocalData(dataRef.current, true);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Persist to localStorage (and aden-data.json in Electron) on every state update
  useEffect(() => {
    saveLocalData(data, desktopHydratedRef.current);
  }, [data]);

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
  }, []);

  const triggerTimerAudio = useCallback(
    async (timer: TimerItem, bypassQuietHours = false) => {
      const current = dataRef.current;
      const { settings, characters } = current;
      if (!bypassQuietHours) {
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
        if (timer.status !== 'active' || !timer.alertEnabled) continue;

        const remainingMs = timer.targetTimeMs - now;
        const assigned = getAssignedCharacters(timer, current.characters);
        const charNames =
          timer.scope === 'global'
            ? 'Все персонажи'
            : assigned.length > 0
              ? assigned.map((c) => c.name).join(', ')
              : 'Без персонажа';
        const soundLabel = resolveSoundLabel(timer.soundPreset, customSoundsRef.current);

        // Check lead-time alerts
        for (const leadMin of timer.leadAlertMinutes) {
          const thresholdMs = leadMin * 60 * 1000;
          const fireKey = `${timer.id}:${timer.targetTimeMs}:lead_${leadMin}`;
          if (
            remainingMs <= thresholdMs &&
            remainingMs > Math.max(0, thresholdMs - 15000) &&
            !current.firedAlerts[fireKey]
          ) {
            newFired[fireKey] = now;
            soundsToTrigger.push(timer);
            const subtitle = `Через ${formatLeadMinutes(leadMin)} · ${charNames}`;
            pushToast({
              timerId: timer.id,
              title: timer.title,
              subtitle,
              kind: 'lead',
            });
            newLogs.push({
              id: createId('log'),
              timerId: timer.id,
              timerTitle: timer.title,
              characterNames: charNames,
              alertType: 'lead',
              leadMinutes: leadMin,
              soundLabel,
              triggeredAtMs: now,
            });
            if (
              current.settings.browserNotifications &&
              typeof Notification !== 'undefined' &&
              Notification.permission === 'granted'
            ) {
              try {
                new Notification(timer.title, { body: subtitle });
              } catch {
                // Ignore notification API errors
              }
            }
          }
        }

        // Check expiration alert
        if (remainingMs <= 0) {
          const expiredKey = `${timer.id}:${timer.targetTimeMs}:expired`;
          const alreadyFired = Boolean(current.firedAlerts[expiredKey]);

          if (!alreadyFired) {
            newFired[expiredKey] = now;
            lastExpiredRepeatRef.current[timer.id] = now;
            soundsToTrigger.push(timer);
            const subtitle = `Срок истёк · ${charNames}`;
            pushToast({
              timerId: timer.id,
              title: timer.title,
              subtitle,
              kind: 'expired',
            });
            newLogs.push({
              id: createId('log'),
              timerId: timer.id,
              timerTitle: timer.title,
              characterNames: charNames,
              alertType: 'expired',
              leadMinutes: 0,
              soundLabel,
              triggeredAtMs: now,
            });
            if (
              current.settings.browserNotifications &&
              typeof Notification !== 'undefined' &&
              Notification.permission === 'granted'
            ) {
              try {
                new Notification(timer.title, { body: subtitle });
              } catch {
                // Ignore notification API errors
              }
            }

            // Auto-cycle weekly schedules or recurring interval timers
            if (
              timer.repeatMode === 'weekly_schedule' &&
              timer.weeklySchedule &&
              timer.weeklySchedule.slots.length > 0
            ) {
              const nextMs = getNextWeeklyOccurrenceMs(
                timer.weeklySchedule,
                now + 1500,
                current.settings.serverTimezone,
              );
              if (nextMs !== null) {
                rolledTimers.set(timer.id, nextMs);
              }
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
          } else if (
            current.settings.repeatExpiredAlert &&
            timer.repeatMode === 'none'
          ) {
            const lastRepeat = lastExpiredRepeatRef.current[timer.id] ?? 0;
            if (now - lastRepeat >= current.settings.alertRepeatSec * 1000) {
              lastExpiredRepeatRef.current[timer.id] = now;
              soundsToTrigger.push(timer);
            }
          }
        }
      }

      // Evaluate character boost alerts (Premium Account & King's Runes)
      const boostSoundsToTrigger: Character[] = [];
      const boostDefs: { key: CharacterBoostKind; label: string }[] = [
        { key: 'premiumAccount', label: 'Премиум аккаунт' },
        { key: 'kingRune', label: 'Руны королей' },
      ];
      for (const ch of current.characters) {
        const chSoundLabel = resolveSoundLabel(ch.soundPreset, customSoundsRef.current);
        for (const def of boostDefs) {
          const boost = ch[def.key];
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
              const subtitle = `Истекает через ${formatLeadMinutes(leadMin)}`;
              pushToast({ timerId: '', title, subtitle, kind: 'lead' });
              newLogs.push({
                id: createId('log'),
                timerId: '',
                timerTitle: def.label,
                characterNames: ch.name,
                alertType: 'lead',
                leadMinutes: leadMin,
                soundLabel: chSoundLabel,
                triggeredAtMs: now,
              });
              if (
                current.settings.browserNotifications &&
                typeof Notification !== 'undefined' &&
                Notification.permission === 'granted'
              ) {
                try {
                  new Notification(title, { body: subtitle });
                } catch {
                  // Ignore notification API errors
                }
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
              const subtitle = 'Срок действия истёк';
              pushToast({ timerId: '', title, subtitle, kind: 'expired' });
              newLogs.push({
                id: createId('log'),
                timerId: '',
                timerTitle: def.label,
                characterNames: ch.name,
                alertType: 'expired',
                leadMinutes: 0,
                soundLabel: chSoundLabel,
                triggeredAtMs: now,
              });
              if (
                current.settings.browserNotifications &&
                typeof Notification !== 'undefined' &&
                Notification.permission === 'granted'
              ) {
                try {
                  new Notification(title, { body: subtitle });
                } catch {
                  // Ignore notification API errors
                }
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
        setData((prev) => ({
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
        }));
      }
    }, 1000);

    return () => window.clearInterval(interval);
  }, [pushToast, triggerTimerAudio]);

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
    setData((prev) => {
      const exists = prev.timers.some((t) => t.id === timer.id);
      return {
        ...prev,
        timers: exists
          ? prev.timers.map((t) => (t.id === timer.id ? timer : t))
          : [timer, ...prev.timers],
      };
    });
    pushToast({
      timerId: '',
      title: 'Таймер сохранён',
      subtitle: timer.title,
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
    setData((prev) => ({
      ...prev,
      timers: prev.timers.map((t) => {
        if (t.id !== timerId) return t;
        if (
          t.repeatMode === 'weekly_schedule' &&
          t.weeklySchedule &&
          t.weeklySchedule.slots.length > 0
        ) {
          const nextMs =
            getNextWeeklyOccurrenceMs(
              t.weeklySchedule,
              now + 1000,
              prev.settings.serverTimezone,
            ) ?? now + Math.max(60, t.durationSec || 3600) * 1000;
          return {
            ...t,
            status: 'active',
            targetTimeMs: nextMs,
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
    }));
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

  const handleSaveCharacter = (character: Character) => {
    setData((prev) => {
      const exists = prev.characters.some((c) => c.id === character.id);
      return {
        ...prev,
        characters: exists
          ? prev.characters.map((c) => (c.id === character.id ? character : c))
          : [...prev.characters, character],
      };
    });
  };

  const handleDeleteCharacter = (charId: string) => {
    setData((prev) => ({
      ...prev,
      characters: prev.characters.filter((c) => c.id !== charId),
      timers: prev.timers.map((t) => ({
        ...t,
        characterIds: t.characterIds.filter((id) => id !== charId),
      })),
    }));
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
        const current = c[kind];
        const baseMs =
          mode === 'add' && current?.active && current.expiresAtMs && current.expiresAtMs > now
            ? current.expiresAtMs
            : now;
        return {
          ...c,
          [kind]: {
            active: true,
            expiresAtMs: baseMs + durationMs,
          },
        };
      }),
    }));
  };

  const handleClearCharacterBoost = (charId: string, kind: CharacterBoostKind) => {
    setData((prev) => ({
      ...prev,
      characters: prev.characters.map((c) =>
        c.id === charId
          ? {
              ...c,
              [kind]: { active: false, expiresAtMs: null },
            }
          : c,
      ),
    }));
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
    const nextFromSchedule = tpl.weeklySchedule
      ? getNextWeeklyOccurrenceMs(
          tpl.weeklySchedule,
          now,
          data.settings.serverTimezone,
        )
      : null;
    const targetTimeMs = nextFromSchedule ?? now + tpl.defaultDurationSec * 1000;
    const durationSec = nextFromSchedule
      ? Math.max(60, Math.round((nextFromSchedule - now) / 1000))
      : tpl.defaultDurationSec;

    const timer: TimerItem = {
      id: createId('tmr'),
      title: tpl.title,
      category: tpl.category,
      scope: isGlobal ? 'global' : targetCharIds.length > 1 ? 'multi' : 'single',
      characterIds: isGlobal ? [] : targetCharIds,
      targetTimeMs,
      durationSec,
      repeatMode: tpl.repeatMode,
      repeatIntervalSec: tpl.repeatIntervalSec,
      weeklySchedule: tpl.weeklySchedule
        ? {
            slots: [...tpl.weeklySchedule.slots],
            timezoneMode: tpl.weeklySchedule.timezoneMode,
            sourceTimezone:
              tpl.weeklySchedule.timezoneMode === 'local'
                ? 'local'
                : (tpl.weeklySchedule.sourceTimezone ?? data.settings.serverTimezone),
          }
        : undefined,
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
    openNewTimer({
      title: tpl.title,
      category: tpl.category,
      scope: isGlobal ? 'global' : targetCharIds.length > 1 ? 'multi' : 'single',
      characterIds: isGlobal ? [] : targetCharIds,
      durationSec: tpl.defaultDurationSec,
      repeatMode: tpl.repeatMode,
      repeatIntervalSec: tpl.repeatIntervalSec,
      weeklySchedule: tpl.weeklySchedule
        ? {
            slots: [...tpl.weeklySchedule.slots],
            timezoneMode: tpl.weeklySchedule.timezoneMode,
            sourceTimezone:
              tpl.weeklySchedule.timezoneMode === 'local'
                ? 'local'
                : (tpl.weeklySchedule.sourceTimezone ?? data.settings.serverTimezone),
          }
        : undefined,
      leadAlertMinutes: [...tpl.leadAlertMinutes],
      soundPreset: tpl.recommendedSound,
      alertEnabled: true,
      notes: tpl.description,
    });
  };

  const handleSaveTemplate = (template: EventTemplate) => {
    setData((prev) => {
      const exists = prev.templates.some((t) => t.id === template.id);
      return {
        ...prev,
        templates: exists
          ? prev.templates.map((t) => (t.id === template.id ? template : t))
          : [template, ...prev.templates],
      };
    });
    pushToast({
      timerId: '',
      title: 'Шаблон сохранён',
      subtitle: template.title,
      kind: 'info',
    });
  };

  const handleDuplicateTemplate = (source: EventTemplate) => {
    const copy: EventTemplate = {
      ...source,
      id: createId('tpl'),
      title: `${source.title} (копия)`.slice(0, 80),
      leadAlertMinutes: [...source.leadAlertMinutes],
      weeklySchedule: source.weeklySchedule
        ? {
            slots: source.weeklySchedule.slots.map((s) => ({ ...s })),
            timezoneMode: source.weeklySchedule.timezoneMode,
            ...(source.weeklySchedule.sourceTimezone
              ? { sourceTimezone: source.weeklySchedule.sourceTimezone }
              : {}),
          }
        : undefined,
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
    const nextHidden = !target.hidden;
    setData((prev) => ({
      ...prev,
      templates: prev.templates.map((t) => {
        if (t.id !== templateId) return t;
        if (nextHidden) return { ...t, hidden: true };
        const rest = { ...t };
        delete rest.hidden;
        return rest;
      }),
    }));
    pushToast({
      timerId: '',
      title: nextHidden ? 'Шаблон скрыт' : 'Шаблон восстановлен',
      subtitle: target.title,
      kind: 'info',
    });
  };

  const handleRestoreAllHiddenTemplates = () => {
    const restoredCount = dataRef.current.templates.filter((t) => t.hidden).length;
    if (restoredCount === 0) return;
    setData((prev) => ({
      ...prev,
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
      subtitle: `Возвращено в список: ${restoredCount}.`,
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
    const now = Date.now();
    const excludeId = region === 'eu' ? 'aw-fort-capture-br' : 'aw-fort-capture-eu';
    const currentArcane = dataRef.current.templates.filter((tpl) =>
      tpl.id.startsWith('aw-'),
    );
    const sourcePack =
      currentArcane.length > 0
        ? currentArcane.filter((tpl) => !tpl.hidden)
        : ARCANEWORLD_EVENT_TEMPLATES;
    const selectedTemplates = sourcePack.filter((tpl) => tpl.id !== excludeId);

    let addedCount = 0;
    setData((prev) => {
      const existingTitles = new Set(prev.timers.map((t) => t.title.toLowerCase()));
      const newTimers: TimerItem[] = [];

      for (const tpl of selectedTemplates) {
        if (existingTitles.has(tpl.title.toLowerCase())) continue;
        const scheduleWithTz = tpl.weeklySchedule
          ? {
              slots: [...tpl.weeklySchedule.slots],
              timezoneMode: tpl.weeklySchedule.timezoneMode,
              sourceTimezone:
                tpl.weeklySchedule.timezoneMode === 'local'
                  ? 'local'
                  : (tpl.weeklySchedule.sourceTimezone ?? 'utc+3'),
            }
          : undefined;
        const nextMs =
          getNextWeeklyOccurrenceMs(scheduleWithTz, now, 'utc+3') ??
          now + tpl.defaultDurationSec * 1000;
        newTimers.push({
          id: createId('tmr'),
          title: tpl.title,
          category: tpl.category,
          scope: isGlobal ? 'global' : targetCharIds.length > 1 ? 'multi' : 'single',
          characterIds: isGlobal ? [] : targetCharIds,
          targetTimeMs: nextMs,
          durationSec: Math.max(60, Math.round((nextMs - now) / 1000)),
          repeatMode: tpl.repeatMode,
          repeatIntervalSec: tpl.repeatIntervalSec,
          weeklySchedule: scheduleWithTz,
          leadAlertMinutes: [...tpl.leadAlertMinutes],
          soundPreset: tpl.recommendedSound,
          alertEnabled: true,
          status: 'active',
          pausedRemainingSec: 0,
          notes: tpl.description,
          createdAtMs: now,
        });
      }

      addedCount = newTimers.length;
      if (newTimers.length === 0) return prev;

      // Never recalculate or shift existing timers when importing ArcaneWorld pack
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
          ? `Добавлено событий: ${addedCount} (по расписанию сервера ${getTimezoneLabel('utc+3')}).`
          : 'Все события уже добавлены. Существующие таймеры не изменены.',
      kind: 'info',
    });
  };

  const handleClearAll = async () => {
    await clearAllCustomSounds();
    setCustomSounds([]);
    lastExpiredRepeatRef.current = {};
    setData(createEmptyData());
  };

  const activeExpiredCount = data.timers.filter(
    (t) => t.status === 'active' && t.targetTimeMs <= nowMs,
  ).length;

  const navigate = (view: ActiveView) => {
    setActiveView(view);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#0C0F14] text-[#E6E9EF] flex">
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
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-[#10141C] border-r border-[#202836] flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 shrink-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-6 flex items-center justify-between border-b border-[#202836] shrink-0">
          <button
            type="button"
            onClick={() => navigate('overview')}
            className="text-base font-display font-bold tracking-tight text-[#F1F5F9] whitespace-nowrap shrink-0"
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

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(item.id)}
                className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-md text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#1B222E] text-[#E6B862]'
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
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#202836] space-y-2.5">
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
        <header className="h-16 px-4 sm:px-6 lg:px-8 border-b border-[#202836] bg-[#0C0F14]/95 sticky top-0 z-30 flex items-center justify-between gap-4">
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
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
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
        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-[1360px] w-full mx-auto">
          {activeView === 'overview' && (
            <OverviewView
              nowMs={nowMs}
              serverTimezone={data.settings.serverTimezone}
              displayTimezone={data.settings.displayTimezone}
              characters={data.characters}
              timers={data.timers}
              alertLogs={data.alertLogs}
              customSounds={customSounds}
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
              onClearLogs={() => setData((prev) => ({ ...prev, alertLogs: [] }))}
            />
          )}

          {activeView === 'calendar' && (
            <CalendarView
              nowMs={nowMs}
              timers={data.timers}
              characters={data.characters}
              serverTimezone={data.settings.serverTimezone}
              displayTimezone={data.settings.displayTimezone}
              onChangeDisplayTimezone={(tz) => handleUpdateSettings({ displayTimezone: tz })}
              onEditTimer={openEditTimer}
              onAddForDay={(weekday) =>
                openNewTimer({
                  category: 'event',
                  repeatMode: 'weekly_schedule',
                  weeklySchedule: {
                    slots: [{ weekday, time: '20:00' }],
                    timezoneMode: 'server',
                    sourceTimezone: data.settings.serverTimezone,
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
              serverTimezone={data.settings.serverTimezone}
              displayTimezone={data.settings.displayTimezone}
              timers={data.timers}
              characters={data.characters}
              customSounds={customSounds}
              onNewTimer={() => openNewTimer()}
              onEditTimer={openEditTimer}
              onDeleteTimer={handleDeleteTimer}
              onTogglePause={handleTogglePause}
              onResetTimer={handleResetTimer}
              onTestSound={(timer) => void triggerTimerAudio(timer, true)}
              onBulkAction={handleBulkTimerAction}
            />
          )}

          {activeView === 'characters' && (
            <CharactersView
              nowMs={nowMs}
              displayTimezone={data.settings.displayTimezone}
              characters={data.characters}
              timers={data.timers}
              customSounds={customSounds}
              onAddCharacter={() => {
                setEditingCharacter(null);
                setCharModalOpen(true);
              }}
              onEditCharacter={(ch) => {
                setEditingCharacter(ch);
                setCharModalOpen(true);
              }}
              onDeleteCharacter={handleDeleteCharacter}
              onToggleMute={handleToggleCharacterMute}
              onTestSound={(ch) =>
                void playSound(ch.soundPreset, ch.volume, data.settings.defaultSound)
              }
              onVolumeChange={handleCharacterVolumeChange}
              onExtendBoost={handleExtendCharacterBoost}
              onClearBoost={handleClearCharacterBoost}
              credentialCharIds={credentialCharIds}
              onOpenCabinet={(ch) => void handleOpenCabinet(ch)}
            />
          )}

          {activeView === 'sounds' && (
            <SoundsView
              settings={data.settings}
              characters={data.characters}
              customSounds={customSounds}
              onUpdateSettings={handleUpdateSettings}
              onUploadCustomSound={handleUploadCustomSound}
              onDeleteCustomSound={handleDeleteCustomSound}
              onRequestBrowserNotifications={() => void handleRequestBrowserNotifications()}
            />
          )}

          {activeView === 'templates' && (
            <TemplatesView
              templates={data.templates}
              characters={data.characters}
              serverTimezone={data.settings.serverTimezone}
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
              onLoadStarter={() => {
                lastExpiredRepeatRef.current = {};
                setData(createStarterData());
              }}
              onClearAll={() => void handleClearAll()}
            />
          )}
        </main>
      </div>

      {/* Modals */}
      <TimerModal
        open={timerModalOpen}
        editingTimer={editingTimer}
        initialDraft={timerDraft}
        characters={data.characters}
        customSounds={customSounds}
        settings={data.settings}
        onClose={() => setTimerModalOpen(false)}
        onSave={handleSaveTimer}
      />

      <CharacterModal
        open={charModalOpen}
        editingCharacter={editingCharacter}
        customSounds={customSounds}
        displayTimezone={data.settings.displayTimezone}
        onClose={() => setCharModalOpen(false)}
        onSave={handleSaveCharacter}
        onCredentialsChanged={() => void refreshCredentialIds()}
      />

      <TemplateModal
        open={templateModalOpen}
        editingTemplate={editingTemplate}
        settings={data.settings}
        onClose={() => setTemplateModalOpen(false)}
        onSave={handleSaveTemplate}
      />

      {/* Active Notification Toasts */}
      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        onResetTimer={handleResetTimer}
      />

      {!isOnline && (
        <div className="fixed bottom-4 left-4 z-40 px-3 py-1.5 text-xs font-medium bg-[#262016] border border-[#D4A14A]/50 text-[#E6B862] rounded-md shadow-lg">
          Автономный режим — все локальные данные доступны
        </div>
      )}
    </div>
  );
}
