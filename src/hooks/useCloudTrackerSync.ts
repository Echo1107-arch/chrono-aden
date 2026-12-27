import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  APP_CLOUD_VERSION,
  buildSyncedCharacterPayload,
  buildTrackerReportPayload,
  createDesktopPairingCode,
  deleteCloudCharacter,
  deleteSyncedDevice,
  deleteTrackerReport,
  ensureUserWorkspace,
  hashSyncedCharacterRecord,
  isUntouchedStarterCharacters,
  loadLocalDeviceConfig,
  type LocalDeviceConfig,
  registerWithEmailPassword,
  resetCloudPassword,
  saveLocalDeviceConfig,
  signInWithDesktopPairingCode,
  signInWithEmailPassword,
  signInWithGoogleSmart,
  signOutCloud,
  subscribeUserCharacters,
  subscribeUserDevices,
  subscribeUserTrackerReports,
  type SyncedCharacterRecord,
  type SyncedDeviceRecord,
  type SyncedTrackerReportRecord,
  upsertCloudCharacter,
  upsertSyncedDevice,
  upsertTrackerReport,
} from '../lib/cloudSync';
import { auth } from '../lib/firebase';
import { isDesktopApp } from '../lib/storage';
import type { Character, ServerProfile } from '../types';
import { characterHasConfiguredZones } from './useMultiWindowTracker';

const PUBLISH_THROTTLE_MS = 10_000;
const HEARTBEAT_INTERVAL_MS = 90_000;
const FRESH_POLLING_MS = 3 * 60 * 1000;

function normalizeCharIdentity(name: string, serverName: string): string {
  return `${name.trim().toLowerCase()}::${serverName.trim().toLowerCase()}`;
}

function selectCharactersToPublish(
  chars: Character[],
  deviceTrackerIds: Set<string>,
  activeIds: Set<string>,
  existingReports: SyncedTrackerReportRecord[],
  deviceId: string,
): Character[] {
  const now = Date.now();
  const otherActiveCharIds = new Set<string>();

  for (const rep of existingReports) {
    if (rep.deviceId === deviceId) continue;
    if (rep.pollingActive && now - (rep.updatedAtMs || rep.sourceUpdatedAtMs || 0) < FRESH_POLLING_MS) {
      otherActiveCharIds.add(rep.characterId);
    }
  }

  return chars.filter((ch) => {
    // 1. Always publish characters currently live-polling on THIS PC
    if (activeIds.has(ch.id)) return true;

    // 2. Only publish characters explicitly added to THIS device's Tracker
    if (!deviceTrackerIds.has(ch.id)) return false;

    // 3. Avoid overriding another PC that is actively live-polling this same character right now
    if (otherActiveCharIds.has(ch.id)) return false;

    return characterHasConfiguredZones(ch) || true;
  });
}

