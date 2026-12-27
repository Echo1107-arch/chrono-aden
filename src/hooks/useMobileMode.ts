import { useCallback, useEffect, useState } from 'react';
import { isNativeMobileApp } from '../lib/pushNotifications';
import { isDesktopApp } from '../lib/storage';

const VIEW_MODE_PREF_KEY = 'aden_view_mode_pref_v1';

export type AppViewModePref = 'auto' | 'mobile' | 'desktop';

function detectSmallViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerWidth < 768;
}

function readInitialModePref(): AppViewModePref {
  if (typeof window === 'undefined') return 'auto';
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('mobile') === '1') return 'mobile';
    if (params.get('desktop') === '1') return 'desktop';
    const saved = window.localStorage.getItem(VIEW_MODE_PREF_KEY);
    if (saved === 'mobile' || saved === 'desktop' || saved === 'auto') {
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return 'auto';
}

export function useMobileMode() {
  const desktopElectron = isDesktopApp();
  const nativeMobile = isNativeMobileApp();
  const [isSmallViewport, setIsSmallViewport] = useState<boolean>(() => detectSmallViewport());
  const [modePref, setModePref] = useState<AppViewModePref>(() =>
    nativeMobile ? 'mobile' : desktopElectron ? 'desktop' : readInitialModePref(),
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResize = () => {
      setIsSmallViewport(detectSmallViewport());
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const setViewMode = useCallback(
    (next: AppViewModePref) => {
      if (desktopElectron || nativeMobile) return;
      setModePref(next);
      try {
        window.localStorage.setItem(VIEW_MODE_PREF_KEY, next);
      } catch {
        // Ignore storage errors
      }
    },
    [desktopElectron, nativeMobile],
  );

  const isMobileMode =
    nativeMobile ||
    (!desktopElectron &&
      (modePref === 'mobile' || (modePref === 'auto' && isSmallViewport)));

  return {
    isMobileMode,
    isNativeMobile: nativeMobile,
    isSmallViewport,
    modePref,
    setViewMode,
  };
}
