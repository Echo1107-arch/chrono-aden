import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DesktopCaptureWindow } from '../desktop';
import { terminateFarmOcrWorker } from '../lib/farmOcr';
import { isDesktopApp } from '../lib/storage';
import {
  getEffectiveCombatType,
  getOrCreateTracker,
  showsSoulshots,
  showsSpiritshots,
} from '../lib/tracker';
import { autoDetectTrackerZones } from '../lib/trackerAutoDetect';
import {
  captureFrameDataUrlFromVideo,
  scanTrackerZonesFromSource,
  terminateTrackerOcrWorker,
} from '../lib/trackerOcr';
import type {
  Character,
  CharacterTrackerState,
  FarmItemEntry,
  NormalizedRect,
  TrackerCaptureConfig,
  TrackerCaptureZones,
} from '../types';

export interface SlotRuntimeInfo {
  cooldownState: 'ready' | 'cooldown' | 'unknown';
  cooldownSeconds: number | null;
  capped99Plus: boolean;
  updatedAtMs: number;
}

export interface CharacterTrackerRuntime {
  windowId: string;
  browserStreamActive: boolean;
  browserSourceName: string;
  liveActive: boolean;
  scanningNow: boolean;
  pollCount: number;
  lastScanAtMs: number | null;
  lastReadFields: number;
  captureError: string;
  unmatchedInvItems: FarmItemEntry[];
  lastInventorySummary: string;
  slotRuntimeStatus: Record<string, SlotRuntimeInfo>;
}

export const EMPTY_CHAR_RUNTIME: CharacterTrackerRuntime = {
  windowId: '',
  browserStreamActive: false,
  browserSourceName: '',
  liveActive: false,
  scanningNow: false,
  pollCount: 0,
  lastScanAtMs: null,
  lastReadFields: 0,
  captureError: '',
  unmatchedInvItems: [],
  lastInventorySummary: '',
  slotRuntimeStatus: {},
};

interface StreamEntry {
  sourceId: string;
  stream: MediaStream;
  video: HTMLVideoElement;
  label: string;
}

export interface AutoDetectAllProgress {
  current: number;
  total: number;
  currentCharName: string;
}

export interface AutoDetectAllSummary {
  total: number;
  succeeded: number;
  failed: number;
  totalZonesFound: number;
}

export interface MultiWindowTrackerApi {
  desktopAvailable: boolean;
  desktopWindows: DesktopCaptureWindow[];
  loadingWindows: boolean;
  runtimes: Record<string, CharacterTrackerRuntime>;
  activeCharIds: Set<string>;
  activeCount: number;
  autoDetectAllProgress: AutoDetectAllProgress | null;
  refreshDesktopWindows: () => Promise<DesktopCaptureWindow[]>;
  getCharRuntime: (charId: string) => CharacterTrackerRuntime;
  hasConfiguredZones: (character: Character) => boolean;
  isCharSourceReady: (charId: string) => boolean;
  setCharWindowId: (charId: string, windowId: string) => void;
  connectBrowserScreen: (charId: string) => Promise<void>;
  disconnectBrowserScreen: (charId: string) => void;
  grabSnapshotDataUrl: (charId: string) => Promise<string | null>;
  autoDetectZonesForChars: (charIds: string[]) => Promise<AutoDetectAllSummary>;
  scanCharNow: (charId: string) => Promise<void>;
  startCharLive: (charId: string) => boolean;
  stopCharLive: (charId: string) => void;
  toggleCharLive: (charId: string) => boolean;
  startAllReady: (charIds: string[]) => { started: number; skipped: number };
  stopAllLive: () => void;
  clearCharShotStreak: (charId: string, kind: 'soulshots' | 'spiritshots') => void;
  setCharCaptureError: (charId: string, message: string) => void;
  setCharInventoryFeedback: (
    charId: string,
    unmatched: FarmItemEntry[],
    summary: string,
  ) => void;
}

