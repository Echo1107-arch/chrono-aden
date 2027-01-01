import { App as CapApp } from '@capacitor/app';
import { APP_CLOUD_VERSION } from './cloudSync';
import { isNativeMobileApp } from './pushNotifications';

export type MobileUpdateChannel = 'stable' | 'beta';

export type MobileUpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'up-to-date'
  | 'updating'
  | 'error';

export interface MobileUpdateState {
  status: MobileUpdateStatus;
  channel: MobileUpdateChannel;
  currentVersion: string;
  latestVersion: string | null;
  isPrerelease: boolean;
  isDowngrade: boolean;
  releaseNotes: string | null;
  releaseUrl: string;
  apkUrl: string | null;
  apkFileName: string | null;
  apkSizeBytes: number | null;
  pwaUpdateReady: boolean;
  repoSlug: string;
  isNativeApp: boolean;
  error: string | null;
  checkedAtMs: number | null;
}

const UPDATE_REPO_SLUG = 'Echo1107-arch/chrono-aden';
const RELEASES_PAGE_URL = `https://github.com/${UPDATE_REPO_SLUG}/releases/latest`;
const RELEASES_API_URL = `https://api.github.com/repos/${UPDATE_REPO_SLUG}/releases/latest`;
const RELEASES_LIST_API_URL = `https://api.github.com/repos/${UPDATE_REPO_SLUG}/releases?per_page=15`;
const CHANNEL_STORAGE_KEY = 'aden_mobile_update_channel_v1';

interface GitHubAsset {
  name?: unknown;
  browser_download_url?: unknown;
  size?: unknown;
}

interface GitHubRelease {
  tag_name?: unknown;
  html_url?: unknown;
  body?: unknown;
  draft?: unknown;
  prerelease?: unknown;
  assets?: unknown;
}

export function normalizeVersion(raw: unknown): string {
  return String(raw ?? '').trim().replace(/^v/i, '');
}

export function isPrereleaseVersion(raw: unknown): boolean {
  return normalizeVersion(raw).includes('-');
}

export function compareVersions(a: unknown, b: unknown): number {
  const cleanA = normalizeVersion(a);
  const cleanB = normalizeVersion(b);
  if (!cleanA && !cleanB) return 0;
  if (!cleanA) return -1;
  if (!cleanB) return 1;

  const [coreA, preA = ''] = cleanA.split('-', 2);
  const [coreB, preB = ''] = cleanB.split('-', 2);
  const partsA = coreA.split('.').map((n) => parseInt(n, 10) || 0);
  const partsB = coreB.split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(partsA.length, partsB.length, 3);
  for (let i = 0; i < len; i += 1) {
    const va = partsA[i] || 0;
    const vb = partsB[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  if (preA && !preB) return -1;
  if (!preA && preB) return 1;
  if (preA && preB && preA !== preB) {
    return preA.localeCompare(preB, undefined, { numeric: true });
  }
  return 0;
}

function sanitizeGitHubUrl(rawUrl: unknown, fallback: string): string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return fallback;
  try {
    const parsed = new URL(rawUrl.trim());
    const repoPrefix = `/${UPDATE_REPO_SLUG.toLowerCase()}`;
    if (
      parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === 'github.com' &&
      (parsed.pathname.toLowerCase() === repoPrefix ||
        parsed.pathname.toLowerCase().startsWith(`${repoPrefix}/`))
    ) {
      return parsed.toString();
    }
  } catch {
    // Fallback below
  }
  return fallback;
}

function stripReleaseNotes(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const cleaned = raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!cleaned) return null;
  return cleaned.length > 520 ? `${cleaned.slice(0, 517).trimEnd()}...` : cleaned;
}

export function loadMobileUpdateChannel(): MobileUpdateChannel {
  try {
    const saved = window.localStorage.getItem(CHANNEL_STORAGE_KEY);
    if (saved === 'beta' || saved === 'stable') return saved;
  } catch {
    // Ignore storage errors
  }
  return isPrereleaseVersion(APP_CLOUD_VERSION) ? 'beta' : 'stable';
}

