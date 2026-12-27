import {
  GoogleAuthProvider,
  signInWithCredential,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  type Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { firebaseConfig } from './firebaseConfig';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './firebase';
import { isDesktopApp } from './storage';
import {
  countLowStockItems,
  getEffectiveCombatType,
  getOrCreateTracker,
  isShotLow,
} from './tracker';
import type {
  Character,
  CharacterCombatType,
  ServerChronicle,
  ServerProfile,
} from '../types';

export const APP_CLOUD_VERSION = '1.4.0-beta.5';
export const FIREBASE_PROJECT_ID = firebaseConfig.projectId || '';
const LOCAL_DEVICE_CONFIG_KEY = 'aden_cloud_device_v1';
const PAIRING_CODE_PREFIX = 'ADEN-AUTH-1.';

export interface LocalDeviceConfig {
  deviceId: string;
  deviceName: string;
  autoPublish: boolean;
}

export interface CloudConsumableItem {
  name: string;
  count: number;
  lowThreshold?: number;
  isLow: boolean;
}

export interface SyncedDeviceRecord {
  id: string;
  ownerId: string;
  deviceId: string;
  name: string;
  platform: 'desktop' | 'web';
  appVersion: string;
  characterCount: number;
  autoPublish: boolean;
  status: 'online' | 'idle';
  lastSeenAtMs: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface SyncedTrackerReportRecord {
  id: string;
  ownerId: string;
  deviceId: string;
  deviceName: string;
  characterId: string;
  characterName: string;
  serverName: string;
  chronicle: ServerChronicle;
  charClass: string;
  combatType: CharacterCombatType;
  colorHex: string;
  level: number;
  expPercent: number;
  adena: number;
  coins: number;
  soulshotsPresent: boolean;
  spiritshotsPresent: boolean;
  lowStockCount: number;
  consumables: CloudConsumableItem[];
  pollingActive: boolean;
  sourceUpdatedAtMs: number;
  updatedAtMs: number;
}

function sanitizeIdSegment(raw: string, fallback: string, maxLen: number): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, maxLen);
  return cleaned.length >= 1 ? cleaned : fallback;
}

function clampString(raw: string, fallback: string, maxLen: number): string {
  const trimmed = String(raw || '').trim().slice(0, maxLen);
  return trimmed.length >= 1 ? trimmed : fallback;
}

function clampNumber(val: number, min: number, max: number, integer = false): number {
  const n = Number.isFinite(val) ? val : min;
  const clamped = Math.max(min, Math.min(max, n));
  return integer ? Math.round(clamped) : Math.round(clamped * 10000) / 10000;
}

function sanitizeHexColor(raw: string | undefined): string {
  if (typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.trim())) {
    return raw.trim();
  }
  return '#D4A14A';
}

function generateDeviceId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `dev_${rand}`.slice(0, 32);
}

export function loadLocalDeviceConfig(): LocalDeviceConfig {
  const defaultName = isDesktopApp() ? 'ПК Адена' : 'Веб-браузер';
  try {
    const raw = window.localStorage.getItem(LOCAL_DEVICE_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalDeviceConfig>;
      const deviceId =
        typeof parsed.deviceId === 'string' && /^[a-zA-Z0-9_-]{3,48}$/.test(parsed.deviceId)
          ? parsed.deviceId
          : generateDeviceId();
      const deviceName = clampString(parsed.deviceName || '', defaultName, 60);
      const autoPublish =
        typeof parsed.autoPublish === 'boolean' ? parsed.autoPublish : isDesktopApp();
      const cfg: LocalDeviceConfig = { deviceId, deviceName, autoPublish };
      window.localStorage.setItem(LOCAL_DEVICE_CONFIG_KEY, JSON.stringify(cfg));
      return cfg;
    }
  } catch {
    // Fallback below
  }

  const fresh: LocalDeviceConfig = {
    deviceId: generateDeviceId(),
    deviceName: defaultName,
    autoPublish: isDesktopApp(),
  };
  try {
    window.localStorage.setItem(LOCAL_DEVICE_CONFIG_KEY, JSON.stringify(fresh));
  } catch {
    // Ignore storage quota errors
  }
  return fresh;
}

