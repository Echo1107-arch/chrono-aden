import { useEffect, useState } from 'react';
import { AlertTriangle, Bell, Clock } from 'lucide-react';
import type { DesktopOverlayPayload } from '../desktop';

interface OverlayToastEntry extends Required<DesktopOverlayPayload> {
  expiresAtMs: number;
}

export function OverlayToast() {
  const [items, setItems] = useState<OverlayToastEntry[]>([]);
  const [corner, setCorner] = useState<DesktopOverlayPayload['corner']>('top-right');

  useEffect(() => {
    // Ensure body/html are fully transparent for the click-through Electron window
    const prevHtmlBg = document.documentElement.style.backgroundColor;
    const prevBodyBg = document.body.style.backgroundColor;
    document.documentElement.style.backgroundColor = 'transparent';
    document.body.style.backgroundColor = 'transparent';

    const unsubscribe = window.adenDesktop?.onOverlayToast?.((payload) => {
      const durationSec = Math.max(3, Math.min(15, payload.durationSec || 6));
      const id =
        payload.id || `ov_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      setCorner(payload.corner || 'top-right');
      const entry: OverlayToastEntry = {
        id,
        title: payload.title,
        subtitle: payload.subtitle,
        kind: payload.kind,
        durationSec,
        corner: payload.corner || 'top-right',
        expiresAtMs: Date.now() + durationSec * 1000,
      };
      setItems((prev) => [entry, ...prev].slice(0, 3));
      window.setTimeout(() => {
        setItems((prev) => prev.filter((t) => t.id !== id));
      }, durationSec * 1000);
    });

    return () => {
      unsubscribe?.();
      document.documentElement.style.backgroundColor = prevHtmlBg;
      document.body.style.backgroundColor = prevBodyBg;
    };
  }, []);

  const isBottom = corner === 'bottom-left' || corner === 'bottom-right';
  const isLeft = corner === 'top-left' || corner === 'bottom-left';

  return (
    <div
      className={`h-screen w-screen overflow-hidden pointer-events-none select-none flex flex-col gap-2.5 p-2 ${
        isBottom ? 'justify-end' : 'justify-start'
      } ${isLeft ? 'items-start' : 'items-end'}`}
    >
      {items.map((item) => {
        const isExpired = item.kind === 'expired';
        const isInfo = item.kind === 'info';
        const borderClass = isExpired
          ? 'border-[#B91C1C]'
          : isInfo
            ? 'border-[#334155]'
            : 'border-[#D4A14A]';
        const barClass = isExpired
          ? 'bg-[#F87171]'
          : isInfo
            ? 'bg-[#38BDF8]'
            : 'bg-[#D4A14A]';

        return (
          <div
            key={item.id}
            className={`w-full max-w-[336px] bg-[#0C0F14]/95 border-l-4 ${borderClass} border border-[#283344] rounded-lg shadow-2xl overflow-hidden backdrop-blur-sm`}
          >
            <div className="px-3.5 py-2.5 flex items-start gap-2.5">
              {isExpired ? (
                <AlertTriangle className="w-4 h-4 text-[#F87171] shrink-0 mt-0.5" />
              ) : isInfo ? (
                <Bell className="w-4 h-4 text-[#38BDF8] shrink-0 mt-0.5" />
              ) : (
                <Clock className="w-4 h-4 text-[#D4A14A] shrink-0 mt-0.5" />
              )}
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-[#F1F5F9] leading-snug truncate">
                  {item.title}
                </p>
                {item.subtitle && (
                  <p className="text-[11px] text-[#CBD5E1] mt-0.5 leading-snug line-clamp-2">
                    {item.subtitle}
                  </p>
                )}
              </div>
            </div>
            <div className="h-[2px] w-full bg-[#1E2633]">
              <div
                className={`h-full ${barClass} origin-left`}
                style={{
                  animation: `aden-overlay-shrink ${item.durationSec}s linear forwards`,
                }}
              />
            </div>
          </div>
        );
      })}
      <style>{`
        @keyframes aden-overlay-shrink {
          from { transform: scaleX(1); }
          to { transform: scaleX(0); }
        }
      `}</style>
    </div>
  );
}