export function saveMobileUpdateChannel(channel: MobileUpdateChannel): void {
  try {
    window.localStorage.setItem(CHANNEL_STORAGE_KEY, channel);
  } catch {
    // Ignore storage errors
  }
}

export async function getInstalledMobileVersion(): Promise<string> {
  if (isNativeMobileApp()) {
    try {
      const info = await CapApp.getInfo();
      const ver = normalizeVersion(info?.version);
      if (ver) return ver;
    } catch {
      // Fall back to build-injected version
    }
  }
  return normalizeVersion(APP_CLOUD_VERSION) || '1.6.3';
}

export function createInitialMobileUpdateState(): MobileUpdateState {
  return {
    status: 'idle',
    channel: loadMobileUpdateChannel(),
    currentVersion: normalizeVersion(APP_CLOUD_VERSION) || '1.6.3',
    latestVersion: null,
    isPrerelease: false,
    isDowngrade: false,
    releaseNotes: null,
    releaseUrl: RELEASES_PAGE_URL,
    apkUrl: null,
    apkFileName: null,
    apkSizeBytes: null,
    pwaUpdateReady: false,
    repoSlug: UPDATE_REPO_SLUG,
    isNativeApp: isNativeMobileApp(),
    error: null,
    checkedAtMs: null,
  };
}

async function probeServiceWorkerUpdate(): Promise<boolean> {
  if (isNativeMobileApp()) return false;
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return false;
    await reg.update().catch(() => undefined);
    if (reg.waiting) return true;
    const installing = reg.installing;
    if (installing) {
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 2500);
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' || installing.state === 'redundant') {
            window.clearTimeout(timer);
            resolve();
          }
        });
      });
      return Boolean(reg.waiting);
    }
    return false;
  } catch {
    return false;
  }
}