export function characterHasConfiguredZones(character: Character): boolean {
  const cfg = character.tracker?.captureConfig;
  if (!cfg) return false;
  return Object.values(cfg.zones ?? {}).some(Boolean);
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, errorMessage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(errorMessage));
    }, timeoutMs);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export function useMultiWindowTracker(
  characters: Character[],
  onUpdateTracker: (
    charId: string,
    tracker: CharacterTrackerState,
    level?: number,
  ) => void,
): MultiWindowTrackerApi {
  const desktopAvailable = isDesktopApp() && Boolean(window.adenDesktop?.listCaptureWindows);

  const [desktopWindows, setDesktopWindows] = useState<DesktopCaptureWindow[]>([]);
  const [loadingWindows, setLoadingWindows] = useState(false);
  const [runtimes, setRuntimes] = useState<Record<string, CharacterTrackerRuntime>>({});
  const [autoDetectAllProgress, setAutoDetectAllProgress] =
    useState<AutoDetectAllProgress | null>(null);
  const autoDetectAllInFlightRef = useRef(false);

  const charactersRef = useRef(characters);
  charactersRef.current = characters;
  const onUpdateTrackerRef = useRef(onUpdateTracker);
  onUpdateTrackerRef.current = onUpdateTracker;
  const runtimesRef = useRef<Record<string, CharacterTrackerRuntime>>({});
  const liveActiveIdsRef = useRef<Set<string>>(new Set());
  const desktopWindowsRef = useRef(desktopWindows);
  desktopWindowsRef.current = desktopWindows;

  const streamsMapRef = useRef<Map<string, StreamEntry>>(new Map());
  const streamCooldownUntilRef = useRef<Map<string, number>>(new Map());
  const inFlightMapRef = useRef<Map<string, boolean>>(new Map());
  const intervalsMapRef = useRef<Map<string, { timerId: number; intervalSec: number }>>(
    new Map(),
  );
  const startTimeoutsMapRef = useRef<Map<string, number>>(new Map());
  const shotStreakMapRef = useRef<
    Map<
      string,
      Record<'soulshots' | 'spiritshots', { target: boolean; count: number } | null>
    >
  >(new Map());
  const numericStreakMapRef = useRef<
    Map<
      string,
      Partial<Record<'level' | 'expPercent' | 'adena' | 'coins', { value: number; count: number }>>
    >
  >(new Map());

  const patchRuntime = useCallback(
    (charId: string, patch: Partial<CharacterTrackerRuntime>) => {
      const curRef = runtimesRef.current[charId] ?? EMPTY_CHAR_RUNTIME;
      runtimesRef.current = {
        ...runtimesRef.current,
        [charId]: { ...curRef, ...patch },
      };
      if (typeof patch.liveActive === 'boolean') {
        if (patch.liveActive) liveActiveIdsRef.current.add(charId);
        else liveActiveIdsRef.current.delete(charId);
      }
      setRuntimes((prev) => {
        const cur = prev[charId] ?? EMPTY_CHAR_RUNTIME;
        return {
          ...prev,
          [charId]: { ...cur, ...patch },
        };
      });
    },
    [],
  );

  const stopCharStream = useCallback(
    (charId: string) => {
      const entry = streamsMapRef.current.get(charId);
      if (entry) {
        for (const track of entry.stream.getTracks()) {
          track.stop();
        }
        entry.video.pause();
        entry.video.srcObject = null;
        streamsMapRef.current.delete(charId);
      }
      patchRuntime(charId, {
        browserStreamActive: false,
        browserSourceName: '',
      });
    },
    [patchRuntime],
  );

  const clearCharTimers = useCallback((charId: string) => {
    const startTimeout = startTimeoutsMapRef.current.get(charId);
    if (typeof startTimeout === 'number') {
      window.clearTimeout(startTimeout);
      startTimeoutsMapRef.current.delete(charId);
    }
    const existing = intervalsMapRef.current.get(charId);
    if (existing) {
      window.clearInterval(existing.timerId);
      intervalsMapRef.current.delete(charId);
    }
  }, []);

  // Cleanup everything on app unmount
  useEffect(() => {
    return () => {
      liveActiveIdsRef.current.clear();
      for (const timeoutId of startTimeoutsMapRef.current.values()) {
        window.clearTimeout(timeoutId);
      }
      startTimeoutsMapRef.current.clear();
      for (const item of intervalsMapRef.current.values()) {
        window.clearInterval(item.timerId);
      }
      intervalsMapRef.current.clear();
      for (const entry of streamsMapRef.current.values()) {
        for (const track of entry.stream.getTracks()) track.stop();
        entry.video.pause();
        entry.video.srcObject = null;
      }
      streamsMapRef.current.clear();
      void terminateTrackerOcrWorker();
      void terminateFarmOcrWorker();
    };
  }, []);

  // Auto-bind available desktop windows to characters based on saved sourceName (avoiding duplicate assignments)
  const reconcileDesktopWindows = useCallback(
    (list: DesktopCaptureWindow[]) => {
      const applyReconcile = (
        prev: Record<string, CharacterTrackerRuntime>,
      ): Record<string, CharacterTrackerRuntime> => {
        const next: Record<string, CharacterTrackerRuntime> = { ...prev };
        const usedIds = new Set<string>();

        // 1. Keep valid already-selected window IDs (including windows with an active live stream)
        const hasLiveStreamFor = (charId: string, winId: string): boolean => {
          const entry = streamsMapRef.current.get(charId);
          return Boolean(
            entry &&
              entry.sourceId === winId &&
              entry.stream.getVideoTracks().some((t) => t.readyState === 'live'),
          );
        };

        for (const ch of charactersRef.current) {
          const curId = next[ch.id]?.windowId || '';
          if (curId && (list.some((w) => w.id === curId) || hasLiveStreamFor(ch.id, curId))) {
            usedIds.add(curId);
          }
        }

        // 2. Match saved sourceName (exact match first, then substring by character name)
        for (const ch of charactersRef.current) {
          const cur = next[ch.id] ?? EMPTY_CHAR_RUNTIME;
          if (
            cur.windowId &&
            (list.some((w) => w.id === cur.windowId) || hasLiveStreamFor(ch.id, cur.windowId))
          ) {
            continue;
          }

          const savedName = ch.tracker?.captureConfig?.sourceName?.trim().toLowerCase() || '';
          const charNameLower = ch.name.trim().toLowerCase();

          let matched: DesktopCaptureWindow | undefined;
          if (savedName) {
            matched =
              list.find((w) => !usedIds.has(w.id) && w.name.toLowerCase() === savedName) ??
              list.find((w) => w.name.toLowerCase() === savedName);
          }
          if (!matched && charNameLower.length >= 2) {
            matched = list.find(
              (w) =>
                !usedIds.has(w.id) &&
                w.kind !== 'screen' &&
                w.name.toLowerCase().includes(charNameLower),
            );
          }
          if (!matched && charactersRef.current.length === 1) {
            matched = list.find((w) => w.kind !== 'screen' && !w.id.startsWith('screen:'));
          }

          if (matched) {
            usedIds.add(matched.id);
            next[ch.id] = { ...cur, windowId: matched.id };
          } else if (cur.windowId) {
            next[ch.id] = { ...cur, windowId: '' };
          }
        }

        return next;
      };

      runtimesRef.current = applyReconcile(runtimesRef.current);
      setRuntimes((prev) => applyReconcile(prev));
    },
    [],
  );

  const refreshDesktopWindows = useCallback(async (): Promise<DesktopCaptureWindow[]> => {
    const bridge = window.adenDesktop;
    if (!bridge?.listCaptureWindows) return [];
    setLoadingWindows(true);
    try {
      const list = await bridge.listCaptureWindows();
      desktopWindowsRef.current = list;
      setDesktopWindows(list);
      reconcileDesktopWindows(list);
      return list;
    } catch {
      return [];
    } finally {
      setLoadingWindows(false);
    }
  }, [reconcileDesktopWindows]);

  useEffect(() => {
    if (desktopAvailable) {
      void refreshDesktopWindows();
    }
  }, [desktopAvailable, refreshDesktopWindows]);

  // Reconcile when new characters are added or deleted
  useEffect(() => {
    const validIds = new Set(characters.map((c) => c.id));
    for (const charId of Array.from(intervalsMapRef.current.keys())) {
      if (!validIds.has(charId)) {
        liveActiveIdsRef.current.delete(charId);
        clearCharTimers(charId);
        stopCharStream(charId);
      }
    }
    if (desktopAvailable && desktopWindowsRef.current.length > 0) {
      reconcileDesktopWindows(desktopWindowsRef.current);
    }
  }, [characters, desktopAvailable, reconcileDesktopWindows, clearCharTimers, stopCharStream]);

  const ensureDesktopVideoStream = useCallback(
    async (
      charId: string,
      sourceId: string,
      options?: { bypassCooldown?: boolean },
    ): Promise<HTMLVideoElement | null> => {
      if (!sourceId.startsWith('window:')) return null;
      if (!navigator.mediaDevices?.getUserMedia) return null;

      if (!options?.bypassCooldown) {
        const cooldownUntil = streamCooldownUntilRef.current.get(sourceId) ?? 0;
        if (cooldownUntil > Date.now()) {
          return null;
        }
      }

      const existing = streamsMapRef.current.get(charId);
      if (
        existing &&
        existing.sourceId === sourceId &&
        existing.stream.getVideoTracks().some((t) => t.readyState === 'live')
      ) {
        if (existing.video.videoWidth >= 20 && existing.video.readyState >= 2) {
          return existing.video;
        }
        // Keep the live WGC stream attached without tearing down & re-hooking DX9
        const waitDeadline = Date.now() + 1200;
        while (
          (existing.video.videoWidth < 20 || existing.video.readyState < 2) &&
          existing.stream.getVideoTracks().some((t) => t.readyState === 'live') &&
          Date.now() < waitDeadline
        ) {
          await new Promise((resolve) => window.setTimeout(resolve, 150));
        }
        if (existing.video.videoWidth >= 20 && existing.video.readyState >= 2) {
          return existing.video;
        }
        return null;
      }

      if (existing) {
        for (const track of existing.stream.getTracks()) track.stop();
        existing.video.pause();
        existing.video.srcObject = null;
        streamsMapRef.current.delete(charId);
      }

      let acquiredStream: MediaStream | null = null;
      let timedOut = false;

      try {
        const gumPromise = navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            mandatory: {
              chromeMediaSource: 'desktop',
              chromeMediaSourceId: sourceId,
              maxWidth: 1920,
              maxHeight: 1080,
              maxFrameRate: 1,
            },
          } as unknown as MediaTrackConstraints,
        });

        // Clean up stream if getUserMedia resolves after timeout
        gumPromise
          .then((lateStream) => {
            if (timedOut) {
              for (const t of lateStream.getTracks()) t.stop();
            }
          })
          .catch(() => undefined);

        const stream = await withTimeout(gumPromise, 5000, 'getUserMedia timeout');
        acquiredStream = stream;

        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.srcObject = stream;

        const label =
          desktopWindowsRef.current.find((w) => w.id === sourceId)?.name || sourceId;
        // Keep the WGC stream attached immediately so background-throttled DX9 windows
        // are never repeatedly hooked/unhooked
        streamsMapRef.current.set(charId, { sourceId, stream, video, label });
        streamCooldownUntilRef.current.delete(sourceId);

        await Promise.race([
          new Promise<void>((resolve, reject) => {
            video.onloadedmetadata = () => resolve();
            video.onerror = () => reject(new Error('video error'));
          }),
          new Promise<void>((resolve) => window.setTimeout(resolve, 4000)),
        ]);

        void video.play().catch(() => undefined);

        // Background-throttled game windows (e.g. L2 "Lower System Load") may take a moment for the first frame
        const frameDeadline = Date.now() + 2500;
        while (
          (video.videoWidth < 20 || video.videoHeight < 20 || video.readyState < 2) &&
          stream.getVideoTracks().some((t) => t.readyState === 'live') &&
          Date.now() < frameDeadline
        ) {
          await new Promise((resolve) => window.setTimeout(resolve, 150));
        }

        if (video.videoWidth < 20 || video.videoHeight < 20 || video.readyState < 2) {
          // If stream died, clean it up; if still live, keep it attached for the next tick
          if (!stream.getVideoTracks().some((t) => t.readyState === 'live')) {
            for (const t of stream.getTracks()) t.stop();
            streamsMapRef.current.delete(charId);
            streamCooldownUntilRef.current.set(sourceId, Date.now() + 45_000);
          }
          return null;
        }

        return video;
      } catch {
        timedOut = true;
        if (acquiredStream) {
          for (const t of acquiredStream.getTracks()) t.stop();
        }
        streamsMapRef.current.delete(charId);
        // Conservative cooldown so we never repeatedly re-hook a DX9 game window
        streamCooldownUntilRef.current.set(sourceId, Date.now() + 45_000);
        return null;
      }
    },
    [],
  );

  const setCharWindowId = useCallback(
    (charId: string, windowId: string) => {
      const prevStream = streamsMapRef.current.get(charId);
      if (prevStream && prevStream.sourceId !== windowId) {
        for (const track of prevStream.stream.getTracks()) track.stop();
        prevStream.video.pause();
        prevStream.video.srcObject = null;
        streamsMapRef.current.delete(charId);
      }
      if (windowId) {
        streamCooldownUntilRef.current.delete(windowId);
      }

      patchRuntime(charId, { windowId, captureError: '' });

      const ch = charactersRef.current.find((c) => c.id === charId);
      const win = desktopWindowsRef.current.find((w) => w.id === windowId);
      if (ch && win) {
        const curTracker = getOrCreateTracker(ch);
        const curCfg: TrackerCaptureConfig = curTracker.captureConfig ?? {
          intervalSec: 5,
          zones: {},
          consumableZones: {},
        };
        onUpdateTrackerRef.current(charId, {
          ...curTracker,
          captureConfig: { ...curCfg, sourceName: win.name },
          updatedAtMs: Date.now(),
        });
      }
    },
    [patchRuntime],
  );

  const connectBrowserScreen = useCallback(
    async (charId: string) => {
      patchRuntime(charId, { captureError: '' });
      if (!navigator.mediaDevices?.getDisplayMedia) {
        patchRuntime(charId, {
          captureError: 'Браузер не поддерживает захват экрана (getDisplayMedia).',
        });
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({
          audio: false,
          video: { cursor: 'never' } as MediaTrackConstraints,
        });

        stopCharStream(charId);

        const track = stream.getVideoTracks()[0];
        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.srcObject = stream;

        await new Promise<void>((resolve, reject) => {
          const timeoutId = window.setTimeout(() => reject(new Error('timeout')), 4000);
          video.onloadedmetadata = () => {
            window.clearTimeout(timeoutId);
            resolve();
          };
          video.onerror = () => {
            window.clearTimeout(timeoutId);
            reject(new Error('video error'));
          };
        });
        await video.play();

        const label = track?.label || 'Экран / окно браузера';
        if (track) {
          track.addEventListener('ended', () => {
            clearCharTimers(charId);
            patchRuntime(charId, { liveActive: false });
            stopCharStream(charId);
          });
        }

        streamsMapRef.current.set(charId, {
          sourceId: `browser:${charId}`,
          stream,
          video,
          label,
        });
        patchRuntime(charId, {
          browserStreamActive: true,
          browserSourceName: label,
          captureError: '',
        });

        const ch = charactersRef.current.find((c) => c.id === charId);
        if (ch) {
          const curTracker = getOrCreateTracker(ch);
          const curCfg = curTracker.captureConfig ?? { intervalSec: 5, zones: {} };
          onUpdateTrackerRef.current(charId, {
            ...curTracker,
            captureConfig: { ...curCfg, sourceName: label },
            updatedAtMs: Date.now(),
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg && !/denied|abort|cancel|dismiss/i.test(msg)) {
          patchRuntime(charId, { captureError: 'Не удалось подключить захват экрана.' });
        }
      }
    },
    [patchRuntime, stopCharStream, clearCharTimers],
  );

  const disconnectBrowserScreen = useCallback(
    (charId: string) => {
      clearCharTimers(charId);
      patchRuntime(charId, { liveActive: false });
      stopCharStream(charId);
    },
    [clearCharTimers, patchRuntime, stopCharStream],
  );

  const grabSnapshotDataUrl = useCallback(
    async (charId: string): Promise<string | null> => {
      patchRuntime(charId, { captureError: '' });
      const rt = runtimesRef.current[charId] ?? EMPTY_CHAR_RUNTIME;

      if (desktopAvailable && window.adenDesktop?.captureWindowFrame) {
        const sourceId = rt.windowId;
        if (!sourceId) {
          patchRuntime(charId, { captureError: 'Сначала выберите окно игры для этого персонажа.' });
          return null;
        }
        const video = await ensureDesktopVideoStream(charId, sourceId, { bypassCooldown: true });
        if (video) {
          const frame = captureFrameDataUrlFromVideo(video);
          if (frame) return frame;
        }
        const res = await window.adenDesktop.captureWindowFrame({
          sourceId,
          hideSelf: false,
        });
        if (!res.ok || !res.dataUrl) {
          patchRuntime(charId, { captureError: res.error || 'Не удалось снять кадр окна.' });
          return null;
        }
        return res.dataUrl;
      }

      const entry = streamsMapRef.current.get(charId);
      if (!entry || !entry.stream.getVideoTracks().some((t) => t.readyState === 'live')) {
        patchRuntime(charId, {
          captureError: 'Сначала выберите окно или экран для захвата этого персонажа.',
        });
        return null;
      }
      const frame = captureFrameDataUrlFromVideo(entry.video);
      if (!frame) {
        patchRuntime(charId, { captureError: 'Не удалось получить кадр из потока захвата.' });
        return null;
      }
      return frame;
    },
    [desktopAvailable, ensureDesktopVideoStream, patchRuntime],
  );

  const stopCharLive = useCallback(
    (charId: string) => {
      clearCharTimers(charId);
      patchRuntime(charId, { liveActive: false });
    },
    [clearCharTimers, patchRuntime],
  );

  const scanCharNow = useCallback(
    async (charId: string) => {
      if (inFlightMapRef.current.get(charId)) return;
      const ch = charactersRef.current.find((c) => c.id === charId);
      if (!ch) return;

      const curTracker = getOrCreateTracker(ch);
      const cfg = curTracker.captureConfig;
      const zones = cfg?.zones ?? {};
      if (!characterHasConfiguredZones(ch)) {
        patchRuntime(charId, {
          captureError: 'Сначала разметьте хотя бы одну зону захвата.',
          liveActive: false,
        });
        clearCharTimers(charId);
        return;
      }

      inFlightMapRef.current.set(charId, true);
      patchRuntime(charId, { scanningNow: true, captureError: '' });

      try {
        const rt = runtimesRef.current[charId] ?? EMPTY_CHAR_RUNTIME;
        let source: HTMLVideoElement | string | null = null;

        if (desktopAvailable && window.adenDesktop?.captureWindowFrame) {
          const sourceId = rt.windowId;
          if (!sourceId) {
            patchRuntime(charId, {
              captureError: 'Не выбрано окно игры.',
              liveActive: false,
            });
            clearCharTimers(charId);
            return;
          }
          const liveVideo = await ensureDesktopVideoStream(charId, sourceId);
          if (liveVideo) {
            source = liveVideo;
          } else {
            const attached = streamsMapRef.current.get(charId);
            const hasPendingLiveWgc = Boolean(
              sourceId.startsWith('window:') &&
                attached &&
                attached.sourceId === sourceId &&
                attached.stream.getVideoTracks().some((t) => t.readyState === 'live'),
            );
            if (hasPendingLiveWgc) {
              // WGC stream is attached and waiting for the throttled window to emit a frame;
              // skip this tick cleanly instead of poking the DX9 window via desktopCapturer
              return;
            }
            const res = await withTimeout(
              window.adenDesktop.captureWindowFrame({
                sourceId,
                hideSelf: false,
              }),
              7000,
              'Таймаут захвата окна игры.',
            );
            if (!res.ok || !res.dataUrl) {
              patchRuntime(charId, {
                captureError: res.error || 'Не удалось захватить кадр окна.',
              });
              return;
            }
            source = res.dataUrl;
          }
        } else {
          const entry = streamsMapRef.current.get(charId);
          if (!entry || !entry.stream.getVideoTracks().some((t) => t.readyState === 'live')) {
            patchRuntime(charId, {
              captureError: 'Поток захвата экрана остановлен.',
              liveActive: false,
            });
            clearCharTimers(charId);
            return;
          }
          source = entry.video;
        }

        const result = await withTimeout(
          scanTrackerZonesFromSource(source, zones),
          25000,
          'Таймаут распознавания OCR.',
        );
        const scanNowMs = Date.now();
        const prevRt = runtimesRef.current[charId] ?? EMPTY_CHAR_RUNTIME;

        patchRuntime(charId, {
          lastScanAtMs: scanNowMs,
          pollCount: prevRt.pollCount + 1,
          lastReadFields: result.readCount,
        });

        if (result.readCount === 0) {
          return;
        }

        // Re-read fresh character state after async OCR completes
        const freshChar = charactersRef.current.find((c) => c.id === charId);
        if (!freshChar) return;
        const freshTracker = getOrCreateTracker(freshChar);

        let streaks = shotStreakMapRef.current.get(charId);
        if (!streaks) {
          streaks = { soulshots: null, spiritshots: null };
          shotStreakMapRef.current.set(charId, streaks);
        }
        let numStreaks = numericStreakMapRef.current.get(charId);
        if (!numStreaks) {
          numStreaks = {};
          numericStreakMapRef.current.set(charId, numStreaks);
        }

        // Guard against single-frame OCR misreads (dropped digit, comma read as "1", stray pixel)
        // Normal changes apply immediately; extreme sudden jumps require 2 consecutive matching frames.
        const confirmNumericReading = (
          key: 'level' | 'expPercent' | 'adena' | 'coins',
          nextVal: number,
          prevVal: number,
          isSuspicious: boolean,
          toleranceRatio = 0,
        ): boolean => {
          if (!isSuspicious) {
            delete numStreaks![key];
            return true;
          }
          const prevPending = numStreaks![key];
          const matchesPending =
            prevPending !== undefined &&
            (toleranceRatio <= 0
              ? prevPending.value === nextVal
              : Math.abs(prevPending.value - nextVal) <=
                Math.max(100, Math.abs(prevPending.value) * toleranceRatio));
          const nextCount = matchesPending ? prevPending.count + 1 : 1;
          if (nextCount >= 2) {
            delete numStreaks![key];
            return true;
          }
          numStreaks![key] = { value: nextVal, count: nextCount };
          return false;
        };

        const isSuspiciousCurrencyJump = (nextVal: number, prevVal: number): boolean => {
          if (prevVal <= 0) return false;
          if (nextVal === 0 && prevVal >= 1000) return true;
          if (prevVal >= 10_000) {
            const ratio = nextVal / prevVal;
            if (ratio >= 4.5 || ratio <= 0.22) return true;
            const prevDigits = String(Math.floor(prevVal)).length;
            const nextDigits = String(Math.floor(nextVal)).length;
            if (Math.abs(nextDigits - prevDigits) >= 2) return true;
          }
          return false;
        };

        let nextLevel: number | undefined;
        let changed = false;
        const patch: Partial<CharacterTrackerState> = {};

        if (typeof result.fields.level === 'number' && result.fields.level !== freshChar.level) {
          const suspiciousLevel =
            freshChar.level > 0 &&
            (result.fields.level < freshChar.level || result.fields.level > freshChar.level + 2);
          if (confirmNumericReading('level', result.fields.level, freshChar.level, suspiciousLevel)) {
            nextLevel = result.fields.level;
            changed = true;
          }
        } else if (typeof result.fields.level === 'number') {
          delete numStreaks.level;
        }

        if (
          typeof result.fields.expPercent === 'number' &&
          result.fields.expPercent !== freshTracker.expPercent
        ) {
          const prevExp = freshTracker.expPercent;
          const levelChanged = nextLevel !== undefined && nextLevel !== freshChar.level;
          const normalWrap = prevExp >= 90 && result.fields.expPercent <= 15;
          const suspiciousExp =
            prevExp > 0 &&
            !levelChanged &&
            !normalWrap &&
            Math.abs(result.fields.expPercent - prevExp) > 25;
          if (
            confirmNumericReading(
              'expPercent',
              result.fields.expPercent,
              prevExp,
              suspiciousExp,
              0.05,
            )
          ) {
            patch.expPercent = result.fields.expPercent;
            changed = true;
          }
        } else if (typeof result.fields.expPercent === 'number') {
          delete numStreaks.expPercent;
        }

        if (
          typeof result.fields.expRaw === 'number' &&
          result.fields.expRaw !== freshTracker.expRaw
        ) {
          patch.expRaw = result.fields.expRaw;
          changed = true;
        }

        if (
          typeof result.fields.adena === 'number' &&
          result.fields.adena !== freshTracker.adena
        ) {
          const suspiciousAdena = isSuspiciousCurrencyJump(result.fields.adena, freshTracker.adena);
          if (
            confirmNumericReading(
              'adena',
              result.fields.adena,
              freshTracker.adena,
              suspiciousAdena,
              0.05,
            )
          ) {
            patch.adena = result.fields.adena;
            changed = true;
          }
        } else if (typeof result.fields.adena === 'number') {
          delete numStreaks.adena;
        }

        if (
          typeof result.fields.coins === 'number' &&
          result.fields.coins !== freshTracker.coins
        ) {
          const suspiciousCoins = isSuspiciousCurrencyJump(result.fields.coins, freshTracker.coins);
          if (
            confirmNumericReading(
              'coins',
              result.fields.coins,
              freshTracker.coins,
              suspiciousCoins,
              0.05,
            )
          ) {
            patch.coins = result.fields.coins;
            changed = true;
          }
        } else if (typeof result.fields.coins === 'number') {
          delete numStreaks.coins;
        }

        if (typeof result.fields.soulshots === 'number') {
          const nextPresent = result.fields.soulshots > 0;
          const prevPresent = freshTracker.soulshots > 0;
          if (nextPresent === prevPresent) {
            streaks.soulshots = null;
          } else {
            const prevStreak = streaks.soulshots;
            const nextCount =
              prevStreak && prevStreak.target === nextPresent ? prevStreak.count + 1 : 1;
            if (nextCount >= 2) {
              patch.soulshots = nextPresent ? 1 : 0;
              streaks.soulshots = null;
              changed = true;
            } else {
              streaks.soulshots = { target: nextPresent, count: nextCount };
            }
          }
        }

        if (typeof result.fields.spiritshots === 'number') {
          const nextPresent = result.fields.spiritshots > 0;
          const prevPresent = freshTracker.spiritshots > 0;
          if (nextPresent === prevPresent) {
            streaks.spiritshots = null;
          } else {
            const prevStreak = streaks.spiritshots;
            const nextCount =
              prevStreak && prevStreak.target === nextPresent ? prevStreak.count + 1 : 1;
            if (nextCount >= 2) {
              patch.spiritshots = nextPresent ? 1 : 0;
              streaks.spiritshots = null;
              changed = true;
            } else {
              streaks.spiritshots = { target: nextPresent, count: nextCount };
            }
          }
        }

        const nowMs = Date.now();

        if (changed) {
          onUpdateTrackerRef.current(
            freshChar.id,
            {
              ...freshTracker,
              ...patch,
              updatedAtMs: nowMs,
            },
            nextLevel,
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg !== 'Tracker OCR terminated') {
          patchRuntime(charId, {
            captureError:
              msg && /Таймаут|окно/i.test(msg)
                ? msg
                : 'Ошибка распознавания цифр с кадра.',
          });
        }
      } finally {
        inFlightMapRef.current.set(charId, false);
        patchRuntime(charId, { scanningNow: false });
      }
    },
    [desktopAvailable, ensureDesktopVideoStream, patchRuntime, clearCharTimers],
  );

  const scheduleCharInterval = useCallback(
    (charId: string, intervalSec: number, initialDelayMs = 0) => {
      clearCharTimers(charId);
      const clampedSec = Math.max(2, Math.min(300, Math.round(intervalSec || 5)));

      const begin = () => {
        if (!liveActiveIdsRef.current.has(charId)) return;
        void scanCharNow(charId);
        const timerId = window.setInterval(() => {
          if (!liveActiveIdsRef.current.has(charId)) {
            clearCharTimers(charId);
            return;
          }
          void scanCharNow(charId);
        }, clampedSec * 1000);
        intervalsMapRef.current.set(charId, { timerId, intervalSec: clampedSec });
      };

      if (initialDelayMs > 0) {
        const timeoutId = window.setTimeout(() => {
          startTimeoutsMapRef.current.delete(charId);
          begin();
        }, initialDelayMs);
        startTimeoutsMapRef.current.set(charId, timeoutId);
      } else {
        begin();
      }
    },
    [clearCharTimers, scanCharNow],
  );

  // If the user changes intervalSec while a character is live, smoothly reschedule only that character
  useEffect(() => {
    for (const ch of characters) {
      if (!liveActiveIdsRef.current.has(ch.id)) continue;
      const desiredSec = Math.max(
        2,
        Math.min(300, Math.round(ch.tracker?.captureConfig?.intervalSec ?? 5)),
      );
      const activeTimer = intervalsMapRef.current.get(ch.id);
      if (activeTimer && activeTimer.intervalSec !== desiredSec) {
        scheduleCharInterval(ch.id, desiredSec, 0);
      }
    }
  }, [characters, scheduleCharInterval]);

  const isCharSourceReady = useCallback(
    (charId: string): boolean => {
      const rt = runtimesRef.current[charId] ?? EMPTY_CHAR_RUNTIME;
      return desktopAvailable ? Boolean(rt.windowId) : rt.browserStreamActive;
    },
    [desktopAvailable],
  );

  const startCharLive = useCallback(
    (charId: string, initialDelayMs = 0): boolean => {
      const ch = charactersRef.current.find((c) => c.id === charId);
      if (!ch) return false;
      if (!isCharSourceReady(charId)) {
        patchRuntime(charId, {
          captureError: desktopAvailable
            ? 'Выберите окно игры для этого персонажа.'
            : 'Сначала подключите окно или экран игры для этого персонажа.',
        });
        return false;
      }
      if (!characterHasConfiguredZones(ch)) {
        patchRuntime(charId, {
          captureError: 'Сначала нажмите «Автопоиск зон» или «Настроить зоны» для этого персонажа.',
        });
        return false;
      }

      const intervalSec = Math.max(
        2,
        Math.min(300, Math.round(ch.tracker?.captureConfig?.intervalSec ?? 5)),
      );
      patchRuntime(charId, { liveActive: true, captureError: '' });
      scheduleCharInterval(charId, intervalSec, initialDelayMs);
      return true;
    },
    [desktopAvailable, isCharSourceReady, patchRuntime, scheduleCharInterval],
  );

  const toggleCharLive = useCallback(
    (charId: string): boolean => {
      if (liveActiveIdsRef.current.has(charId)) {
        stopCharLive(charId);
        return false;
      }
      return startCharLive(charId, 0);
    },
    [startCharLive, stopCharLive],
  );

  const startAllReady = useCallback(
    (charIds: string[]): { started: number; skipped: number } => {
      let started = 0;
      let skipped = 0;
      let staggerIndex = 0;
      for (const charId of charIds) {
        if (liveActiveIdsRef.current.has(charId)) {
          started += 1;
          continue;
        }
        const ch = charactersRef.current.find((c) => c.id === charId);
        if (!ch || !isCharSourceReady(charId) || !characterHasConfiguredZones(ch)) {
          skipped += 1;
          continue;
        }
        const ok = startCharLive(charId, staggerIndex * 350);
        if (ok) {
          started += 1;
          staggerIndex += 1;
        } else {
          skipped += 1;
        }
      }
      return { started, skipped };
    },
    [isCharSourceReady, startCharLive],
  );

  const stopAllLive = useCallback(() => {
    const activeIds = new Set<string>([
      ...liveActiveIdsRef.current,
      ...Object.keys(runtimesRef.current).filter((id) => runtimesRef.current[id]?.liveActive),
    ]);
    liveActiveIdsRef.current.clear();
    for (const charId of activeIds) {
      clearCharTimers(charId);
    }
    const nextRef: Record<string, CharacterTrackerRuntime> = {};
    for (const [id, rt] of Object.entries(runtimesRef.current)) {
      nextRef[id] = rt.liveActive ? { ...rt, liveActive: false } : rt;
    }
    runtimesRef.current = nextRef;
    setRuntimes((prev) => {
      const next: Record<string, CharacterTrackerRuntime> = {};
      for (const [id, rt] of Object.entries(prev)) {
        next[id] = rt.liveActive ? { ...rt, liveActive: false } : rt;
      }
      return next;
    });
  }, [clearCharTimers]);

  const autoDetectZonesForChars = useCallback(
    async (charIds: string[]): Promise<AutoDetectAllSummary> => {
      if (autoDetectAllInFlightRef.current) {
        return { total: 0, succeeded: 0, failed: 0, totalZonesFound: 0 };
      }

      const uniqueIds = Array.from(new Set(charIds));
      const readyIds = uniqueIds.filter((id) => {
        const ch = charactersRef.current.find((c) => c.id === id);
        return Boolean(ch && isCharSourceReady(id));
      });

      if (readyIds.length === 0) {
        return { total: 0, succeeded: 0, failed: 0, totalZonesFound: 0 };
      }

      autoDetectAllInFlightRef.current = true;
      let succeeded = 0;
      let failed = 0;
      let totalZonesFound = 0;

      try {
        for (let i = 0; i < readyIds.length; i += 1) {
          const charId = readyIds[i];
          const ch = charactersRef.current.find((c) => c.id === charId);
          if (!ch) {
            failed += 1;
            continue;
          }

          setAutoDetectAllProgress({
            current: i + 1,
            total: readyIds.length,
            currentCharName: ch.name,
          });
          patchRuntime(charId, { captureError: '' });

          try {
            const frame = await grabSnapshotDataUrl(charId);
            if (!frame) {
              failed += 1;
              continue;
            }

            const freshChar = charactersRef.current.find((c) => c.id === charId) ?? ch;
            const curTracker = getOrCreateTracker(freshChar);
            const curCfg: TrackerCaptureConfig = curTracker.captureConfig ?? {
              intervalSec: 5,
              zones: {},
              consumableZones: {},
            };
            const combatType = getEffectiveCombatType(freshChar);
            const detected = await autoDetectTrackerZones(frame, {
              showSoulshots: showsSoulshots(combatType),
              showSpiritshots: showsSpiritshots(combatType),
              consumables: [],
            });

            if (detected.foundLabels.length === 0) {
              patchRuntime(charId, {
                captureError:
                  'Автопоиск не нашёл элементы интерфейса. Убедитесь, что окно игры не свёрнуто.',
              });
              failed += 1;
            } else {
              const nextZones: TrackerCaptureZones = {
                ...curCfg.zones,
                ...detected.zones,
              };
              const nextConsumableZones: Record<string, NormalizedRect | null> = {
                ...(curCfg.consumableZones ?? {}),
                ...detected.consumableZones,
              };
              const rt = runtimesRef.current[charId] ?? EMPTY_CHAR_RUNTIME;
              const selectedWin = desktopWindowsRef.current.find((w) => w.id === rt.windowId);
              const sourceName = desktopAvailable
                ? selectedWin?.name || curCfg.sourceName
                : rt.browserSourceName || curCfg.sourceName;

              onUpdateTrackerRef.current(charId, {
                ...curTracker,
                captureConfig: {
                  ...curCfg,
                  ...(sourceName ? { sourceName } : {}),
                  zones: nextZones,
                  consumableZones: nextConsumableZones,
                },
                updatedAtMs: Date.now(),
              });
              succeeded += 1;
              totalZonesFound += detected.foundLabels.length;
            }
          } catch {
            patchRuntime(charId, {
              captureError: 'Ошибка автопоиска зон на кадре окна.',
            });
            failed += 1;
          }

          if (i < readyIds.length - 1) {
            await new Promise((resolve) => window.setTimeout(resolve, 40));
          }
        }
      } finally {
        autoDetectAllInFlightRef.current = false;
        setAutoDetectAllProgress(null);
      }

      return {
        total: readyIds.length,
        succeeded,
        failed,
        totalZonesFound,
      };
    },
    [desktopAvailable, grabSnapshotDataUrl, isCharSourceReady, patchRuntime],
  );

  const clearCharShotStreak = useCallback(
    (charId: string, kind: 'soulshots' | 'spiritshots') => {
      const streaks = shotStreakMapRef.current.get(charId);
      if (streaks) streaks[kind] = null;
    },
    [],
  );

  const setCharCaptureError = useCallback(
    (charId: string, message: string) => {
      patchRuntime(charId, { captureError: message });
    },
    [patchRuntime],
  );

  const setCharInventoryFeedback = useCallback(
    (charId: string, unmatched: FarmItemEntry[], summary: string) => {
      patchRuntime(charId, {
        unmatchedInvItems: unmatched,
        lastInventorySummary: summary,
      });
    },
    [patchRuntime],
  );

  const getCharRuntime = useCallback(
    (charId: string): CharacterTrackerRuntime => runtimes[charId] ?? EMPTY_CHAR_RUNTIME,
    [runtimes],
  );

  const activeCharIds = useMemo(() => {
    const set = new Set<string>();
    for (const [charId, rt] of Object.entries(runtimes)) {
      if (rt.liveActive) set.add(charId);
    }
    return set;
  }, [runtimes]);

  return {
    desktopAvailable,
    desktopWindows,
    loadingWindows,
    runtimes,
    activeCharIds,
    activeCount: activeCharIds.size,
    autoDetectAllProgress,
    refreshDesktopWindows,
    getCharRuntime,
    hasConfiguredZones: characterHasConfiguredZones,
    isCharSourceReady,
    setCharWindowId,
    connectBrowserScreen,
    disconnectBrowserScreen,
    grabSnapshotDataUrl,
    autoDetectZonesForChars,
    scanCharNow,
    startCharLive,
    stopCharLive,
    toggleCharLive,
    startAllReady,
    stopAllLive,
    clearCharShotStreak,
    setCharCaptureError,
    setCharInventoryFeedback,
  };
}
