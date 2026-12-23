import { useEffect, useMemo, useState } from 'react';
import { Clock, Eye, X } from 'lucide-react';
import { formatCountdown, getRemainingMs, getTimerUrgency } from '../lib/format';
import {
  isDesktopApp,
  loadDesktopDataIfAvailable,
  loadLocalData,
  parseRawStateJson,
} from '../lib/storage';
import type { AppDataState } from '../types';

const URGENCY_COLOR = {
  expired: 'text-[#F87171]',
  critical: 'text-[#FB923C]',
  warning: 'text-[#FBBF24]',
  nominal: 'text-[#34D399]',
  paused: 'text-[#94A3B8]',
};

const OPACITY_LEVELS = [0.95, 0.78, 0.58] as const;

export function DesktopWidget() {
  const [data, setData] = useState<AppDataState>(() => loadLocalData());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [serverFilter, setServerFilter] = useState<'all' | 'active'>('all');
  const [opacityIdx, setOpacityIdx] = useState(0);

  // Hydrate from Electron disk state on launch
  useEffect(() => {
    if (!isDesktopApp()) return;
    let mounted = true;
    void loadDesktopDataIfAvailable().then((diskState) => {
      if (mounted && diskState) setData(diskState);
    });
    const unsubscribe = window.adenDesktop?.onWidgetDataUpdated?.((rawJson) => {
      const parsed = parseRawStateJson(rawJson);
      if (parsed) setData(parsed);
    });
    return () => {
      mounted = false;
      unsubscribe?.();
    };
  }, []);

  // Also sync when localStorage updates (browser preview fallback)
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'aden_chronometer_v1' && e.newValue) {
        const parsed = parseRawStateJson(e.newValue);
        if (parsed) setData(parsed);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // 1-second live countdown tick
  useEffect(() => {
    const interval = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  const serverMap = useMemo(
    () => new Map(data.servers.map((s) => [s.id, s])),
    [data.servers],
  );

  const visibleTimers = useMemo(() => {
    return data.timers
      .filter((t) => {
        if (t.status !== 'active') return false;
        if (serverFilter === 'active' && t.serverId !== data.activeServerId) return false;
        return true;
      })
      .sort((a, b) => getRemainingMs(a, nowMs) - getRemainingMs(b, nowMs))
      .slice(0, 6);
  }, [data.timers, data.activeServerId, serverFilter, nowMs]);

  const opacity = OPACITY_LEVELS[opacityIdx];

  return (
    <div
      className="h-screen w-screen overflow-hidden flex flex-col select-none text-[#E6E9EF]"
      style={{
        backgroundColor: `rgba(12, 15, 20, ${opacity})`,
        border: '1px solid rgba(40, 51, 68, 0.9)',
      }}
    >
      {/* Draggable Title Bar */}
      <div className="h-9 px-3 border-b border-[#202836] bg-[#10141C]/90 flex items-center justify-between gap-2 [-webkit-app-region:drag] shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <Clock className="w-3.5 h-3.5 text-[#D4A14A] shrink-0" />
          <span className="text-xs font-display font-semibold text-[#F1F5F9] truncate">
            Хронометр
          </span>
        </div>

        <div className="flex items-center gap-1 [-webkit-app-region:no-drag] shrink-0">
          {data.servers.length > 1 && (
            <button
              type="button"
              onClick={() =>
                setServerFilter((prev) => (prev === 'all' ? 'active' : 'all'))
              }
              className={`px-1.5 py-0.5 text-[10px] font-medium rounded border transition-colors ${
                serverFilter === 'all'
                  ? 'bg-[#1B222E] border-[#2C3748] text-[#E6B862]'
                  : 'bg-[#0C0F14] border-[#263141] text-[#9BA6B8] hover:text-[#F1F5F9]'
              }`}
              title="Показать все серверы или только активный"
            >
              {serverFilter === 'all' ? 'Все' : 'Тек.'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setOpacityIdx((prev) => (prev + 1) % OPACITY_LEVELS.length)}
            className="p-1 text-[#8C98AB] hover:text-[#F1F5F9] hover:bg-[#1E2633] rounded transition-colors"
            title={`Прозрачность: ${Math.round(opacity * 100)}%`}
            aria-label="Переключить прозрачность"
          >
            <Eye className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (isDesktopApp() && window.adenDesktop?.toggleWidget) {
                void window.adenDesktop.toggleWidget(false);
              } else {
                window.close();
              }
            }}
            className="p-1 text-[#8C98AB] hover:text-[#F87171] hover:bg-[#2A171B] rounded transition-colors"
            title="Скрыть виджет"
            aria-label="Скрыть виджет"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Nearest Timers List */}
      <div className="flex-1 overflow-y-auto divide-y divide-[#1E2633]/80">
        {visibleTimers.length === 0 ? (
          <div className="h-full flex items-center justify-center px-4 text-center text-xs text-[#7E8B9E]">
            Нет активных таймеров
          </div>
        ) : (
          visibleTimers.map((timer) => {
            const srv = timer.serverId ? serverMap.get(timer.serverId) : undefined;
            const remMs = getRemainingMs(timer, nowMs);
            const urg = getTimerUrgency(timer, nowMs);
            return (
              <div
                key={timer.id}
                className="px-3 py-2 flex items-center justify-between gap-2.5 hover:bg-[#171E29]/60 transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: srv?.colorHex || '#D4A14A' }}
                    title={srv?.name}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#F1F5F9] truncate">
                      {timer.title}
                    </p>
                    {data.servers.length > 1 && srv && (
                      <p className="text-[10px] text-[#6F7E94] truncate">{srv.name}</p>
                    )}
                  </div>
                </div>
                <span
                  className={`text-xs font-mono font-semibold tabular-nums shrink-0 ${URGENCY_COLOR[urg]}`}
                >
                  {formatCountdown(remMs)}
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