export interface CloudTrackerSyncApi {
  authReady: boolean;
  user: User | null;
  authBusy: boolean;
  deviceConfig: LocalDeviceConfig;
  appVersion: string;
  devices: SyncedDeviceRecord[];
  reports: SyncedTrackerReportRecord[];
  cloudCharacters: SyncedCharacterRecord[];
  cloudRosterReady: boolean;
  publishedCharacterCount: number;
  syncing: boolean;
  lastSyncAtMs: number | null;
  error: string | null;
  onlineDevicesCount: number;
  signIn: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (email: string, password: string, displayName?: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  signInWithPairingCode: (rawCode: string) => Promise<void>;
  generatePairingCode: () => Promise<string>;
  signOut: () => Promise<void>;
  renameDevice: (nextName: string) => Promise<void>;
  toggleAutoPublish: (enabled: boolean) => Promise<void>;
  pushNow: () => Promise<number>;
  deleteCharacterFromCloud: (charId: string) => Promise<void>;
  removeDevice: (deviceId: string) => Promise<void>;
  removeReport: (reportId: string) => Promise<void>;
  clearError: () => void;
}

function formatReadableError(
  err: unknown,
  context?: 'email' | 'pairing' | 'google',
): string {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw) as { error?: string; operationType?: string; path?: string };
    if (parsed?.error) {
      if (parsed.error.toLowerCase().includes('permission')) {
        const whereHint = parsed.operationType ? ` (${parsed.operationType})` : '';
        return `Нет прав доступа к облачной базе${whereHint}. Опубликуйте обновлённые правила в Firestore → Rules → Publish (без проверки email_verified).`;
      }
      return parsed.error;
    }
  } catch {
    // Plain error message
  }
  if (raw.includes('operation-not-allowed')) {
    return 'Вход по Email и паролю ещё не включён в Firebase Console: откройте Authentication → Sign-in method → Email/Password → Enable.';
  }
  if (raw.includes('email-already-in-use')) {
    return 'Этот Email уже зарегистрирован. Переключитесь на «Вход» или нажмите «Забыли пароль?».';
  }
  if (raw.includes('invalid-email')) {
    return 'Некорректный формат Email.';
  }
  if (raw.includes('weak-password')) {
    return 'Пароль слишком простой — введите минимум 6 символов.';
  }
  if (raw.includes('too-many-requests')) {
    return 'Слишком много попыток входа. Подождите пару минут и попробуйте снова.';
  }
  if (raw.includes('user-disabled')) {
    return 'Этот аккаунт отключён в Firebase Console.';
  }
  if (raw.includes('user-not-found') || raw.includes('wrong-password')) {
    return 'Неверный Email или пароль. Проверьте данные или нажмите «Забыли пароль?».';
  }
  if (raw.includes('unauthorized-domain')) {
    return 'Домен localhost не добавлен в разрешённые домены Firebase. Войдите по Email и паролю или через код из веб-версии.';
  }
  if (raw.includes('invalid-credential') || raw.includes('expired')) {
    if (context === 'email') {
      return 'Неверный Email или пароль. Проверьте данные или нажмите «Забыли пароль?».';
    }
    return 'Срок действия кода входа истёк (действует ~1 час). Создайте новый код в веб-версии и вставьте его снова.';
  }
  if (raw.includes('popup-closed-by-user')) {
    return 'Окно входа Google было закрыто до завершения.';
  }
  if (raw.includes('popup-blocked')) {
    return 'Браузер заблокировал всплывающее окно Google. Разрешите всплывающие окна для сайта.';
  }
  if (raw.includes('network-request-failed')) {
    return 'Нет соединения с облачным сервером. Проверьте интернет.';
  }
  return raw;
}

