import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { StatusBar, Style } from '@capacitor/status-bar';
import type { Character, TimerItem } from '../types';
import { formatLeadMinutes, getAssignedCharacters } from './format';

export type PushPermissionState = NotificationPermission | 'unsupported';

export interface PushEnvironmentInfo {
  supported: boolean;
  permission: PushPermissionState;
  isIOS: boolean;
  isStandalone: boolean;
  needsIOSInstall: boolean;
  isNativeApp: boolean;
}

const CLOUD_PUSH_PREF_KEY = 'aden_mobile_cloud_push_v1';
const NATIVE_CHANNEL_ID = 'aden_alerts';
const NATIVE_TIMER_ID_BASE = 100_000;
const NATIVE_TIMER_ID_MAX = 199_999;

let cachedNativePermission: PushPermissionState = 'default';
let nativeChannelCreated = false;

export function isNativeMobileApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

async function ensureNativeChannel(): Promise<void> {
  if (!isNativeMobileApp() || nativeChannelCreated) return;
  try {
    await LocalNotifications.createChannel({
      id: NATIVE_CHANNEL_ID,
      name: 'Таймеры и заряды Адена',
      description: 'Уведомления о событиях, таймерах, ПА и зарядах с ПК',
      importance: 5,
      visibility: 1,
      vibration: true,
      lights: true,
      lightColor: '#D4A14A',
    });
    nativeChannelCreated = true;
  } catch {
    // Ignore on platforms where channels are unsupported
  }
}

export async function initNativeAndroidChrome(): Promise<void> {
  if (!isNativeMobileApp()) return;
  try {
    await StatusBar.setStyle({ style: Style.Dark });
    await StatusBar.setBackgroundColor({ color: '#0C0F14' });
  } catch {
    // Ignore status bar errors
  }
  await ensureNativeChannel();
  await refreshPushEnvironmentInfo();
}

export function getPushEnvironmentInfo(): PushEnvironmentInfo {
  const native = isNativeMobileApp();
  if (native) {
    return {
      supported: true,
      permission: cachedNativePermission,
      isIOS: Capacitor.getPlatform() === 'ios',
      isStandalone: true,
      needsIOSInstall: false,
      isNativeApp: true,
    };
  }

  if (typeof window === 'undefined') {
    return {
      supported: false,
      permission: 'unsupported',
      isIOS: false,
      isStandalone: false,
      needsIOSInstall: false,
      isNativeApp: false,
    };
  }

  const ua = (window.navigator.userAgent || '').toLowerCase();
  const isIOS =
    /iphone|ipad|ipod/.test(ua) ||
    (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  const supported = typeof Notification !== 'undefined';
  const permission: PushPermissionState = supported ? Notification.permission : 'unsupported';
  const needsIOSInstall = isIOS && !isStandalone && !supported;

  return {
    supported,
    permission,
    isIOS,
    isStandalone,
    needsIOSInstall,
    isNativeApp: false,
  };
}

export async function refreshPushEnvironmentInfo(): Promise<PushEnvironmentInfo> {
  if (isNativeMobileApp()) {
    try {
      const status = await LocalNotifications.checkPermissions();
      cachedNativePermission =
        status.display === 'granted'
          ? 'granted'
          : status.display === 'denied'
            ? 'denied'
            : 'default';
    } catch {
      cachedNativePermission = 'default';
    }
  }
  return getPushEnvironmentInfo();
}

export async function requestPushPermission(): Promise<PushPermissionState> {
  if (isNativeMobileApp()) {
    try {
      await ensureNativeChannel();
      const status = await LocalNotifications.requestPermissions();
      cachedNativePermission =
        status.display === 'granted'
          ? 'granted'
          : status.display === 'denied'
            ? 'denied'
            : 'default';
      return cachedNativePermission;
    } catch {
      return cachedNativePermission;
    }
  }

  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    const result = await Notification.requestPermission();
    return result;
  } catch {
    return Notification.permission;
  }
}

function stableNumericNotificationId(seed: string, base: number, span: number): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return base + (Math.abs(hash) % span);
}

export interface SendPushOptions {
  title: string;
  body: string;
  tag?: string;
  url?: string;
  urgent?: boolean;
}

/**
 * Dispatches a system notification via:
 * 1) Native Android LocalNotifications when running inside the Capacitor APK
 * 2) ServiceWorkerRegistration.showNotification on Android/iOS PWA & web
 * 3) window.Notification fallback on desktop browsers without SW
 */