export function saveLocalDeviceConfig(cfg: LocalDeviceConfig): LocalDeviceConfig {
  const safe: LocalDeviceConfig = {
    deviceId: sanitizeIdSegment(cfg.deviceId, generateDeviceId(), 48),
    deviceName: clampString(cfg.deviceName, isDesktopApp() ? 'ПК Адена' : 'Веб-браузер', 60),
    autoPublish: Boolean(cfg.autoPublish),
  };
  try {
    window.localStorage.setItem(LOCAL_DEVICE_CONFIG_KEY, JSON.stringify(safe));
  } catch {
    // Ignore storage quota errors
  }
  return safe;
}

function timestampToMs(ts: unknown): number {
  if (ts && typeof ts === 'object' && typeof (ts as Timestamp).toMillis === 'function') {
    return (ts as Timestamp).toMillis();
  }
  return Date.now();
}

export function encodeDesktopPairingCode(idToken: string, accessToken: string): string {
  const payload = JSON.stringify({
    v: 1,
    idToken: idToken || '',
    accessToken: accessToken || '',
    ts: Date.now(),
  });
  const bytes = new TextEncoder().encode(payload);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64url = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${PAIRING_CODE_PREFIX}${b64url}`;
}

export function decodeDesktopPairingCode(rawCode: string): {
  idToken: string;
  accessToken: string;
} {
  const cleaned = rawCode.trim().replace(/\s+/g, '');
  if (!cleaned.startsWith(PAIRING_CODE_PREFIX)) {
    throw new Error(
      'Неверный формат кода. Код должен начинаться с ADEN-AUTH-1. (создайте его в веб-версии во вкладке «Облако (ПК)»).',
    );
  }
  const b64 = cleaned
    .slice(PAIRING_CODE_PREFIX.length)
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as {
      idToken?: unknown;
      accessToken?: unknown;
    };
    const idToken = typeof parsed.idToken === 'string' ? parsed.idToken.trim() : '';
    const accessToken = typeof parsed.accessToken === 'string' ? parsed.accessToken.trim() : '';
    if (!idToken && !accessToken) {
      throw new Error('empty');
    }
    return { idToken, accessToken };
  } catch {
    throw new Error('Не удалось прочитать код входа. Скопируйте его заново из веб-версии.');
  }
}

export async function createDesktopPairingCode(): Promise<string> {
  const result = await signInWithPopup(auth, googleProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const idToken = credential?.idToken || '';
  const accessToken = credential?.accessToken || '';
  if (!idToken && !accessToken) {
    throw new Error('Google не вернул токен подключения. Попробуйте ещё раз.');
  }
  return encodeDesktopPairingCode(idToken, accessToken);
}

export async function signInWithDesktopPairingCode(rawCode: string): Promise<User> {
  const { idToken, accessToken } = decodeDesktopPairingCode(rawCode);
  const credential = GoogleAuthProvider.credential(idToken || null, accessToken || null);
  const signed = await signInWithCredential(auth, credential);
  return signed.user;
}

export async function signInWithGoogleSmart(): Promise<User> {
  if (isDesktopApp() && window.adenDesktop?.startDesktopGoogleAuth) {
    const authRes = await window.adenDesktop.startDesktopGoogleAuth({
      apiKey: firebaseConfig.apiKey,
      projectId: firebaseConfig.projectId,
    });
    if (!authRes.ok) {
      throw new Error(authRes.error || 'Не удалось выполнить вход через Google на ПК.');
    }
    const credential = GoogleAuthProvider.credential(
      authRes.idToken || null,
      authRes.accessToken || null,
    );
    const signed = await signInWithCredential(auth, credential);
    return signed.user;
  }

  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutCloud(): Promise<void> {
  await signOut(auth);
}

export async function ensureUserWorkspace(user: User): Promise<void> {
  const uid = user.uid;
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  const displayName = clampString(user.displayName || '', 'Игрок Адена', 80);

  let exists = false;
  try {
    const snap = await getDoc(ref);
    exists = snap.exists();
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  if (!exists) {
    try {
      await setDoc(ref, {
        ownerId: uid,
        displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (createErr) {
      handleFirestoreError(createErr, OperationType.CREATE, path);
    }
    return;
  }

  try {
    await updateDoc(ref, {
      displayName,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function upsertSyncedDevice(
  uid: string,
  config: LocalDeviceConfig,
  opts: {
    appVersion: string;
    characterCount: number;
    status: 'online' | 'idle';
  },
): Promise<void> {
  const deviceId = sanitizeIdSegment(config.deviceId, 'dev_local', 48);
  const path = `users/${uid}/devices/${deviceId}`;
  const ref = doc(db, 'users', uid, 'devices', deviceId);

  const mutableFields = {
    name: clampString(config.deviceName, isDesktopApp() ? 'ПК Адена' : 'Веб-браузер', 60),
    platform: (isDesktopApp() ? 'desktop' : 'web') as 'desktop' | 'web',
    appVersion: clampString(opts.appVersion, APP_CLOUD_VERSION, 32),
    characterCount: clampNumber(opts.characterCount, 0, 100, true),
    autoPublish: Boolean(config.autoPublish),
    status: opts.status,
    lastSeenAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  let exists = false;
  try {
    const snap = await getDoc(ref);
    exists = snap.exists();
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  if (!exists) {
    try {
      await setDoc(ref, {
        ownerId: uid,
        deviceId,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    } catch (createErr) {
      handleFirestoreError(createErr, OperationType.CREATE, path);
    }
    return;
  }

  try {
    await updateDoc(ref, mutableFields);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export interface BuiltReportPayload {
  reportId: string;
  characterId: string;
  hash: string;
  mutableFields: {
    deviceName: string;
    characterName: string;
    serverName: string;
    chronicle: ServerChronicle;
    charClass: string;
    combatType: CharacterCombatType;
    colorHex: string;
    level: number;
    expPercent: number;
    adena: number;
    coins: number;
    soulshotsPresent: boolean;
    spiritshotsPresent: boolean;
    lowStockCount: number;
    consumables: CloudConsumableItem[];
    pollingActive: boolean;
    sourceUpdatedAtMs: number;
  };
}

export function buildTrackerReportPayload(
  deviceConfig: LocalDeviceConfig,
  character: Character,
  servers: ServerProfile[],
  pollingActiveOverride?: boolean,
): BuiltReportPayload {
  const deviceId = sanitizeIdSegment(deviceConfig.deviceId, 'dev_local', 48);
  const characterId = sanitizeIdSegment(character.id, 'char_1', 64);
  const reportId = `${deviceId}__${characterId}`;
  const server = servers.find((s) => s.id === character.serverId);
  const tracker = getOrCreateTracker(character);

  const combatType: CharacterCombatType = getEffectiveCombatType(character);
  const chronicle: ServerChronicle = server?.chronicle === 'essence' ? 'essence' : 'main';

  const consumables: CloudConsumableItem[] = (tracker.consumables ?? [])
    .slice(0, 24)
    .map((entry, idx) => {
      const item: CloudConsumableItem = {
        name: clampString(entry.name, `Предмет #${idx + 1}`, 80),
        count: clampNumber(entry.count, 0, 999999999, true),
        isLow: isShotLow(entry.count, entry.lowThreshold),
      };
      if (typeof entry.lowThreshold === 'number' && Number.isFinite(entry.lowThreshold)) {
        item.lowThreshold = clampNumber(entry.lowThreshold, 0, 999999999, true);
      }
      return item;
    });

  const mutableFields = {
    deviceName: clampString(deviceConfig.deviceName, isDesktopApp() ? 'ПК Адена' : 'Веб-браузер', 60),
    characterName: clampString(character.name, 'Персонаж', 60),
    serverName: clampString(server?.name || character.server || 'Сервер', 'Сервер', 60),
    chronicle,
    charClass: String(character.charClass || '').trim().slice(0, 60),
    combatType,
    colorHex: sanitizeHexColor(character.colorHex),
    level: clampNumber(character.level, 1, 140, true),
    expPercent: clampNumber(tracker.expPercent, 0, 100, false),
    adena: clampNumber(tracker.adena, 0, 999999999999999, true),
    coins: clampNumber(tracker.coins, 0, 999999999999999, true),
    soulshotsPresent: Number(tracker.soulshots || 0) > 0,
    spiritshotsPresent: Number(tracker.spiritshots || 0) > 0,
    lowStockCount: clampNumber(countLowStockItems(character), 0, 100, true),
    consumables,
    pollingActive:
      typeof pollingActiveOverride === 'boolean'
        ? pollingActiveOverride
        : Boolean(tracker.captureConfig?.enabled),
    sourceUpdatedAtMs: clampNumber(tracker.updatedAtMs || Date.now(), 0, 9999999999999, true),
  };

  // Hash excludes volatile sourceUpdatedAtMs so identical scans never burn extra writes
  const hash = JSON.stringify({
    ...mutableFields,
    sourceUpdatedAtMs: 0,
  });

  return { reportId, characterId, hash, mutableFields };
}