export async function checkMobileUpdate(
  channel: MobileUpdateChannel,
  options?: { silent?: boolean },
): Promise<MobileUpdateState> {
  const silent = Boolean(options?.silent);
  const native = isNativeMobileApp();
  const currentVersion = await getInstalledMobileVersion();
  const baseState: MobileUpdateState = {
    status: 'checking',
    channel,
    currentVersion,
    latestVersion: null,
    isPrerelease: false,
    isDowngrade: false,
    releaseNotes: null,
    releaseUrl: RELEASES_PAGE_URL,
    apkUrl: null,
    apkFileName: null,
    apkSizeBytes: null,
    pwaUpdateReady: false,
    repoSlug: UPDATE_REPO_SLUG,
    isNativeApp: native,
    error: null,
    checkedAtMs: Date.now(),
  };

  const pwaUpdateReadyPromise = probeServiceWorkerUpdate();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 9000);

  try {
    const apiUrl = channel === 'beta' ? RELEASES_LIST_API_URL : RELEASES_API_URL;
    const res = await fetch(apiUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
      },
      cache: 'no-store',
      signal: controller.signal,
    });
    const pwaUpdateReady = await pwaUpdateReadyPromise;

    if (res.status === 404) {
      if (pwaUpdateReady) {
        return {
          ...baseState,
          status: 'available',
          pwaUpdateReady: true,
          checkedAtMs: Date.now(),
        };
      }
      return {
        ...baseState,
        status: silent ? 'idle' : 'error',
        error: silent ? null : 'Релизы на GitHub ещё не опубликованы.',
        checkedAtMs: Date.now(),
      };
    }

    if (!res.ok) {
      if (pwaUpdateReady) {
        return {
          ...baseState,
          status: 'available',
          pwaUpdateReady: true,
          checkedAtMs: Date.now(),
        };
      }
      return {
        ...baseState,
        status: silent ? 'idle' : 'error',
        error: silent ? null : `GitHub вернул ошибку (HTTP ${res.status}). Попробуйте позже.`,
        checkedAtMs: Date.now(),
      };
    }

    let payload = (await res.json()) as GitHubRelease | GitHubRelease[];
    if (channel === 'beta') {
      const list = Array.isArray(payload)
        ? payload.filter((item) => item && !item.draft)
        : [];
      if (list.length === 0) {
        return {
          ...baseState,
          status: silent ? 'idle' : 'error',
          error: silent ? null : 'Релизы на GitHub ещё не опубликованы.',
          checkedAtMs: Date.now(),
        };
      }
      payload = list.reduce((best, item) =>
        compareVersions(item.tag_name, best.tag_name) > 0 ? item : best,
      );
    }

    const release = payload as GitHubRelease;
    const latest = normalizeVersion(release?.tag_name);
    const releaseUrl = sanitizeGitHubUrl(release?.html_url, RELEASES_PAGE_URL);
    const isPre = Boolean(release?.prerelease) || isPrereleaseVersion(latest);
    const assets = Array.isArray(release?.assets) ? (release.assets as GitHubAsset[]) : [];
    const apkAsset = assets.find(
      (a) => typeof a?.name === 'string' && a.name.toLowerCase().endsWith('.apk'),
    );
    const apkUrl = apkAsset
      ? sanitizeGitHubUrl(apkAsset.browser_download_url, releaseUrl)
      : null;
    const apkFileName = typeof apkAsset?.name === 'string' ? apkAsset.name : null;
    const apkSizeBytes =
      typeof apkAsset?.size === 'number' && Number.isFinite(apkAsset.size) && apkAsset.size > 0
        ? apkAsset.size
        : null;

    const cmp = latest ? compareVersions(latest, currentVersion) : 0;
    const isBetaToStableSwitch =
      channel === 'stable' &&
      isPrereleaseVersion(currentVersion) &&
      Boolean(latest) &&
      !isPre &&
      latest !== currentVersion;

    const hasNewRelease = Boolean(latest && (cmp > 0 || isBetaToStableSwitch));

    if (hasNewRelease || pwaUpdateReady) {
      return {
        ...baseState,
        status: 'available',
        latestVersion: latest || currentVersion,
        isPrerelease: isPre,
        isDowngrade: cmp < 0,
        releaseNotes: stripReleaseNotes(release?.body),
        releaseUrl,
        apkUrl,
        apkFileName,
        apkSizeBytes,
        pwaUpdateReady,
        error: null,
        checkedAtMs: Date.now(),
      };
    }

    return {
      ...baseState,
      status: 'up-to-date',
      latestVersion: latest || currentVersion,
      isPrerelease: isPre,
      isDowngrade: false,
      releaseNotes: null,
      releaseUrl,
      apkUrl,
      apkFileName,
      apkSizeBytes,
      pwaUpdateReady: false,
      error: null,
      checkedAtMs: Date.now(),
    };
  } catch {
    const pwaUpdateReady = await pwaUpdateReadyPromise;
    if (pwaUpdateReady) {
      return {
        ...baseState,
        status: 'available',
        pwaUpdateReady: true,
        checkedAtMs: Date.now(),
      };
    }
    return {
      ...baseState,
      status: silent ? 'idle' : 'error',
      error: silent ? null : 'Не удалось проверить обновления. Проверьте интернет.',
      checkedAtMs: Date.now(),
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function applyPwaUpdateNow(): Promise<void> {
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.update().catch(() => undefined);
        if (reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          await new Promise<void>((resolve) => {
            const timer = window.setTimeout(resolve, 1200);
            navigator.serviceWorker.addEventListener(
              'controllerchange',
              () => {
                window.clearTimeout(timer);
                resolve();
              },
              { once: true },
            );
          });
        }
      }
    } catch {
      // Proceed to cache clear + reload fallback
    }
  }
  if (typeof caches !== 'undefined') {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    } catch {
      // Ignore cache clear failures
    }
  }
  window.location.reload();
}

export function openMobileApkDownload(url: string | null | undefined): void {
  const safeUrl = sanitizeGitHubUrl(url, RELEASES_PAGE_URL);
  const opened = window.open(safeUrl, '_blank', 'noopener,noreferrer');
  if (!opened) {
    const link = document.createElement('a');
    link.href = safeUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }
}

export function formatApkSizeMb(bytes: number | null): string {
  if (!bytes || bytes <= 0) return '';
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}