export async function sendPushNotification(opts: SendPushOptions): Promise<boolean> {
  const title = opts.title || 'Хронометр Адена';
  const body = opts.body || '';
  const tag = opts.tag || `aden_${Date.now()}`;
  const url = opts.url || '/';

  if (isNativeMobileApp()) {
    try {
      if (cachedNativePermission !== 'granted') {
        const check = await LocalNotifications.checkPermissions();
        cachedNativePermission =
          check.display === 'granted'
            ? 'granted'
            : check.display === 'denied'
              ? 'denied'
              : 'default';
      }
      if (cachedNativePermission !== 'granted') return false;
      await ensureNativeChannel();
      const id = stableNumericNotificationId(tag, 1000, 89_000);
      await LocalNotifications.schedule({
        notifications: [
          {
            id,
            title,
            body,
            channelId: NATIVE_CHANNEL_ID,
            schedule: { at: new Date(Date.now() + 250) },
          },
        ],
      });
      return true;
    } catch {
      return false;
    }
  }

  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
    return false;
  }

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 1500)),
      ]);
      if (reg && typeof reg.showNotification === 'function') {
        const swOpts: NotificationOptions & { vibrate?: number[]; renotify?: boolean } = {
          body,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag,
          renotify: true,
          requireInteraction: Boolean(opts.urgent),
          vibrate: opts.urgent ? [220, 100, 220, 100, 220] : [160, 80, 160],
          data: { url },
        };
        await reg.showNotification(title, swOpts);
        return true;
      }
    } catch {
      // Fall through to window.Notification
    }
  }

  try {
    new Notification(title, {
      body,
      icon: '/pwa-192x192.png',
      tag,
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Schedules upcoming timer lead & expiry notifications in Android's native OS scheduler
 * so notifications fire reliably even while the phone screen is locked or app is backgrounded.
 */
export async function syncNativeTimerNotifications(
  timers: TimerItem[],
  characters: Character[],
  serverName: string,
  enabled: boolean,
): Promise<void> {
  if (!isNativeMobileApp()) return;
  try {
    const pending = await LocalNotifications.getPending();
    const timerNotifIds = pending.notifications
      .filter((n) => n.id >= NATIVE_TIMER_ID_BASE && n.id <= NATIVE_TIMER_ID_MAX)
      .map((n) => ({ id: n.id }));

    if (timerNotifIds.length > 0) {
      await LocalNotifications.cancel({ notifications: timerNotifIds });
    }

    if (!enabled) return;
    const perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') return;
    await ensureNativeChannel();

    const now = Date.now();
    const horizonMs = now + 7 * 24 * 3600 * 1000;

    const candidates: {
      atMs: number;
      id: number;
      title: string;
      body: string;
    }[] = [];

    for (const timer of timers) {
      if (timer.status !== 'active' || !timer.alertEnabled) continue;
      const assigned = getAssignedCharacters(timer, characters);
      const who =
        timer.scope === 'global'
          ? serverName
          : assigned.length > 0
            ? assigned.map((c) => c.name).join(', ')
            : serverName;

      // Schedule expiration notification
      if (timer.targetTimeMs > now + 5000 && timer.targetTimeMs <= horizonMs) {
        candidates.push({
          atMs: timer.targetTimeMs,
          id: stableNumericNotificationId(
            `exp:${timer.id}:${timer.targetTimeMs}`,
            NATIVE_TIMER_ID_BASE,
            90_000,
          ),
          title: timer.title,
          body: `Событие началось / срок истёк · ${who}`,
        });
      }

      // Schedule lead notifications
      for (const leadMin of timer.leadAlertMinutes || []) {
        const leadAt = timer.targetTimeMs - leadMin * 60 * 1000;
        if (leadAt > now + 5000 && leadAt <= horizonMs) {
          candidates.push({
            atMs: leadAt,
            id: stableNumericNotificationId(
              `lead:${timer.id}:${timer.targetTimeMs}:${leadMin}`,
              NATIVE_TIMER_ID_BASE,
              90_000,
            ),
            title: timer.title,
            body: `Через ${formatLeadMinutes(leadMin)} · ${who}`,
          });
        }
      }
    }

    candidates.sort((a, b) => a.atMs - b.atMs);
    const batch = candidates.slice(0, 28);
    if (batch.length === 0) return;

    await LocalNotifications.schedule({
      notifications: batch.map((item) => ({
        id: item.id,
        title: item.title,
        body: item.body,
        channelId: NATIVE_CHANNEL_ID,
        schedule: { at: new Date(item.atMs), allowWhileIdle: true },
      })),
    });
  } catch {
    // Ignore native scheduling errors
  }
}

export function loadCloudPushAlertsEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(CLOUD_PUSH_PREF_KEY);
    if (raw === '0' || raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function saveCloudPushAlertsEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(CLOUD_PUSH_PREF_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}
