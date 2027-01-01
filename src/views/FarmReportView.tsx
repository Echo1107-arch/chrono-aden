import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Cpu,
  Crop,
  Eye,
  FileText,
  Layers,
  Package,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ScanSearch,
  Square,
  Trash2,
} from 'lucide-react';
import {
  FarmSessionDetailModal,
  type FarmDetailModalData,
} from '../components/FarmSessionDetailModal';
import { RegionCropModal } from '../components/RegionCropModal';
import type { DesktopCaptureWindow } from '../desktop';
import {
  computeFarmDelta,
  detectFarmReportZones,
  expandItemsRectForIcons,
  formatFarmNumber,
  formatPerHour,
  formatPlayTimeMinutes,
  mergeFarmItems,
  parseGameReportText,
  recognizeItemsWithIconsFromDataUrl,
  recognizeRegionsFromDataUrl,
  recognizeRegionsFromVideo,
  recognizeReportTextFromDataUrl,
  terminateFarmOcrWorker,
} from '../lib/farmOcr';
import { createId, formatCountdown } from '../lib/format';
import { captureFrameDataUrlFromVideo } from '../lib/trackerOcr';
import type {
  FarmItemEntry,
  FarmReportConfig,
  FarmReportSnapshot,
  FarmSessionMode,
  FarmSessionRecord,
  NormalizedRect,
} from '../types';

export const DEFAULT_FARM_CONFIG: FarmReportConfig = {
  sourceName: '',
  reportRect: null,
  itemsRect: null,
  mode: 'live',
  liveIntervalSec: 10,
  defaultDurationMin: 10,
  unlimitedDuration: false,
};

interface FarmReportViewProps {
  activeServerId: string;
  activeServerName: string;
  config: FarmReportConfig;
  sessions: FarmSessionRecord[];
  onUpdateConfig: (patch: Partial<FarmReportConfig>) => void;
  onSaveSession: (session: FarmSessionRecord) => void;
  onDeleteSession: (sessionId: string) => void;
  onNotify: (title: string, subtitle: string, kind?: 'info' | 'lead' | 'expired') => void;
  onPlayFinishSound: () => void;
}

const DURATION_PRESETS = [1, 3, 6, 10];
const LIVE_INTERVAL_OPTIONS: (5 | 10 | 30 | 60)[] = [5, 10, 30, 60];

const MODE_LABELS: Record<FarmSessionMode, string> = {
  'start-finish': 'Старт → Финиш',
  'after-reset': 'После Сброса',
  live: 'Живой опрос',
};

function createEmptySnapshot(): FarmReportSnapshot {
  return {
    capturedAtMs: Date.now(),
    exp: null,
    adena: null,
    trophiesCount: null,
    playTimeMinutes: null,
    items: [],
  };
}