export function useCloudTrackerSync(
  characters: Character[],
  servers: ServerProfile[],
  isOnline: boolean,
  activeTrackerCharIds: Set<string>,
  deviceTrackerCharIds: Set<string>,
  onCloudCharactersSync?: (cloudChars: SyncedCharacterRecord[], deletedIds: string[]) => void,
): CloudTrackerSyncApi {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [deviceConfig, setDeviceConfig] = useState<LocalDeviceConfig>(() =>
    loadLocalDeviceConfig(),
  );
  const [appVersion, setAppVersion] = useState<string>(APP_CLOUD_VERSION);
  const [devices, setDevices] = useState<SyncedDeviceRecord[]>([]);
  const [reports, setReports] = useState<SyncedTrackerReportRecord[]>([]);
  const [cloudCharacters, setCloudCharacters] = useState<SyncedCharacterRecord[]>([]);
  const [cloudRosterReady, setCloudRosterReady] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncAtMs, setLastSyncAtMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [workspaceReadyUid, setWorkspaceReadyUid] = useState<string | null>(null);

  const charactersRef = useRef(characters);
  charactersRef.current = characters;
  const serversRef = useRef(servers);
  serversRef.current = servers;
  const deviceConfigRef = useRef(deviceConfig);
  deviceConfigRef.current = deviceConfig;
  const appVersionRef = useRef(appVersion);
  appVersionRef.current = appVersion;
  const reportsRef = useRef(reports);
  reportsRef.current = reports;
  const cloudCharactersRef = useRef(cloudCharacters);
  cloudCharactersRef.current = cloudCharacters;
  const activeTrackerCharIdsRef = useRef(activeTrackerCharIds);
  activeTrackerCharIdsRef.current = activeTrackerCharIds;
  const deviceTrackerCharIdsRef = useRef(deviceTrackerCharIds);
  deviceTrackerCharIdsRef.current = deviceTrackerCharIds;
  const onCloudCharactersSyncRef = useRef(onCloudCharactersSync);
  onCloudCharactersSyncRef.current = onCloudCharactersSync;

  const lastPushedHashesRef = useRef<Map<string, string>>(new Map());
  const lastSyncedCharHashesRef = useRef<Map<string, string>>(new Map());
  const knownCloudCharIdsRef = useRef<Set<string>>(new Set());
  const hasReceivedInitialRosterRef = useRef<boolean>(false);
  const lastPushAtMsRef = useRef<number>(0);
  const pushInFlightRef = useRef<boolean>(false);
  const rosterPushInFlightRef = useRef<boolean>(false);

  // Hydrate desktop hostname & version once on Electron launch
  useEffect(() => {
    if (!isDesktopApp() || !window.adenDesktop?.getInfo) return;
    let active = true;
    void window.adenDesktop.getInfo().then((info) => {
      if (!active || !info) return;
      if (info.version) setAppVersion(info.version);
      if (info.hostname) {
        setDeviceConfig((prev) => {
          if (prev.deviceName === 'ПК Адена') {
            return saveLocalDeviceConfig({
              ...prev,
              deviceName: `ПК (${info.hostname})`.slice(0, 60),
            });
          }
          return prev;
        });
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setWorkspaceReadyUid(null);
        setDevices([]);
        setReports([]);
        setCloudCharacters([]);
        setCloudRosterReady(false);
        setLastSyncAtMs(null);
        lastPushedHashesRef.current.clear();
        lastSyncedCharHashesRef.current.clear();
        knownCloudCharIdsRef.current.clear();
        hasReceivedInitialRosterRef.current = false;
      }
    });
    return () => unsub();
  }, []);

  // Bootstrap workspace + device registration when authenticated
  useEffect(() => {
    if (!authReady || !user || !isOnline) return;
    let cancelled = false;
    const uid = user.uid;

    const init = async () => {
      try {
        await ensureUserWorkspace(user);
        if (cancelled) return;
        const publishCount = selectCharactersToPublish(
          charactersRef.current,
          deviceTrackerCharIdsRef.current,
          activeTrackerCharIdsRef.current,
          reportsRef.current,
          deviceConfigRef.current.deviceId,
        ).length;
        await upsertSyncedDevice(uid, deviceConfigRef.current, {
          appVersion: appVersionRef.current,
          characterCount: publishCount,
          status: 'online',
        });
        if (cancelled) return;
        setWorkspaceReadyUid(uid);
        setError(null);
      } catch (err) {
        if (!cancelled) {
          setError(formatReadableError(err));
        }
      }
    };

    void init();
    return () => {
      cancelled = true;
    };
  }, [authReady, user, isOnline]);

  // Realtime Firestore listeners (strictly gated on authReady && user)
  useEffect(() => {
    if (!authReady || !user) return;
    const uid = user.uid;

    const unsubDevices = subscribeUserDevices(
      uid,
      (nextDevices) => {
        setDevices(nextDevices);
      },
      (err) => {
        setError(formatReadableError(err));
      },
    );

    const unsubReports = subscribeUserTrackerReports(
      uid,
      (nextReports) => {
        setReports(nextReports);
      },
      (err) => {
        setError(formatReadableError(err));
      },
    );

    const unsubCharacters = subscribeUserCharacters(
      uid,
      (nextChars) => {
        const nextIds = new Set(nextChars.map((c) => c.characterId));
        const deletedIds: string[] = [];
        if (hasReceivedInitialRosterRef.current) {
          for (const prevId of knownCloudCharIdsRef.current) {
            if (!nextIds.has(prevId)) {
              deletedIds.push(prevId);
              lastSyncedCharHashesRef.current.delete(prevId);
            }
          }
        }
        knownCloudCharIdsRef.current = nextIds;
        for (const rec of nextChars) {
          lastSyncedCharHashesRef.current.set(rec.characterId, hashSyncedCharacterRecord(rec));
        }
        hasReceivedInitialRosterRef.current = true;
        setCloudCharacters(nextChars);
        setCloudRosterReady(true);
        onCloudCharactersSyncRef.current?.(nextChars, deletedIds);
      },
      (err) => {
        setError(formatReadableError(err));
      },
    );

    return () => {
      unsubDevices();
      unsubReports();
      unsubCharacters();
    };
  }, [authReady, user]);

  // Core push routine (forced or hash-deduplicated)
  const runPublish = useCallback(
    async (force: boolean): Promise<number> => {
      if (!user || !isOnline || workspaceReadyUid !== user.uid) return 0;
      if (pushInFlightRef.current) return 0;

      const cfg = deviceConfigRef.current;
      const chars = charactersRef.current;
      const srvs = serversRef.current;
      const activeIds = activeTrackerCharIdsRef.current;

      const ownedChars = selectCharactersToPublish(
        chars,
        deviceTrackerCharIdsRef.current,
        activeIds,
        reportsRef.current,
        cfg.deviceId,
      );

      const builtList = ownedChars.map((ch) =>
        buildTrackerReportPayload(cfg, ch, srvs, activeIds.has(ch.id)),
      );

      const toUpload = force
        ? builtList
        : builtList.filter((b) => lastPushedHashesRef.current.get(b.reportId) !== b.hash);

      // Detect stale reports on this device (deleted characters or characters now tracked on another PC)
      const localReportIds = new Set(builtList.map((b) => b.reportId));
      const staleOwnReports = reportsRef.current.filter(
        (r) => r.deviceId === cfg.deviceId && !localReportIds.has(r.id),
      );

      if (!force && toUpload.length === 0 && staleOwnReports.length === 0) {
        return 0;
      }

      pushInFlightRef.current = true;
      setSyncing(true);
      try {
        await upsertSyncedDevice(user.uid, cfg, {
          appVersion: appVersionRef.current,
          characterCount: builtList.length,
          status: 'online',
        });

        for (const item of toUpload) {
          await upsertTrackerReport(user.uid, cfg.deviceId, item);
          lastPushedHashesRef.current.set(item.reportId, item.hash);
        }

        for (const stale of staleOwnReports) {
          await deleteTrackerReport(user.uid, stale.id);
          lastPushedHashesRef.current.delete(stale.id);
        }

        const now = Date.now();
        lastPushAtMsRef.current = now;
        setLastSyncAtMs(now);
        setError(null);
        return toUpload.length;
      } catch (err) {
        setError(formatReadableError(err));
        return 0;
      } finally {
        pushInFlightRef.current = false;
        setSyncing(false);
      }
    },
    [user, isOnline, workspaceReadyUid],
  );

  // Automatic throttled publish whenever local characters/tracker stats change
  useEffect(() => {
    if (!user || !isOnline || workspaceReadyUid !== user.uid || !cloudRosterReady) return;
    if (!deviceConfig.autoPublish) return;

    const elapsed = Date.now() - lastPushAtMsRef.current;
    const waitMs = elapsed >= PUBLISH_THROTTLE_MS ? 600 : PUBLISH_THROTTLE_MS - elapsed;

    const timer = window.setTimeout(() => {
      void runPublish(false);
    }, waitMs);

    return () => window.clearTimeout(timer);
  }, [
    characters,
    servers,
    activeTrackerCharIds,
    deviceTrackerCharIds,
    deviceConfig,
    user,
    isOnline,
    workspaceReadyUid,
    cloudRosterReady,
    runPublish,
  ]);

  // Automatically clean up stale own duplicate reports when reports snapshot updates
  useEffect(() => {
    if (!user || !isOnline || workspaceReadyUid !== user.uid || !cloudRosterReady) return;
    const cfg = deviceConfigRef.current;
    const ownReports = reports.filter((r) => r.deviceId === cfg.deviceId);
    if (ownReports.length === 0) return;

    const desiredIds = new Set(
      selectCharactersToPublish(
        charactersRef.current,
        deviceTrackerCharIdsRef.current,
        activeTrackerCharIdsRef.current,
        reports,
        cfg.deviceId,
      ).map((ch) => `${cfg.deviceId}__${ch.id}`),
    );
    const hasStaleOwn = ownReports.some((r) => !desiredIds.has(r.id));
    if (!hasStaleOwn) return;

    const timer = window.setTimeout(() => {
      void runPublish(false);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [reports, deviceTrackerCharIds, user, isOnline, workspaceReadyUid, cloudRosterReady, runPublish]);

  // Two-way roster push: upload new or edited local characters to /users/{uid}/characters
  const pushCharactersRoster = useCallback(
    async (force: boolean): Promise<number> => {
      if (!user || !isOnline || workspaceReadyUid !== user.uid || !cloudRosterReady) return 0;
      if (rosterPushInFlightRef.current) return 0;

      const chars = charactersRef.current;
      const srvs = serversRef.current;
      const cfg = deviceConfigRef.current;

      // Never overwrite a populated cloud roster with untouched demo starter characters from a fresh PC
      if (cloudCharactersRef.current.length > 0 && isUntouchedStarterCharacters(chars)) {
        return 0;
      }

      // Prevent creating duplicate cloud docs if the same character (name + server) already exists under another ID
      const cloudIdByIdentity = new Map<string, string>();
      for (const rec of cloudCharactersRef.current) {
        const key = normalizeCharIdentity(rec.name, rec.serverName);
        if (!cloudIdByIdentity.has(key)) {
          cloudIdByIdentity.set(key, rec.characterId);
        }
      }

      const builtList = chars
        .map((ch) => buildSyncedCharacterPayload(cfg.deviceId, ch, srvs))
        .filter((item) => {
          const identity = normalizeCharIdentity(
            item.mutableFields.name,
            item.mutableFields.serverName,
          );
          const existingCloudId = cloudIdByIdentity.get(identity);
          return !existingCloudId || existingCloudId === item.characterId;
        });

      const toUpload = force
        ? builtList
        : builtList.filter((b) => lastSyncedCharHashesRef.current.get(b.characterId) !== b.hash);

      if (toUpload.length === 0) return 0;

      rosterPushInFlightRef.current = true;
      try {
        for (const item of toUpload) {
          await upsertCloudCharacter(user.uid, item);
          lastSyncedCharHashesRef.current.set(item.characterId, item.hash);
          knownCloudCharIdsRef.current.add(item.characterId);
        }
        setLastSyncAtMs(Date.now());
        return toUpload.length;
      } catch (err) {
        setError(formatReadableError(err));
        return 0;
      } finally {
        rosterPushInFlightRef.current = false;
      }
    },
    [user, isOnline, workspaceReadyUid, cloudRosterReady],
  );

  // Automatic debounced character roster sync whenever characters/servers change
  useEffect(() => {
    if (!user || !isOnline || workspaceReadyUid !== user.uid || !cloudRosterReady) return;
    const timer = window.setTimeout(() => {
      void pushCharactersRoster(false);
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [characters, servers, user, isOnline, workspaceReadyUid, cloudRosterReady, pushCharactersRoster]);

  // Periodic lightweight device heartbeat (every 90s)
  useEffect(() => {
    if (!user || !isOnline || workspaceReadyUid !== user.uid) return;
    const interval = window.setInterval(() => {
      const publishCount = selectCharactersToPublish(
        charactersRef.current,
        deviceTrackerCharIdsRef.current,
        activeTrackerCharIdsRef.current,
        reportsRef.current,
        deviceConfigRef.current.deviceId,
      ).length;
      void upsertSyncedDevice(user.uid, deviceConfigRef.current, {
        appVersion: appVersionRef.current,
        characterCount: publishCount,
        status: deviceConfigRef.current.autoPublish ? 'online' : 'idle',
      }).catch((err) => {
        setError(formatReadableError(err));
      });
    }, HEARTBEAT_INTERVAL_MS);

    return () => window.clearInterval(interval);
  }, [user, isOnline, workspaceReadyUid]);

  const signIn = useCallback(async () => {
    setAuthBusy(true);
    setError(null);
    try {
      await signInWithGoogleSmart();
    } catch (err) {
      setError(formatReadableError(err, 'google'));
      throw err;
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const signInWithEmailAction = useCallback(async (email: string, password: string) => {
    setAuthBusy(true);
    setError(null);
    try {
      await signInWithEmailPassword(email, password);
    } catch (err) {
      setError(formatReadableError(err, 'email'));
      throw err;
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const registerWithEmailAction = useCallback(
    async (email: string, password: string, displayName?: string) => {
      setAuthBusy(true);
      setError(null);
      try {
        await registerWithEmailPassword(email, password, displayName);
      } catch (err) {
        setError(formatReadableError(err, 'email'));
        throw err;
      } finally {
        setAuthBusy(false);
      }
    },
    [],
  );

  const resetPasswordAction = useCallback(async (email: string) => {
    setAuthBusy(true);
    setError(null);
    try {
      await resetCloudPassword(email);
    } catch (err) {
      setError(formatReadableError(err, 'email'));
      throw err;
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const signInWithPairingCodeAction = useCallback(async (rawCode: string) => {
    setAuthBusy(true);
    setError(null);
    try {
      await signInWithDesktopPairingCode(rawCode);
    } catch (err) {
      setError(formatReadableError(err, 'pairing'));
      throw err;
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const generatePairingCodeAction = useCallback(async (): Promise<string> => {
    setAuthBusy(true);
    setError(null);
    try {
      return await createDesktopPairingCode();
    } catch (err) {
      setError(formatReadableError(err));
      throw err;
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const signOutAction = useCallback(async () => {
    setAuthBusy(true);
    setError(null);
    try {
      await signOutCloud();
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const renameDevice = useCallback(
    async (nextName: string) => {
      const updated = saveLocalDeviceConfig({
        ...deviceConfigRef.current,
        deviceName: nextName,
      });
      setDeviceConfig(updated);
      lastPushedHashesRef.current.clear();
      if (user && isOnline && workspaceReadyUid === user.uid) {
        await runPublish(true);
      }
    },
    [user, isOnline, workspaceReadyUid, runPublish],
  );

  const toggleAutoPublish = useCallback(
    async (enabled: boolean) => {
      const updated = saveLocalDeviceConfig({
        ...deviceConfigRef.current,
        autoPublish: enabled,
      });
      setDeviceConfig(updated);
      if (user && isOnline && workspaceReadyUid === user.uid) {
        try {
          const publishCount = selectCharactersToPublish(
            charactersRef.current,
            deviceTrackerCharIdsRef.current,
            activeTrackerCharIdsRef.current,
            reportsRef.current,
            updated.deviceId,
          ).length;
          await upsertSyncedDevice(user.uid, updated, {
            appVersion: appVersionRef.current,
            characterCount: publishCount,
            status: enabled ? 'online' : 'idle',
          });
          if (enabled) {
            await runPublish(true);
          }
        } catch (err) {
          setError(formatReadableError(err));
        }
      }
    },
    [user, isOnline, workspaceReadyUid, runPublish],
  );

  const pushNow = useCallback(async () => {
    const [rosterCount, reportCount] = await Promise.all([
      pushCharactersRoster(true),
      runPublish(true),
    ]);
    return Math.max(rosterCount, reportCount);
  }, [pushCharactersRoster, runPublish]);

  const deleteCharacterFromCloudAction = useCallback(
    async (charId: string) => {
      if (!user || !isOnline) return;
      try {
        knownCloudCharIdsRef.current.delete(charId);
        lastSyncedCharHashesRef.current.delete(charId);
        await deleteCloudCharacter(user.uid, charId);
      } catch (err) {
        setError(formatReadableError(err));
      }
    },
    [user, isOnline],
  );

  const removeDevice = useCallback(
    async (deviceId: string) => {
      if (!user) return;
      const reportIds = reportsRef.current
        .filter((r) => r.deviceId === deviceId)
        .map((r) => r.id);
      try {
        await deleteSyncedDevice(user.uid, deviceId, reportIds);
        if (deviceId === deviceConfigRef.current.deviceId) {
          lastPushedHashesRef.current.clear();
        }
      } catch (err) {
        setError(formatReadableError(err));
      }
    },
    [user],
  );

  const removeReport = useCallback(
    async (reportId: string) => {
      if (!user) return;
      try {
        await deleteTrackerReport(user.uid, reportId);
        lastPushedHashesRef.current.delete(reportId);
      } catch (err) {
        setError(formatReadableError(err));
      }
    },
    [user],
  );

  const clearError = useCallback(() => setError(null), []);

  const nowCheck = Date.now();
  const onlineDevicesCount = devices.filter(
    (d) => nowCheck - d.lastSeenAtMs < 3 * 60 * 1000,
  ).length;
  const publishedCharacterCount = selectCharactersToPublish(
    characters,
    deviceTrackerCharIds,
    activeTrackerCharIds,
    reports,
    deviceConfig.deviceId,
  ).length;

  return {
    authReady,
    user,
    authBusy,
    deviceConfig,
    appVersion,
    devices,
    reports,
    cloudCharacters,
    cloudRosterReady,
    publishedCharacterCount,
    syncing,
    lastSyncAtMs,
    error,
    onlineDevicesCount,
    signIn,
    signInWithEmail: signInWithEmailAction,
    registerWithEmail: registerWithEmailAction,
    resetPassword: resetPasswordAction,
    signInWithPairingCode: signInWithPairingCodeAction,
    generatePairingCode: generatePairingCodeAction,
    signOut: signOutAction,
    renameDevice,
    toggleAutoPublish,
    pushNow,
    deleteCharacterFromCloud: deleteCharacterFromCloudAction,
    removeDevice,
    removeReport,
    clearError,
  };
}
