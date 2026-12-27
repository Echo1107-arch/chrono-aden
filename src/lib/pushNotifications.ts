export type PushPermissionState = NotificationPermission | 'unsupported';

export interface PushEnvironmentInfo {
  supported: boolean;
  permission: PushPermissionState;
  isIOS: boolean;
  isStandalone: boolean;
  needsIOSInstall: boolean;
}

const CLOUD_PUSH_PREF_KEY = 'aden_mobile_cloud_push_v1';

export function getPushEnvironmentInfo(): PushEnvironmentInfo {
  if (typeof window === 'undefined') {
    return {
      supported: false,
      permission: 'unsupported',
      isIOS: false,
      isStandalone: false,
      needsIOSInstall: false,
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
  };
}

export async function requestPushPermission(): Promise<PushPermissionState> {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    const result = await Notification.requestPermission();
    return result;
  } catch {
    return Notification.permission;
  }
}

export interface SendPushOptions {
  title: string;
  body: string;
  tag?: string;
  url?: string;
  urgent?: boolean;
}

/**
 * Dispatches a system/push notification via active ServiceWorkerRegistration
 * (required on Android Chrome & iOS Safari PWA) with fallback to window.Notification.
 */
export async function sendPushNotification(opts: SendPushOptions): Promise<boolean> {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
    return false;
  }

  const title = opts.title || 'Хронометр Адена';
  const body = opts.body || '';
  const tag = opts.tag || `aden_${Date.now()}`;
  const url = opts.url || '/';

  // Prefer ServiceWorkerRegistration.showNotification (works on mobile Android/iOS PWA & desktop)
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