export function FarmReportView({
  activeServerId,
  activeServerName,
  config,
  sessions,
  onUpdateConfig,
  onSaveSession,
  onDeleteSession,
  onNotify,
  onPlayFinishSound,
}: FarmReportViewProps) {
  const [windows, setWindows] = useState<DesktopCaptureWindow[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState<string>('');
  const [loadingWindows, setLoadingWindows] = useState(false);

  const [cropOpen, setCropOpen] = useState(false);
  const [cropFrameUrl, setCropFrameUrl] = useState<string | null>(null);
  const [capturingFrame, setCapturingFrame] = useState(false);
  const [autoDetecting, setAutoDetecting] = useState(false);
  const [reportNotFoundModalOpen, setReportNotFoundModalOpen] = useState(false);
  const [detailModalData, setDetailModalData] = useState<FarmDetailModalData | null>(null);
  const [ocrBusy, setOcrBusy] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [durationMin, setDurationMin] = useState<number>(config.defaultDurationMin || 60);
  const [unlimitedDuration, setUnlimitedDuration] = useState<boolean>(
    Boolean(config.unlimitedDuration),
  );
  const [sessionState, setSessionState] = useState<'idle' | 'running' | 'paused' | 'finished'>('idle');
  const [sessionStartedAtMs, setSessionStartedAtMs] = useState<number | null>(null);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [remainingSec, setRemainingSec] = useState<number>((config.defaultDurationMin || 60) * 60);
  const [lastPollAtMs, setLastPollAtMs] = useState<number | null>(null);
  const [pollCount, setPollCount] = useState<number>(0);

  const [startSnap, setStartSnap] = useState<FarmReportSnapshot | null>(null);
  const [endSnap, setEndSnap] = useState<FarmReportSnapshot | null>(null);
  const [newItemName, setNewItemName] = useState('');
  const [newItemCount, setNewItemCount] = useState('1');

  const tickRef = useRef<number | null>(null);
  const livePollInFlightRef = useRef(false);
  const finishedAlertPlayedRef = useRef(false);
  const activeStartRef = useRef<number | null>(null);
  const accumulatedElapsedMsRef = useRef<number>(0);
  const runSegmentStartMsRef = useRef<number | null>(null);
  const sessionTargetDurationSecRef = useRef<number>(Math.max(1, config.defaultDurationMin || 60) * 60);
  const unlimitedDurationRef = useRef<boolean>(Boolean(config.unlimitedDuration));
  const onNotifyRef = useRef(onNotify);
  const onPlayFinishSoundRef = useRef(onPlayFinishSound);
  const readSnapshotRef = useRef<
    ((
      target: 'start' | 'end' | 'append-items',
      quiet?: boolean,
      preferLiveStream?: boolean,
      rectOverride?: { reportRect?: NormalizedRect | null; itemsRect?: NormalizedRect | null },
    ) => Promise<FarmReportSnapshot | null>) | null
  >(null);
  const autoDetectRef = useRef<
    ((options?: { silentSuccess?: boolean; preferLiveStream?: boolean }) => Promise<{
      reportRect: NormalizedRect;
      itemsRect: NormalizedRect | null;
    } | null>) | null
  >(null);
  const emptyReportStreakRef = useRef<number>(0);
  const autoRefindAttemptedRef = useRef<boolean>(false);

  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamSourceIdRef = useRef<string>('');

  useEffect(() => {
    onNotifyRef.current = onNotify;
  }, [onNotify]);

  useEffect(() => {
    onPlayFinishSoundRef.current = onPlayFinishSound;
  }, [onPlayFinishSound]);

  useEffect(() => {
    unlimitedDurationRef.current = unlimitedDuration;
  }, [unlimitedDuration]);

  const stopLiveStream = useCallback(() => {
    const stream = streamRef.current;
    streamRef.current = null;
    streamSourceIdRef.current = '';
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
    }
    const video = videoRef.current;
    videoRef.current = null;
    if (video) {
      try {
        video.pause();
        video.srcObject = null;
        video.load();
      } catch {
        // Ignore cleanup errors
      }
    }
  }, []);

  // Release capture stream and OCR WASM worker memory on unmount
  useEffect(() => {
    return () => {
      stopLiveStream();
      void terminateFarmOcrWorker();
    };
  }, [stopLiveStream]);

  // Stop active capture stream whenever selected source changes
  useEffect(() => {
    if (streamSourceIdRef.current && streamSourceIdRef.current !== selectedSourceId) {
      stopLiveStream();
    }
  }, [selectedSourceId, stopLiveStream]);

  const refreshWindows = useCallback(async () => {
    const bridge = window.adenDesktop;
    if (!bridge?.listCaptureWindows) return;
    setLoadingWindows(true);
    setErrorMsg(null);
    try {
      const list = await bridge.listCaptureWindows();
      setWindows(list);
      setSelectedSourceId((prev) => {
        if (prev && list.some((w) => w.id === prev)) return prev;
        if (config.sourceName) {
          const matched = list.find((w) => w.name === config.sourceName);
          if (matched) return matched.id;
        }
        const gameRe = /arcane\s*world|lineage|l2/i;
        const windowGame = list.find((w) => w.kind === 'window' && gameRe.test(w.name));
        const firstScreen = list.find((w) => w.kind === 'screen' || w.id.startsWith('screen:'));
        return windowGame?.id ?? firstScreen?.id ?? list[0]?.id ?? '';
      });
    } catch {
      setErrorMsg('Не удалось получить список открытых окон.');
    } finally {
      setLoadingWindows(false);
    }
  }, [config.sourceName]);

  useEffect(() => {
    void refreshWindows();
  }, [refreshWindows]);

  const selectedWindow = useMemo(
    () => windows.find((w) => w.id === selectedSourceId) ?? null,
    [windows, selectedSourceId],
  );

  const ensureLiveVideoStream = useCallback(
    async (sourceId: string): Promise<HTMLVideoElement | null> => {
      if (!sourceId.startsWith('window:')) return null;
      if (!navigator.mediaDevices?.getUserMedia) return null;

      const existing = streamRef.current;
      const existingVideo = videoRef.current;
      if (
        existing &&
        existingVideo &&
        streamSourceIdRef.current === sourceId &&
        existing.getVideoTracks().some((t) => t.readyState === 'live')
      ) {
        if (existingVideo.videoWidth >= 20 && existingVideo.readyState >= 2) {
          return existingVideo;
        }
        const waitDeadline = Date.now() + 1500;
        while (
          (existingVideo.videoWidth < 20 || existingVideo.readyState < 2) &&
          existing.getVideoTracks().some((t) => t.readyState === 'live') &&
          Date.now() < waitDeadline
        ) {
          await new Promise((resolve) => window.setTimeout(resolve, 150));
        }
        if (existingVideo.videoWidth >= 20 && existingVideo.readyState >= 2) {
          return existingVideo;
        }
        return null;
      }

      stopLiveStream();

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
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

        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.srcObject = stream;

        streamRef.current = stream;
        videoRef.current = video;
        streamSourceIdRef.current = sourceId;

        await Promise.race([
          new Promise<void>((resolve, reject) => {
            video.onloadedmetadata = () => resolve();
            video.onerror = () => reject(new Error('video error'));
          }),
          new Promise<void>((resolve) => window.setTimeout(resolve, 5000)),
        ]);

        void video.play().catch(() => undefined);
        const frameDeadline = Date.now() + 2500;
        while (
          (video.videoWidth < 20 || video.videoHeight < 20 || video.readyState < 2) &&
          stream.getVideoTracks().some((t) => t.readyState === 'live') &&
          Date.now() < frameDeadline
        ) {
          await new Promise((resolve) => window.setTimeout(resolve, 150));
        }

        if (video.videoWidth < 20 || video.videoHeight < 20 || video.readyState < 2) {
          if (!stream.getVideoTracks().some((t) => t.readyState === 'live')) {
            stopLiveStream();
          }
          return null;
        }

        return video;
      } catch {
        stopLiveStream();
        return null;
      }
    },
    [stopLiveStream],
  );

  const captureCurrentFrame = useCallback(async (): Promise<string | null> => {
    const bridge = window.adenDesktop;
    if (!bridge?.captureWindowFrame) {
      setErrorMsg('Захват окна доступен только в установленной десктоп-версии.');
      return null;
    }
    if (!selectedSourceId) {
      setErrorMsg('Сначала выберите окно игры из списка.');
      return null;
    }
    setCapturingFrame(true);
    setErrorMsg(null);
    try {
      const isScreen = selectedSourceId.startsWith('screen:');
      if (!isScreen && selectedSourceId.startsWith('window:')) {
        const video = await ensureLiveVideoStream(selectedSourceId);
        if (video) {
          const frame = captureFrameDataUrlFromVideo(video);
          if (frame) {
            const winName = selectedWindow?.name;
            if (winName && winName !== config.sourceName) {
              onUpdateConfig({ sourceName: winName });
            }
            return frame;
          }
        }
      }

      const res = await bridge.captureWindowFrame({
        sourceId: selectedSourceId,
        hideSelf: isScreen,
      });
      if (!res.ok || !res.dataUrl) {
        setErrorMsg(res.error || 'Не удалось захватить кадр окна игры.');
        return null;
      }
      if (res.windowName && res.windowName !== config.sourceName) {
        onUpdateConfig({ sourceName: res.windowName });
      }
      return res.dataUrl;
    } catch {
      setErrorMsg('Ошибка при захвате кадра окна игры.');
      return null;
    } finally {
      setCapturingFrame(false);
    }
  }, [
    selectedSourceId,
    selectedWindow?.name,
    config.sourceName,
    onUpdateConfig,
    ensureLiveVideoStream,
  ]);

  const openRegionCropper = async () => {
    const frame = await captureCurrentFrame();
    if (!frame) return;
    setCropFrameUrl(frame);
    setCropOpen(true);
  };

  const refreshCropFrame = async () => {
    const frame = await captureCurrentFrame();
    if (frame) setCropFrameUrl(frame);
  };

  const runAutoDetect = useCallback(
    async (options?: {
      silentSuccess?: boolean;
      preferLiveStream?: boolean;
    }): Promise<{ reportRect: NormalizedRect; itemsRect: NormalizedRect | null } | null> => {
      if (!selectedSourceId) {
        setErrorMsg('Сначала выберите окно игры из списка.');
        return null;
      }
      setAutoDetecting(true);
      setErrorMsg(null);
      setOcrBusy('Автопоиск окна «Игровой отчет»…');
      try {
        let detected = null;

        if (selectedSourceId.startsWith('window:')) {
          const video = await ensureLiveVideoStream(selectedSourceId);
          if (video) {
            detected = await detectFarmReportZones(video);
          }
        }

        // If the live MediaStream frame wasn't ready or missed the panel, retry once with a fresh captured frame
        if (!detected || !detected.foundReport || !detected.reportRect) {
          const frame = await captureCurrentFrame();
          if (!frame) return null;
          detected = await detectFarmReportZones(frame);
        }

        if (!detected.foundReport || !detected.reportRect) {
          // Popup error is shown ONLY when the Game Report window itself is not found
          setReportNotFoundModalOpen(true);
          return null;
        }

        const nextItemsRect =
          detected.foundItems && detected.itemsRect ? detected.itemsRect : config.itemsRect;

        onUpdateConfig({
          reportRect: detected.reportRect,
          itemsRect: nextItemsRect,
          ...(selectedWindow?.name ? { sourceName: selectedWindow.name } : {}),
        });
        emptyReportStreakRef.current = 0;
        autoRefindAttemptedRef.current = false;
        setReportNotFoundModalOpen(false);

        if (!options?.silentSuccess) {
          onNotifyRef.current(
            'Окно «Игровой отчет» найдено',
            detected.foundItems
              ? 'Области отчёта и списка предметов обновлены.'
              : 'Область отчёта обновлена (список предметов не найден — при необходимости выделите вручную).',
            'info',
          );
        }
        return {
          reportRect: detected.reportRect,
          itemsRect: nextItemsRect,
        };
      } catch (err) {
        if (err instanceof Error && err.message === 'OCR worker terminated') {
          return null;
        }
        const detail = err instanceof Error && err.message ? err.message : '';
        setErrorMsg(
          detail
            ? `Ошибка автопоиска: ${detail}`
            : 'Не удалось выполнить автопоиск окна «Игровой отчет». Попробуйте ещё раз или выделите область вручную.',
        );
        return null;
      } finally {
        setAutoDetecting(false);
        setOcrBusy(null);
      }
    },
    [captureCurrentFrame, config.itemsRect, ensureLiveVideoStream, onUpdateConfig, selectedSourceId, selectedWindow?.name],
  );

  useEffect(() => {
    autoDetectRef.current = runAutoDetect;
  }, [runAutoDetect]);

  const readSnapshotFromWindow = useCallback(
    async (
      target: 'start' | 'end' | 'append-items',
      quiet = false,
      preferLiveStream = false,
      rectOverride?: { reportRect?: NormalizedRect | null; itemsRect?: NormalizedRect | null },
    ): Promise<FarmReportSnapshot | null> => {
      const activeReportRect = rectOverride ? rectOverride.reportRect ?? null : config.reportRect;
      const activeItemsRect = rectOverride ? rectOverride.itemsRect ?? null : config.itemsRect;

      if (!activeReportRect && !activeItemsRect) {
        if (!quiet) {
          setErrorMsg('Нажмите «Автопоиск» или «Настроить зоны захвата», чтобы найти «Игровой отчет».');
        }
        return null;
      }
      if (!selectedSourceId) {
        if (!quiet) {
          setErrorMsg('Сначала выберите окно игры из списка.');
        }
        return null;
      }

      try {
        if (!quiet) {
          setOcrBusy(
            target === 'append-items'
              ? 'Дочитывание списка предметов…'
              : target === 'start'
                ? 'Распознавание стартового отчёта…'
                : 'Распознавание текущего отчёта…',
          );
        }

        let reportText = '';
        let parsedItems: FarmItemEntry[] = [];
        const skipReport = target === 'append-items';
        const rects = {
          reportRect: skipReport ? null : activeReportRect,
          itemsRect: activeItemsRect,
        };

        // Prefer WGC MediaStream on all window sources (works even with L2 "Lower System Load" enabled)
        let captured = false;
        if (selectedSourceId.startsWith('window:')) {
          const video = await ensureLiveVideoStream(selectedSourceId);
          if (video) {
            const res = await recognizeRegionsFromVideo(video, rects, { skipReport });
            reportText = res.reportText;
            parsedItems = res.items;
            captured = true;
          }
        }

        // Fallback path: single-type desktopCapturer with main-process region cropping
        if (!captured) {
          const bridge = window.adenDesktop;
          if (!bridge?.captureWindowFrame) {
            if (!quiet) setErrorMsg('Захват окна доступен только в установленной десктоп-версии.');
            return null;
          }
          const isScreen = selectedSourceId.startsWith('screen:');
          const res = await bridge.captureWindowFrame({
            sourceId: selectedSourceId,
            hideSelf: isScreen,
            regions: {
              reportRect: rects.reportRect,
              itemsRect: rects.itemsRect ? expandItemsRectForIcons(rects.itemsRect) : null,
            },
          });
          if (!res.ok) {
            if (!quiet) setErrorMsg(res.error || 'Не удалось захватить кадр окна игры.');
            return null;
          }

          if (res.reportDataUrl || res.itemsDataUrl) {
            if (!skipReport && res.reportDataUrl) {
              reportText = await recognizeReportTextFromDataUrl(res.reportDataUrl, null);
            }
            if (res.itemsDataUrl) {
              parsedItems = await recognizeItemsWithIconsFromDataUrl(res.itemsDataUrl, null);
            }
          } else if (res.dataUrl) {
            const parsed = await recognizeRegionsFromDataUrl(res.dataUrl, rects, { skipReport });
            reportText = parsed.reportText;
            parsedItems = parsed.items;
          } else {
            return null;
          }
        }

        const reportData = skipReport
          ? { exp: null, adena: null, trophiesCount: null, playTimeMinutes: null }
          : parseGameReportText(reportText);
        if (!activeItemsRect) {
          parsedItems = [];
        }

        const now = Date.now();
        let nextSnap: FarmReportSnapshot | null = null;

        if (target === 'append-items') {
          const applyToEnd = sessionState !== 'idle' || Boolean(endSnap);
          if (applyToEnd) {
            setEndSnap((prev) => {
              const base = prev ?? createEmptySnapshot();
              const merged = mergeFarmItems(base.items, parsedItems);
              nextSnap = { ...base, capturedAtMs: now, items: merged };
              return nextSnap;
            });
          } else {
            setStartSnap((prev) => {
              const base = prev ?? createEmptySnapshot();
              const merged = mergeFarmItems(base.items, parsedItems);
              nextSnap = { ...base, capturedAtMs: now, items: merged };
              return nextSnap;
            });
          }
          if (!quiet) {
            onNotifyRef.current(
              'Список предметов обновлён',
              `Найдено строк на кадре: ${parsedItems.length}`,
              'info',
            );
          }
          return nextSnap;
        }

        const built: FarmReportSnapshot = {
          capturedAtMs: now,
          exp: reportData.exp,
          adena: reportData.adena,
          trophiesCount: reportData.trophiesCount,
          playTimeMinutes: reportData.playTimeMinutes,
          items: parsedItems,
        };

        if (target === 'start') {
          setStartSnap(built);
          if (!quiet) {
            onNotifyRef.current(
              'Старт снят',
              `Опыт: ${built.exp !== null ? formatFarmNumber(built.exp) : '—'} · Адена: ${built.adena !== null ? formatFarmNumber(built.adena) : '—'}`,
              'info',
            );
          }
        } else {
          setEndSnap((prev) => {
            if (!prev) return built;
            // In live polling, merge items so scrolled-off rows aren't lost
            return {
              ...built,
              exp: built.exp ?? prev.exp,
              adena: built.adena ?? prev.adena,
              trophiesCount: built.trophiesCount ?? prev.trophiesCount,
              playTimeMinutes: built.playTimeMinutes ?? prev.playTimeMinutes,
              items: mergeFarmItems(prev.items, built.items),
            };
          });
          setLastPollAtMs(now);
          setPollCount((c) => c + 1);

          // If the Game Report window was moved/closed during live polling, retry auto-detect once
          if (rects.reportRect) {
            const reportEmpty =
              built.exp === null &&
              built.adena === null &&
              built.trophiesCount === null &&
              built.playTimeMinutes === null;
            if (!reportEmpty) {
              emptyReportStreakRef.current = 0;
              autoRefindAttemptedRef.current = false;
            } else if (quiet) {
              emptyReportStreakRef.current += 1;
              if (emptyReportStreakRef.current >= 2 && !autoRefindAttemptedRef.current) {
                autoRefindAttemptedRef.current = true;
                void autoDetectRef.current?.({
                  silentSuccess: true,
                  preferLiveStream,
                });
              }
            }
          }

          if (!quiet) {
            onNotifyRef.current(
              'Отчёт обновлён',
              `Опыт: ${built.exp !== null ? formatFarmNumber(built.exp) : '—'} · Адена: ${built.adena !== null ? formatFarmNumber(built.adena) : '—'}`,
              'info',
            );
          }
        }
        return built;
      } catch (err) {
        if (err instanceof Error && err.message === 'OCR worker terminated') {
          return null;
        }
        if (!quiet) {
          setErrorMsg('Ошибка распознавания текста. Проверьте, что окно «Игровой отчет» открыто и не перекрыто.');
        }
        return null;
      } finally {
        if (!quiet) setOcrBusy(null);
      }
    },
    [config.itemsRect, config.reportRect, endSnap, ensureLiveVideoStream, selectedSourceId, sessionState],
  );

  useEffect(() => {
    readSnapshotRef.current = readSnapshotFromWindow;
  }, [readSnapshotFromWindow]);

  // Session countdown timer loop driven by wall-clock timestamps so parent 1s ticks never reset it
  useEffect(() => {
    if (sessionState !== 'running') {
      if (tickRef.current !== null) {
        window.clearInterval(tickRef.current);
        tickRef.current = null;
      }
      return;
    }

    if (runSegmentStartMsRef.current === null) {
      runSegmentStartMsRef.current = Date.now();
    }

    const syncClock = () => {
      const segStart = runSegmentStartMsRef.current;
      const totalElapsedMs =
        accumulatedElapsedMsRef.current + (segStart !== null ? Math.max(0, Date.now() - segStart) : 0);
      const nextElapsed = Math.floor(totalElapsedMs / 1000);
      setElapsedSec((prev) => (prev === nextElapsed ? prev : nextElapsed));

      if (unlimitedDurationRef.current) {
        return;
      }

      const targetSec = Math.max(1, sessionTargetDurationSecRef.current);
      const nextRemaining = Math.max(0, targetSec - nextElapsed);
      setRemainingSec((prev) => (prev === nextRemaining ? prev : nextRemaining));

      if (nextRemaining <= 0) {
        accumulatedElapsedMsRef.current = targetSec * 1000;
        runSegmentStartMsRef.current = null;
        if (tickRef.current !== null) {
          window.clearInterval(tickRef.current);
          tickRef.current = null;
        }
        stopLiveStream();
        void terminateFarmOcrWorker();
        if (!finishedAlertPlayedRef.current) {
          finishedAlertPlayedRef.current = true;
          onPlayFinishSoundRef.current();
          onNotifyRef.current(
            'Фарм-сессия завершена',
            'Время истекло — движок OCR выгружен, можно сохранить отчёт.',
            'expired',
          );
        }
        setSessionState('finished');
      }
    };

    syncClock();
    tickRef.current = window.setInterval(syncClock, 250);

    return () => {
      if (tickRef.current !== null) {
        window.clearInterval(tickRef.current);
        tickRef.current = null;
      }
    };
  }, [sessionState, stopLiveStream]);

  const hasCaptureZones = Boolean(config.reportRect || config.itemsRect);

  // Live polling loop when sessionState === 'running'
  useEffect(() => {
    if (sessionState !== 'running') return;
    if (!selectedSourceId || !hasCaptureZones) return;

    const intervalMs = config.liveIntervalSec * 1000;
    const id = window.setInterval(() => {
      if (livePollInFlightRef.current || !readSnapshotRef.current) return;
      livePollInFlightRef.current = true;
      void readSnapshotRef.current('end', true, true).finally(() => {
        livePollInFlightRef.current = false;
      });
    }, intervalMs);

    return () => window.clearInterval(id);
  }, [config.liveIntervalSec, hasCaptureZones, selectedSourceId, sessionState]);

  const handleStartSession = async () => {
    setErrorMsg(null);
    finishedAlertPlayedRef.current = false;
    const safeMin = Math.max(1, Math.min(720, Math.round(durationMin)));
    setDurationMin(safeMin);
    unlimitedDurationRef.current = unlimitedDuration;
    onUpdateConfig({
      mode: 'live',
      unlimitedDuration,
      ...(unlimitedDuration ? {} : { defaultDurationMin: safeMin }),
    });

    const now = Date.now();
    sessionTargetDurationSecRef.current = safeMin * 60;
    accumulatedElapsedMsRef.current = 0;
    runSegmentStartMsRef.current = null;
    setSessionStartedAtMs(now);
    activeStartRef.current = now;
    setElapsedSec(0);
    setRemainingSec(safeMin * 60);
    setPollCount(0);
    setLastPollAtMs(null);

    emptyReportStreakRef.current = 0;
    autoRefindAttemptedRef.current = false;

    let rectOverride: { reportRect?: NormalizedRect | null; itemsRect?: NormalizedRect | null } | undefined;
    if (!config.reportRect && selectedSourceId) {
      const detected = await runAutoDetect({ silentSuccess: true, preferLiveStream: true });
      if (!detected) {
        return;
      }
      rectOverride = detected;
    }

    if (!startSnap && selectedSourceId && (rectOverride?.reportRect || config.reportRect || config.itemsRect)) {
      await readSnapshotFromWindow('start', false, true, rectOverride);
    }

    runSegmentStartMsRef.current = Date.now();
    setSessionState('running');
  };

  const handlePauseSession = () => {
    if (runSegmentStartMsRef.current !== null) {
      accumulatedElapsedMsRef.current += Math.max(0, Date.now() - runSegmentStartMsRef.current);
      runSegmentStartMsRef.current = null;
    }
    const nextElapsed = Math.floor(accumulatedElapsedMsRef.current / 1000);
    setElapsedSec(nextElapsed);
    if (!unlimitedDurationRef.current) {
      setRemainingSec(Math.max(0, sessionTargetDurationSecRef.current - nextElapsed));
    }
    stopLiveStream();
    setSessionState('paused');
  };

  const handleResumeSession = () => {
    runSegmentStartMsRef.current = Date.now();
    setSessionState('running');
  };

  const handleStopSession = () => {
    if (runSegmentStartMsRef.current !== null) {
      accumulatedElapsedMsRef.current += Math.max(0, Date.now() - runSegmentStartMsRef.current);
      runSegmentStartMsRef.current = null;
    }
    const nextElapsed = Math.floor(accumulatedElapsedMsRef.current / 1000);
    setElapsedSec(nextElapsed);
    if (tickRef.current !== null) {
      window.clearInterval(tickRef.current);
      tickRef.current = null;
    }
    stopLiveStream();
    void terminateFarmOcrWorker();
    setSessionState('finished');
    onNotifyRef.current(
      'Фарм-сессия остановлена',
      'Опрос остановлен, движок OCR выгружен — можно сохранить отчёт.',
      'info',
    );
  };

  const handleResetSession = () => {
    const targetSec = Math.max(1, Math.round(durationMin)) * 60;
    sessionTargetDurationSecRef.current = targetSec;
    accumulatedElapsedMsRef.current = 0;
    runSegmentStartMsRef.current = null;
    setSessionState('idle');
    setSessionStartedAtMs(null);
    activeStartRef.current = null;
    setElapsedSec(0);
    setRemainingSec(targetSec);
    setPollCount(0);
    setLastPollAtMs(null);
    setStartSnap(null);
    setEndSnap(null);
    finishedAlertPlayedRef.current = false;
    stopLiveStream();
    void terminateFarmOcrWorker();
  };

  const delta = useMemo(
    () => computeFarmDelta(startSnap, endSnap, 'live'),
    [endSnap, startSnap],
  );

  const effectiveDurationSec = unlimitedDuration
    ? Math.max(1, elapsedSec)
    : Math.max(1, elapsedSec || durationMin * 60);
  const hourlyMultiplier = 3600 / effectiveDurationSec;
  const recalcBaseLabel =
    elapsedSec > 0 || unlimitedDuration
      ? `по фактическому времени (${formatCountdown(elapsedSec * 1000)})`
      : `по интервалу ${durationMin} мин`;

  const handleSaveCurrentSession = () => {
    if (!endSnap) {
      setErrorMsg('Сначала снимите финишный отчёт или введите значения вручную.');
      return;
    }
    const now = Date.now();
    const record: FarmSessionRecord = {
      id: createId('farm'),
      serverId: activeServerId,
      mode: 'live',
      startedAtMs: sessionStartedAtMs ?? now - effectiveDurationSec * 1000,
      endedAtMs: now,
      durationSec: unlimitedDuration
        ? Math.max(1, elapsedSec)
        : Math.max(60, elapsedSec > 0 ? elapsedSec : durationMin * 60),
      exp: delta.exp,
      adena: delta.adena,
      trophiesCount: delta.trophiesCount,
      items: delta.items,
    };
    onSaveSession(record);
    accumulatedElapsedMsRef.current = 0;
    runSegmentStartMsRef.current = null;
    setSessionState('idle');
    setSessionStartedAtMs(null);
    activeStartRef.current = null;
    stopLiveStream();
    void terminateFarmOcrWorker();
    onNotify(
      'Сессия сохранена',
      `${formatFarmNumber(record.exp)} опыта · ${formatFarmNumber(record.adena)} аден · память OCR освобождена`,
      'info',
    );
  };

  const updateSnapNumber = (
    which: 'start' | 'end',
    field: 'exp' | 'adena' | 'trophiesCount',
    raw: string,
  ) => {
    const cleaned = raw.replace(/[^\d]/g, '');
    const value = cleaned ? Number.parseInt(cleaned, 10) : null;
    const setter = which === 'start' ? setStartSnap : setEndSnap;
    setter((prev) => ({
      ...(prev ?? createEmptySnapshot()),
      [field]: value,
    }));
  };

  const updateEndItemCount = (idx: number, raw: string) => {
    const val = Number.parseInt(raw.replace(/[^\d]/g, ''), 10);
    setEndSnap((prev) => {
      if (!prev) return prev;
      const nextItems = prev.items.map((it, i) =>
        i === idx ? { ...it, count: Number.isFinite(val) ? Math.max(0, val) : 0 } : it,
      );
      return { ...prev, items: nextItems };
    });
  };

  const updateEndItemName = (idx: number, value: string) => {
    setEndSnap((prev) => {
      if (!prev) return prev;
      const nextItems = prev.items.map((it, i) => (i === idx ? { ...it, name: value } : it));
      return { ...prev, items: nextItems };
    });
  };

  const deleteEndItem = (idx: number) => {
    setEndSnap((prev) => {
      if (!prev) return prev;
      return { ...prev, items: prev.items.filter((_, i) => i !== idx) };
    });
  };

  const handleAddManualItem = () => {
    const name = newItemName.trim();
    const count = Number.parseInt(newItemCount, 10);
    if (!name || !Number.isFinite(count) || count <= 0) return;
    setEndSnap((prev) => {
      const base = prev ?? createEmptySnapshot();
      return { ...base, items: mergeFarmItems(base.items, [{ name, count }]) };
    });
    setNewItemName('');
    setNewItemCount('1');
  };

  const serverSessions = useMemo(
    () => sessions.filter((s) => s.serverId === activeServerId),
    [activeServerId, sessions],
  );

  const historyTotals = useMemo(() => {
    return serverSessions.reduce(
      (acc, s) => ({
        durationSec: acc.durationSec + s.durationSec,
        exp: acc.exp + s.exp,
        adena: acc.adena + s.adena,
      }),
      { durationSec: 0, exp: 0, adena: 0 },
    );
  }, [serverSessions]);

  const zonesConfigured = Boolean(config.reportRect || config.itemsRect);

  return (
    <div className="space-y-5">
      {/* Capture Setup Card */}
      <section className="bg-[#131820] border border-[#232C3A] rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-display font-semibold text-[#F1F5F9]">
              Захват окна «Игровой отчет»
            </h2>
            <p className="text-xs text-[#8C98AB] mt-0.5">
              Локальное офлайн-распознавание (RU/EN) в режиме живого опроса без доступа к памяти игры. Движок OCR автоматически выгружается из памяти после завершения, сохранения или сброса сессии.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void refreshWindows()}
              disabled={loadingWindows}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#CBD5E1] rounded-md transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingWindows ? 'animate-spin' : ''}`} />
              <span>Обновить окна</span>
            </button>
            <button
              type="button"
              onClick={() => void runAutoDetect()}
              disabled={!selectedSourceId || capturingFrame || autoDetecting}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#1A2A40] hover:bg-[#223654] border border-[#5B8DEF]/50 text-[#BFD4FB] rounded-md transition-colors disabled:opacity-40"
            >
              <ScanSearch className={`w-3.5 h-3.5 ${autoDetecting ? 'animate-pulse' : ''}`} />
              <span>{autoDetecting ? 'Поиск…' : 'Автопоиск'}</span>
            </button>
            <button
              type="button"
              onClick={() => void openRegionCropper()}
              disabled={!selectedSourceId || capturingFrame || autoDetecting}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#D4A14A] hover:bg-[#E2B361] text-[#111317] rounded-md transition-colors disabled:opacity-40"
            >
              <Crop className="w-3.5 h-3.5" />
              <span>{zonesConfigured ? 'Изменить зоны' : 'Настроить зоны захвата'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto] gap-3 items-center">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 min-w-0">
              <select
                value={selectedSourceId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedSourceId(id);
                  const found = windows.find((w) => w.id === id);
                  if (found) onUpdateConfig({ sourceName: found.name });
                }}
                className="flex-1 min-w-0 px-3 py-2 text-xs bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
                aria-label="Источник захвата"
              >
                {windows.length === 0 ? (
                  <option value="">Нет доступных источников — нажмите «Обновить окна»</option>
                ) : (
                  <>
                    {windows.some((w) => w.kind !== 'screen' && !w.id.startsWith('screen:')) && (
                      <optgroup label="Окна Lineage 2">
                        {windows
                          .filter((w) => w.kind !== 'screen' && !w.id.startsWith('screen:'))
                          .map((win) => (
                            <option key={win.id} value={win.id}>
                              {win.name}
                            </option>
                          ))}
                      </optgroup>
                    )}
                    {windows.some((w) => w.kind === 'screen' || w.id.startsWith('screen:')) && (
                      <optgroup label="Весь экран (резервный способ)">
                        {windows
                          .filter((w) => w.kind === 'screen' || w.id.startsWith('screen:'))
                          .map((win) => (
                            <option key={win.id} value={win.id}>
                              {win.name}
                            </option>
                          ))}
                      </optgroup>
                    )}
                  </>
                )}
              </select>

            <div className="flex items-center gap-2 text-xs shrink-0">
              <span
                className={`px-2 py-1 rounded border ${
                  config.reportRect
                    ? 'bg-[#262016] border-[#D4A14A]/50 text-[#E6B862]'
                    : 'bg-[#0C0F14] border-[#263141] text-[#7E8B9E]'
                }`}
              >
                Отчёт: {config.reportRect ? 'задан' : 'не задан'}
              </span>
              <span
                className={`px-2 py-1 rounded border ${
                  config.itemsRect
                    ? 'bg-[#132033] border-[#5B8DEF]/50 text-[#93B8F8]'
                    : 'bg-[#0C0F14] border-[#263141] text-[#7E8B9E]'
                }`}
              >
                Предметы: {config.itemsRect ? 'заданы' : 'не заданы'}
              </span>
            </div>
          </div>

          {selectedWindow?.thumbnailDataUrl && (
            <img
              src={selectedWindow.thumbnailDataUrl}
              alt={selectedWindow.name}
              className="w-28 h-16 object-cover rounded border border-[#283344] bg-[#0C0F14] hidden lg:block"
            />
          )}
        </div>

        {selectedSourceId.startsWith('screen:') && (
          <p className="text-[11px] text-[#8C98AB]">
            Выбран захват всего экрана: на момент снимка «Хронометр Адена» на долю секунды становится прозрачным, чтобы не перекрывать «Игровой отчет».
          </p>
        )}

        {errorMsg && (
          <div className="px-3.5 py-2.5 text-xs bg-[#2B171A] border border-[#5B252B] text-[#FCA5A5] rounded-md">
            {errorMsg}
          </div>
        )}
      </section>

      {/* Session Timer & Polling Interval */}
      <section className="bg-[#131820] border border-[#232C3A] rounded-lg p-5 space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
          {/* Duration & Interval */}
          <div className="flex flex-wrap items-end gap-5">
            <div className="space-y-1.5">
              <span className="block text-[11px] text-[#7E8B9E] uppercase tracking-wider">
                Интервал замера (мин)
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {DURATION_PRESETS.map((min) => (
                  <button
                    key={min}
                    type="button"
                    disabled={sessionState === 'running'}
                    onClick={() => {
                      setUnlimitedDuration(false);
                      unlimitedDurationRef.current = false;
                      setDurationMin(min);
                      sessionTargetDurationSecRef.current = min * 60;
                      const elapsed = Math.floor(accumulatedElapsedMsRef.current / 1000);
                      setRemainingSec(sessionState === 'paused' ? Math.max(0, min * 60 - elapsed) : min * 60);
                      onUpdateConfig({ unlimitedDuration: false, defaultDurationMin: min });
                    }}
                    className={`px-2.5 py-1.5 text-xs rounded border transition-colors disabled:opacity-50 ${
                      !unlimitedDuration && durationMin === min
                        ? 'bg-[#1F2734] border-[#D4A14A]/60 text-[#E6B862]'
                        : 'bg-[#0C0F14] border-[#263141] text-[#9BA6B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    {min} мин
                  </button>
                ))}
                <button
                  type="button"
                  disabled={sessionState === 'running'}
                  onClick={() => {
                    setUnlimitedDuration(true);
                    unlimitedDurationRef.current = true;
                    onUpdateConfig({ unlimitedDuration: true });
                  }}
                  className={`px-2.5 py-1.5 text-xs rounded border transition-colors disabled:opacity-50 ${
                    unlimitedDuration
                      ? 'bg-[#1F2734] border-[#D4A14A]/60 text-[#E6B862]'
                      : 'bg-[#0C0F14] border-[#263141] text-[#9BA6B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  До отключения
                </button>
                <label className="inline-flex items-center gap-1.5 pl-1 text-xs text-[#8C98AB]">
                  <span>Свой:</span>
                  <input
                    type="number"
                    min={1}
                    max={720}
                    disabled={sessionState === 'running'}
                    value={durationMin}
                    onChange={(e) => {
                      const val = Math.max(1, Math.min(720, Number(e.target.value) || 1));
                      setUnlimitedDuration(false);
                      unlimitedDurationRef.current = false;
                      setDurationMin(val);
                      sessionTargetDurationSecRef.current = val * 60;
                      const elapsed = Math.floor(accumulatedElapsedMsRef.current / 1000);
                      setRemainingSec(sessionState === 'paused' ? Math.max(0, val * 60 - elapsed) : val * 60);
                      onUpdateConfig({ unlimitedDuration: false, defaultDurationMin: val });
                    }}
                    className="w-16 px-2 py-1.5 text-xs font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A] disabled:opacity-50"
                    aria-label="Свой интервал замера в минутах"
                  />
                  <span className="text-[11px]">мин</span>
                </label>
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-[11px] text-[#7E8B9E] uppercase tracking-wider">
                Интервал живого опроса
              </span>
              <div className="flex items-center gap-1">
                {LIVE_INTERVAL_OPTIONS.map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => onUpdateConfig({ liveIntervalSec: sec })}
                    className={`px-2.5 py-1.5 text-xs rounded border transition-colors ${
                      config.liveIntervalSec === sec
                        ? 'bg-[#132033] border-[#5B8DEF]/70 text-[#93B8F8]'
                        : 'bg-[#0C0F14] border-[#263141] text-[#9BA6B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    {sec} с
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Countdown Display + Controls */}
        <div className="pt-4 border-t border-[#202836] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-baseline gap-4">
            <div>
              <span className="block text-[11px] text-[#7E8B9E]">
                {sessionState === 'finished'
                  ? unlimitedDuration
                    ? 'Остановлено'
                    : 'Время вышло'
                  : unlimitedDuration
                    ? 'Прошло (до отключения)'
                    : 'Осталось'}
              </span>
              <span
                className={`font-mono text-3xl font-semibold tabular-nums ${
                  sessionState === 'finished'
                    ? 'text-[#34D399]'
                    : sessionState === 'running'
                      ? 'text-[#E6B862]'
                      : 'text-[#F1F5F9]'
                }`}
              >
                {formatCountdown((unlimitedDuration ? elapsedSec : remainingSec) * 1000)}
              </span>
            </div>
            <div className="text-xs text-[#8C98AB] space-y-0.5">
              {!unlimitedDuration && (
                <p>Прошло: <span className="font-mono tabular-nums text-[#CBD5E1]">{formatCountdown(elapsedSec * 1000)}</span></p>
              )}
              {pollCount > 0 && (
                <p>
                  Опросов: <span className="font-mono tabular-nums text-[#CBD5E1]">{pollCount}</span>
                  {lastPollAtMs ? ` · в ${new Date(lastPollAtMs).toLocaleTimeString('ru-RU')}` : ''}
                </p>
              )}
              {ocrBusy && <p className="text-[#E6B862]">{ocrBusy}</p>}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {sessionState === 'idle' && (
              <button
                type="button"
                onClick={() => void handleStartSession()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#D4A14A] hover:bg-[#E2B361] text-[#111317] rounded-md transition-colors"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Запустить сессию</span>
              </button>
            )}
            {sessionState === 'running' && (
              <button
                type="button"
                onClick={handlePauseSession}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#1F2734] hover:bg-[#2A3446] border border-[#D4A14A]/50 text-[#E6B862] rounded-md transition-colors"
              >
                <Pause className="w-3.5 h-3.5" />
                <span>Пауза</span>
              </button>
            )}
            {sessionState === 'paused' && (
              <button
                type="button"
                onClick={handleResumeSession}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#D4A14A] hover:bg-[#E2B361] text-[#111317] rounded-md transition-colors"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Продолжить</span>
              </button>
            )}
            {unlimitedDuration && (sessionState === 'running' || sessionState === 'paused') && (
              <button
                type="button"
                onClick={handleStopSession}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#2B171A] hover:bg-[#3A1E22] border border-[#7F2D36] text-[#FCA5A5] rounded-md transition-colors"
              >
                <Square className="w-3 h-3" />
                <span>Остановить</span>
              </button>
            )}

            <button
              type="button"
              disabled={Boolean(ocrBusy) || !selectedSourceId || !zonesConfigured}
              onClick={() => void readSnapshotFromWindow('start')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#CBD5E1] rounded-md transition-colors disabled:opacity-40"
            >
              <Camera className="w-3.5 h-3.5 text-[#E6B862]" />
              <span>Снять старт</span>
            </button>

            <button
              type="button"
              disabled={Boolean(ocrBusy) || !selectedSourceId || !zonesConfigured}
              onClick={() => void readSnapshotFromWindow('end')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#CBD5E1] rounded-md transition-colors disabled:opacity-40"
            >
              <Camera className="w-3.5 h-3.5 text-[#34D399]" />
              <span>Снять сейчас</span>
            </button>

            <button
              type="button"
              disabled={Boolean(ocrBusy) || !selectedSourceId || !config.itemsRect}
              onClick={() => void readSnapshotFromWindow('append-items')}
              title="Прокрутите список «Предмет / Кол-во» вниз в игре и нажмите, чтобы дочитать остальные строки без дублей"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#132033] hover:bg-[#1B2C45] border border-[#5B8DEF]/50 text-[#93B8F8] rounded-md transition-colors disabled:opacity-40"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>+ Дочитать список</span>
            </button>

            <button
              type="button"
              onClick={handleSaveCurrentSession}
              disabled={!endSnap}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#1E332B] hover:bg-[#264237] border border-[#34D399]/50 text-[#6EE7B7] rounded-md transition-colors disabled:opacity-40"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Сохранить</span>
            </button>

            {sessionState !== 'idle' && (
              <button
                type="button"
                onClick={handleResetSession}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs text-[#9BA6B8] hover:text-[#FCA5A5] bg-[#0C0F14] border border-[#263141] rounded-md transition-colors"
                title="Сбросить текущую сессию"
              >
                <Square className="w-3 h-3" />
                <span>Сброс</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                void terminateFarmOcrWorker().then(() => {
                  onNotify('Память OCR освобождена', 'Движок загрузится заново при следующем снимке.', 'info');
                });
              }}
              className="p-2 text-[#7E8B9E] hover:text-[#F1F5F9] bg-[#0C0F14] border border-[#263141] rounded-md transition-colors"
              title="Выгрузить движок распознавания из памяти"
              aria-label="Выгрузить движок OCR"
            >
              <Cpu className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* Summary KPI Cards */}
      <div className="space-y-2">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-[#131820] border border-[#232C3A] rounded-lg px-4 py-3.5">
            <span className="block text-[11px] text-[#7E8B9E]">Опыт / час</span>
            <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#F1F5F9]">
              {formatPerHour(delta.exp, effectiveDurationSec)}
              <span className="ml-1 text-xs font-normal text-[#8C98AB]">опыт/ч</span>
            </p>
            <span className="text-[11px] font-mono tabular-nums text-[#8C98AB]">
              За замер: {formatFarmNumber(delta.exp)}
            </span>
          </div>

          <div className="bg-[#131820] border border-[#232C3A] rounded-lg px-4 py-3.5">
            <span className="block text-[11px] text-[#7E8B9E]">Адена / час</span>
            <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#E6B862]">
              {formatPerHour(delta.adena, effectiveDurationSec)}
              <span className="ml-1 text-xs font-normal text-[#B59254]">адена/ч</span>
            </p>
            <span className="text-[11px] font-mono tabular-nums text-[#8C98AB]">
              За замер: {formatFarmNumber(delta.adena)}
            </span>
          </div>

          <div className="bg-[#131820] border border-[#232C3A] rounded-lg px-4 py-3.5">
            <span className="block text-[11px] text-[#7E8B9E]">Видов трофеев</span>
            <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#93B8F8]">
              {delta.trophiesCount !== null ? delta.trophiesCount : delta.items.length}
            </p>
            <span className="text-[11px] text-[#8C98AB]">
              Распознано строк: {endSnap?.items.length ?? 0}
            </span>
          </div>

          <div className="bg-[#131820] border border-[#232C3A] rounded-lg px-4 py-3.5">
            <span className="block text-[11px] text-[#7E8B9E]">Игровое время (из отчёта)</span>
            <p className="mt-1 font-mono text-base font-semibold tabular-nums text-[#CBD5E1]">
              {formatPlayTimeMinutes(endSnap?.playTimeMinutes ?? startSnap?.playTimeMinutes ?? null)}
            </p>
            <span className="text-[11px] text-[#8C98AB]">
              Сервер: {activeServerName}
            </span>
          </div>
        </div>
        <p className="text-[11px] text-[#7E8B9E] px-1">
          Пересчёт в формат «опыт/час» и «адена/час» выполнен {recalcBaseLabel} (коэффициент ×
          {hourlyMultiplier.toFixed(hourlyMultiplier >= 10 ? 1 : 2)}).
        </p>
      </div>

      {/* Editable Start / Finish Values */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="bg-[#131820] border border-[#232C3A] rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-display font-semibold text-[#F1F5F9]">
              Начальный снимок (Старт)
            </h3>
            {startSnap && (
              <span className="text-[11px] font-mono text-[#7E8B9E]">
                {new Date(startSnap.capturedAtMs).toLocaleTimeString('ru-RU')}
              </span>
            )}
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <label className="text-[11px] text-[#8C98AB]">
              Опыт
              <input
                type="text"
                inputMode="numeric"
                value={startSnap?.exp ?? ''}
                onChange={(e) => updateSnapNumber('start', 'exp', e.target.value)}
                placeholder="0"
                className="mt-1 w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
              />
            </label>
            <label className="text-[11px] text-[#8C98AB]">
              Адена
              <input
                type="text"
                inputMode="numeric"
                value={startSnap?.adena ?? ''}
                onChange={(e) => updateSnapNumber('start', 'adena', e.target.value)}
                placeholder="0"
                className="mt-1 w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded text-[#E6B862] focus:outline-none focus:border-[#D4A14A]"
              />
            </label>
            <label className="text-[11px] text-[#8C98AB]">
              Трофеи (шт.)
              <input
                type="text"
                inputMode="numeric"
                value={startSnap?.trophiesCount ?? ''}
                onChange={(e) => updateSnapNumber('start', 'trophiesCount', e.target.value)}
                placeholder="0"
                className="mt-1 w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded text-[#CBD5E1] focus:outline-none focus:border-[#D4A14A]"
              />
            </label>
          </div>
        </section>

        <section className="bg-[#131820] border border-[#232C3A] rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-display font-semibold text-[#F1F5F9]">
              Текущий снимок (Финиш)
            </h3>
            {endSnap && (
              <span className="text-[11px] font-mono text-[#7E8B9E]">
                {new Date(endSnap.capturedAtMs).toLocaleTimeString('ru-RU')}
              </span>
            )}
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <label className="text-[11px] text-[#8C98AB]">
              Опыт
              <input
                type="text"
                inputMode="numeric"
                value={endSnap?.exp ?? ''}
                onChange={(e) => updateSnapNumber('end', 'exp', e.target.value)}
                placeholder="0"
                className="mt-1 w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
              />
            </label>
            <label className="text-[11px] text-[#8C98AB]">
              Адена
              <input
                type="text"
                inputMode="numeric"
                value={endSnap?.adena ?? ''}
                onChange={(e) => updateSnapNumber('end', 'adena', e.target.value)}
                placeholder="0"
                className="mt-1 w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded text-[#E6B862] focus:outline-none focus:border-[#D4A14A]"
              />
            </label>
            <label className="text-[11px] text-[#8C98AB]">
              Трофеи (шт.)
              <input
                type="text"
                inputMode="numeric"
                value={endSnap?.trophiesCount ?? ''}
                onChange={(e) => updateSnapNumber('end', 'trophiesCount', e.target.value)}
                placeholder="0"
                className="mt-1 w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded text-[#CBD5E1] focus:outline-none focus:border-[#D4A14A]"
              />
            </label>
          </div>
        </section>
      </div>

      {/* Items Table (editable) */}
      <section className="bg-[#131820] border border-[#232C3A] rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#232C3A] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-sm font-display font-semibold text-[#F1F5F9]">
              Добытые предметы {endSnap && endSnap.items.length > 0 ? `(${delta.items.length})` : ''}
            </h3>
            {endSnap && (
              <button
                type="button"
                onClick={() => {
                  const now = Date.now();
                  setDetailModalData({
                    title: 'Подробный отчёт текущей сессии',
                    serverName: activeServerName,
                    mode: 'live',
                    startedAtMs: sessionStartedAtMs ?? now - effectiveDurationSec * 1000,
                    endedAtMs: endSnap.capturedAtMs || now,
                    durationSec: effectiveDurationSec,
                    exp: delta.exp,
                    adena: delta.adena,
                    trophiesCount: delta.trophiesCount,
                    playTimeMinutes: endSnap.playTimeMinutes,
                    items: delta.items,
                    isSaved: false,
                  });
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-[#1A2A40] hover:bg-[#223654] border border-[#5B8DEF]/50 text-[#BFD4FB] rounded transition-colors"
              >
                <FileText className="w-3 h-3" />
                <span>Подробный отчёт</span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={newItemName}
              onChange={(e) => setNewItemName(e.target.value)}
              placeholder="Название предмета"
              className="px-2.5 py-1 text-xs bg-[#0C0F14] border border-[#283344] rounded text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A] w-44"
            />
            <input
              type="number"
              min={1}
              value={newItemCount}
              onChange={(e) => setNewItemCount(e.target.value)}
              className="px-2 py-1 text-xs font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A] w-16"
            />
            <button
              type="button"
              onClick={handleAddManualItem}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#CBD5E1] rounded"
            >
              <Plus className="w-3 h-3" />
              <span>Добавить</span>
            </button>
          </div>
        </div>

        {!endSnap || endSnap.items.length === 0 ? (
          <p className="px-5 py-6 text-xs text-[#7E8B9E]">
            Предметы ещё не считаны. Снимите финишный отчёт, нажмите «+ Дочитать список» после прокрутки или добавьте строку вручную.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0F141B] text-[#7E8B9E] border-b border-[#202836]">
                <tr>
                  <th className="px-5 py-2 font-medium">Предмет</th>
                  <th className="px-4 py-2 font-medium text-right w-28">Итого в отчёте</th>
                  <th className="px-4 py-2 font-medium text-right w-24">За сессию</th>
                  <th className="px-4 py-2 font-medium text-right w-24">В час</th>
                  <th className="px-3 py-2 w-10" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2633]">
                {endSnap.items.map((item, idx) => {
                  const diffEntry = delta.items.find((d) => d.name === item.name);
                  const sessionCount = !startSnap ? item.count : (diffEntry?.count ?? 0);
                  return (
                    <tr key={`${item.name}_${idx}`} className="hover:bg-[#171E29]">
                      <td className="px-5 py-2">
                        <div className="flex items-center gap-2.5">
                          {item.iconDataUrl ? (
                            <img
                              src={item.iconDataUrl}
                              alt={item.name}
                              className="w-7 h-7 rounded border border-[#2E3A4D] bg-[#0C0F14] object-cover shrink-0"
                            />
                          ) : (
                            <div className="w-7 h-7 rounded border border-[#263141] bg-[#0F141B] flex items-center justify-center shrink-0">
                              <Package className="w-3.5 h-3.5 text-[#64748B]" />
                            </div>
                          )}
                          <input
                            type="text"
                            value={item.name}
                            onChange={(e) => updateEndItemName(idx, e.target.value)}
                            className="w-full bg-transparent text-[#F1F5F9] focus:outline-none focus:bg-[#0C0F14] px-1 py-0.5 rounded"
                          />
                        </div>
                      </td>
                      <td className="px-4 py-2 text-right">
                        <input
                          type="text"
                          inputMode="numeric"
                          value={item.count}
                          onChange={(e) => updateEndItemCount(idx, e.target.value)}
                          className="w-20 text-right font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded px-2 py-0.5 text-[#CBD5E1] focus:outline-none focus:border-[#D4A14A]"
                        />
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-[#E6B862]">
                        +{formatFarmNumber(sessionCount)}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-[#8C98AB]">
                        {formatPerHour(sessionCount, effectiveDurationSec)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => deleteEndItem(idx)}
                          className="p-1 text-[#6F7E94] hover:text-[#FCA5A5]"
                          aria-label="Удалить строку"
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

      {/* Saved Session History */}
      <section className="bg-[#131820] border border-[#232C3A] rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#232C3A] flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-display font-semibold text-[#F1F5F9]">
            История сессий ({serverSessions.length})
          </h3>
          {serverSessions.length > 0 && (
            <span className="text-xs font-mono tabular-nums text-[#8C98AB]">
              Всего: {formatFarmNumber(historyTotals.exp)} опыта ·{' '}
              <span className="text-[#E6B862]">{formatFarmNumber(historyTotals.adena)}</span> аден
            </span>
          )}
        </div>

        {serverSessions.length === 0 ? (
          <p className="px-5 py-6 text-xs text-[#7E8B9E]">
            Сохранённых сессий пока нет.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0F141B] text-[#7E8B9E] border-b border-[#202836]">
                <tr>
                  <th className="px-5 py-2 font-medium">Дата</th>
                  <th className="px-3 py-2 font-medium">Режим</th>
                  <th className="px-3 py-2 font-medium text-right">Время</th>
                  <th className="px-3 py-2 font-medium text-right">Опыт (/ч)</th>
                  <th className="px-3 py-2 font-medium text-right">Адена (/ч)</th>
                  <th className="px-4 py-2 font-medium">Предметы</th>
                  <th className="px-3 py-2 w-20 text-right" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2633]">
                {serverSessions.map((s) => {
                  const openDetail = () => {
                    setDetailModalData({
                      id: s.id,
                      title: 'Подробный отчёт о фарме',
                      serverName: activeServerName,
                      mode: s.mode,
                      startedAtMs: s.startedAtMs,
                      endedAtMs: s.endedAtMs,
                      durationSec: s.durationSec,
                      exp: s.exp,
                      adena: s.adena,
                      trophiesCount: s.trophiesCount,
                      items: s.items,
                      isSaved: true,
                    });
                  };
                  return (
                    <tr
                      key={s.id}
                      onClick={openDetail}
                      className="hover:bg-[#171E29] cursor-pointer transition-colors"
                    >
                      <td className="px-5 py-2.5 text-[#CBD5E1] whitespace-nowrap font-mono tabular-nums">
                        {new Date(s.endedAtMs).toLocaleString('ru-RU', {
                          day: '2-digit',
                          month: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td className="px-3 py-2.5 text-[#8C98AB] whitespace-nowrap">
                        {MODE_LABELS[s.mode]}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#CBD5E1] whitespace-nowrap">
                        {formatCountdown(s.durationSec * 1000)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#F1F5F9] whitespace-nowrap">
                        {formatFarmNumber(s.exp)}
                        <span className="block text-[10px] text-[#7E8B9E]">
                          {formatPerHour(s.exp, s.durationSec)}/ч
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#E6B862] whitespace-nowrap">
                        {formatFarmNumber(s.adena)}
                        <span className="block text-[10px] text-[#7E8B9E]">
                          {formatPerHour(s.adena, s.durationSec)}/ч
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-[#9BA6B8] max-w-[280px]">
                        {s.items.length > 0 ? (
                          <div className="flex items-center gap-2 min-w-0">
                            <div className="flex items-center -space-x-1 shrink-0">
                              {s.items.slice(0, 4).map((it, idx) =>
                                it.iconDataUrl ? (
                                  <img
                                    key={`${it.name}_${idx}`}
                                    src={it.iconDataUrl}
                                    alt={it.name}
                                    className="w-5 h-5 rounded border border-[#2E3A4D] bg-[#0C0F14] object-cover"
                                  />
                                ) : (
                                  <span
                                    key={`${it.name}_${idx}`}
                                    className="w-5 h-5 rounded border border-[#263141] bg-[#0F141B] flex items-center justify-center"
                                  >
                                    <Package className="w-2.5 h-2.5 text-[#64748B]" />
                                  </span>
                                ),
                              )}
                            </div>
                            <span className="truncate">
                              {s.items.length} видов
                              {s.items.length > 0
                                ? ` · ${s.items
                                    .slice(0, 2)
                                    .map((it) => `${it.name} ×${it.count}`)
                                    .join(', ')}`
                                : ''}
                            </span>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openDetail();
                            }}
                            className="p-1 text-[#8C98AB] hover:text-[#BFD4FB]"
                            aria-label="Открыть подробный отчёт"
                            title="Открыть подробный отчёт"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteSession(s.id);
                            }}
                            className="p-1 text-[#6F7E94] hover:text-[#FCA5A5]"
                            aria-label="Удалить сессию"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <FarmSessionDetailModal
        open={Boolean(detailModalData)}
        data={detailModalData}
        onClose={() => setDetailModalData(null)}
        onDelete={onDeleteSession}
      />

      <RegionCropModal
        open={cropOpen}
        frameDataUrl={cropFrameUrl}
        windowName={selectedWindow?.name ?? config.sourceName}
        initialReportRect={config.reportRect}
        initialItemsRect={config.itemsRect}
        capturing={capturingFrame}
        onRefreshFrame={() => void refreshCropFrame()}
        onClose={() => {
          setCropOpen(false);
          setCropFrameUrl(null);
        }}
        onSave={(reportRect: NormalizedRect | null, itemsRect: NormalizedRect | null) => {
          onUpdateConfig({
            reportRect,
            itemsRect,
            sourceName: selectedWindow?.name ?? config.sourceName,
          });
          emptyReportStreakRef.current = 0;
          autoRefindAttemptedRef.current = false;
          setCropOpen(false);
          setCropFrameUrl(null);
          onNotify('Зоны захвата сохранены', 'Теперь можно запускать живой опрос.', 'info');
        }}
      />

      {reportNotFoundModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="report-not-found-title"
        >
          <div className="w-full max-w-md rounded-lg border border-[#5B252B] bg-[#131820] p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[#2B171A] border border-[#5B252B]">
                <AlertTriangle className="h-5 w-5 text-[#F87171]" />
              </div>
              <div className="space-y-1">
                <h3
                  id="report-not-found-title"
                  className="text-sm font-display font-semibold text-[#F1F5F9]"
                >
                  Окно «Игровой отчет» не найдено
                </h3>
                <p className="text-xs leading-relaxed text-[#9BA6B8]">
                  Откройте в игре «Персонажи → Игровой отчет», убедитесь, что окно не перекрыто другими окнами и не свёрнуто, затем повторите автопоиск или выделите область вручную.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#232C3A]">
              <button
                type="button"
                onClick={() => setReportNotFoundModalOpen(false)}
                className="px-3 py-1.5 text-xs font-medium rounded-md border border-[#2C3748] bg-[#1A212C] hover:bg-[#232D3C] text-[#CBD5E1] transition-colors"
              >
                Закрыть
              </button>
              <button
                type="button"
                onClick={() => {
                  setReportNotFoundModalOpen(false);
                  void openRegionCropper();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#D4A14A]/50 bg-[#262016] hover:bg-[#332B1E] text-[#E6B862] transition-colors"
              >
                <Crop className="w-3.5 h-3.5" />
                <span>Выделить вручную</span>
              </button>
              <button
                type="button"
                disabled={autoDetecting}
                onClick={() => {
                  setReportNotFoundModalOpen(false);
                  void runAutoDetect();
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-[#D4A14A] hover:bg-[#E2B361] text-[#111317] transition-colors disabled:opacity-50"
              >
                <ScanSearch className="w-3.5 h-3.5" />
                <span>Повторить автопоиск</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