export async function upsertTrackerReport(
  uid: string,
  deviceId: string,
  built: BuiltReportPayload,
): Promise<void> {
  const safeDeviceId = sanitizeIdSegment(deviceId, 'dev_local', 48);
  const path = `users/${uid}/trackerReports/${built.reportId}`;
  const ref = doc(db, 'users', uid, 'trackerReports', built.reportId);

  let exists = false;
  try {
    const snap = await getDoc(ref);
    exists = snap.exists();
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  if (!exists) {
    try {
      await setDoc(ref, {
        ownerId: uid,
        deviceId: safeDeviceId,
        characterId: built.characterId,
        ...built.mutableFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (createErr) {
      handleFirestoreError(createErr, OperationType.CREATE, path);
    }
    return;
  }

  try {
    await updateDoc(ref, {
      ...built.mutableFields,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteTrackerReport(uid: string, reportId: string): Promise<void> {
  const path = `users/${uid}/trackerReports/${reportId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'trackerReports', reportId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function deleteSyncedDevice(
  uid: string,
  deviceId: string,
  reportIdsForDevice: string[],
): Promise<void> {
  for (const reportId of reportIdsForDevice) {
    await deleteTrackerReport(uid, reportId);
  }
  const path = `users/${uid}/devices/${deviceId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'devices', deviceId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function subscribeUserDevices(
  uid: string,
  onData: (devices: SyncedDeviceRecord[]) => void,
  onError: (err: unknown) => void,
): () => void {
  const path = `users/${uid}/devices`;
  const q = query(
    collection(db, 'users', uid, 'devices'),
    where('ownerId', '==', uid),
    limit(30),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: SyncedDeviceRecord[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerId: String(data.ownerId || uid),
            deviceId: String(data.deviceId || d.id),
            name: String(data.name || 'Устройство'),
            platform: (data.platform === 'desktop' ? 'desktop' : 'web') as 'desktop' | 'web',
            appVersion: String(data.appVersion || ''),
            characterCount: Number(data.characterCount || 0),
            autoPublish: Boolean(data.autoPublish),
            status: (data.status === 'idle' ? 'idle' : 'online') as 'online' | 'idle',
            lastSeenAtMs: timestampToMs(data.lastSeenAt),
            createdAtMs: timestampToMs(data.createdAt),
            updatedAtMs: timestampToMs(data.updatedAt),
          };
        })
        .sort((a, b) => b.lastSeenAtMs - a.lastSeenAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    },
  );
}

export function subscribeUserTrackerReports(
  uid: string,
  onData: (reports: SyncedTrackerReportRecord[]) => void,
  onError: (err: unknown) => void,
): () => void {
  const path = `users/${uid}/trackerReports`;
  const q = query(
    collection(db, 'users', uid, 'trackerReports'),
    where('ownerId', '==', uid),
    limit(120),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: SyncedTrackerReportRecord[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          const rawConsumables = Array.isArray(data.consumables) ? data.consumables : [];
          const consumables: CloudConsumableItem[] = rawConsumables.map((item) => ({
            name: String(item?.name || 'Расходник'),
            count: Number(item?.count || 0),
            lowThreshold:
              typeof item?.lowThreshold === 'number' ? item.lowThreshold : undefined,
            isLow: Boolean(item?.isLow),
          }));

          return {
            id: d.id,
            ownerId: String(data.ownerId || uid),
            deviceId: String(data.deviceId || ''),
            deviceName: String(data.deviceName || 'Устройство'),
            characterId: String(data.characterId || ''),
            characterName: String(data.characterName || 'Персонаж'),
            serverName: String(data.serverName || 'Сервер'),
            chronicle: (data.chronicle === 'essence' ? 'essence' : 'main') as ServerChronicle,
            charClass: String(data.charClass || ''),
            combatType: (
              data.combatType === 'magic' || data.combatType === 'hybrid'
                ? data.combatType
                : 'physical'
            ) as CharacterCombatType,
            colorHex: sanitizeHexColor(data.colorHex),
            level: Number(data.level || 1),
            expPercent: Number(data.expPercent || 0),
            adena: Number(data.adena || 0),
            coins: Number(data.coins || 0),
            soulshotsPresent: Boolean(data.soulshotsPresent),
            spiritshotsPresent: Boolean(data.spiritshotsPresent),
            lowStockCount: Number(data.lowStockCount || 0),
            consumables,
            pollingActive: Boolean(data.pollingActive),
            sourceUpdatedAtMs: Number(data.sourceUpdatedAtMs || 0),
            updatedAtMs: timestampToMs(data.updatedAt),
          };
        })
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    },
  );
}
