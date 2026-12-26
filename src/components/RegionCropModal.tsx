import { type PointerEvent, useRef, useState } from 'react';
import { Check, RefreshCw, RotateCcw, X } from 'lucide-react';
import type { NormalizedRect } from '../types';

interface RegionCropModalProps {
  open: boolean;
  frameDataUrl: string | null;
  windowName: string;
  initialReportRect: NormalizedRect | null;
  initialItemsRect: NormalizedRect | null;
  capturing: boolean;
  onRefreshFrame: () => void;
  onClose: () => void;
  onSave: (reportRect: NormalizedRect | null, itemsRect: NormalizedRect | null) => void;
}

type ActiveTarget = 'report' | 'items';

export function RegionCropModal({
  open,
  frameDataUrl,
  windowName,
  initialReportRect,
  initialItemsRect,
  capturing,
  onRefreshFrame,
  onClose,
  onSave,
}: RegionCropModalProps) {
  const [activeTarget, setActiveTarget] = useState<ActiveTarget>('report');
  const [reportRect, setReportRect] = useState<NormalizedRect | null>(initialReportRect);
  const [itemsRect, setItemsRect] = useState<NormalizedRect | null>(initialItemsRect);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  if (!open) return null;

  const toNormalizedPoint = (e: PointerEvent<HTMLDivElement>) => {
    const el = stageRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x, y };
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!frameDataUrl) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = toNormalizedPoint(e);
    if (!pt) return;
    setDragStart(pt);
    setDragCurrent(pt);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragStart) return;
    const pt = toNormalizedPoint(e);
    if (!pt) return;
    setDragCurrent(pt);
  };

  const handlePointerUp = () => {
    if (!dragStart || !dragCurrent) {
      setDragStart(null);
      setDragCurrent(null);
      return;
    }
    const x = Math.min(dragStart.x, dragCurrent.x);
    const y = Math.min(dragStart.y, dragCurrent.y);
    const w = Math.abs(dragCurrent.x - dragStart.x);
    const h = Math.abs(dragCurrent.y - dragStart.y);
    if (w >= 0.02 && h >= 0.02) {
      const next: NormalizedRect = { x, y, w, h };
      if (activeTarget === 'report') {
        setReportRect(next);
        if (!itemsRect) setActiveTarget('items');
      } else {
        setItemsRect(next);
      }
    }
    setDragStart(null);
    setDragCurrent(null);
  };

  const liveDragRect: NormalizedRect | null =
    dragStart && dragCurrent
      ? {
          x: Math.min(dragStart.x, dragCurrent.x),
          y: Math.min(dragStart.y, dragCurrent.y),
          w: Math.abs(dragCurrent.x - dragStart.x),
          h: Math.abs(dragCurrent.y - dragStart.y),
        }
      : null;

  const displayedReport = activeTarget === 'report' && liveDragRect ? liveDragRect : reportRect;
  const displayedItems = activeTarget === 'items' && liveDragRect ? liveDragRect : itemsRect;

  return (
    <div className="fixed inset-0 z-50 bg-[#07090D]/90 flex items-center justify-center p-4">
      <div className="bg-[#131820] border border-[#232C3A] rounded-lg w-full max-w-6xl max-h-[94vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#232C3A] flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-display font-semibold text-[#F1F5F9]">
              Разметка областей захвата
            </h3>
            <p className="text-xs text-[#8C98AB] truncate">
              {windowName ? `Окно: ${windowName}` : 'Выберите зону рамкой с зажатой кнопкой мыши'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onRefreshFrame}
              disabled={capturing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#CBD5E1] rounded-md transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${capturing ? 'animate-spin' : ''}`} />
              <span>Обновить кадр</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-[#7E8B9E] hover:text-[#F1F5F9] rounded-md hover:bg-[#1E2633] transition-colors"
              aria-label="Закрыть"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Target Switcher */}
        <div className="px-5 py-2.5 bg-[#0F141B] border-b border-[#202836] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTarget('report')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                activeTarget === 'report'
                  ? 'bg-[#262016] border-[#D4A14A] text-[#E6B862]'
                  : 'bg-[#131820] border-[#263141] text-[#9BA6B8] hover:text-[#F1F5F9]'
              }`}
            >
              1. Игровой отчет {reportRect ? '✓' : ''}
            </button>
            <button
              type="button"
              onClick={() => setActiveTarget('items')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                activeTarget === 'items'
                  ? 'bg-[#132033] border-[#5B8DEF] text-[#93B8F8]'
                  : 'bg-[#131820] border-[#263141] text-[#9BA6B8] hover:text-[#F1F5F9]'
              }`}
            >
              2. Список предметов {itemsRect ? '✓' : ''}
            </button>
            <span className="text-xs text-[#7E8B9E] ml-1">
              Выделите мышью блок{' '}
              {activeTarget === 'report'
                ? 'с опытом, аденой и трофеями'
                : '«Предмет / Кол-во»'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              if (activeTarget === 'report') setReportRect(null);
              else setItemsRect(null);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-[#8C98AB] hover:text-[#F1F5F9] rounded border border-[#263141] hover:bg-[#1A212C]"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Сбросить зону</span>
          </button>
        </div>

        {/* Image Stage */}
        <div className="flex-1 overflow-auto bg-[#07090D] p-4 flex items-center justify-center min-h-[300px]">
          {frameDataUrl ? (
            <div
              ref={stageRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              className="relative select-none cursor-crosshair inline-block max-w-full border border-[#283344] rounded overflow-hidden"
            >
              <img
                src={frameDataUrl}
                alt="Снимок окна игры"
                draggable={false}
                className="block max-w-full max-h-[64vh] w-auto h-auto pointer-events-none"
              />

              {displayedReport && (
                <div
                  className="absolute border-2 border-[#D4A14A] bg-[#D4A14A]/15 pointer-events-none"
                  style={{
                    left: `${displayedReport.x * 100}%`,
                    top: `${displayedReport.y * 100}%`,
                    width: `${displayedReport.w * 100}%`,
                    height: `${displayedReport.h * 100}%`,
                  }}
                >
                  <span className="absolute -top-5 left-0 px-1.5 py-0.5 text-[10px] font-semibold bg-[#D4A14A] text-[#111317] rounded-t whitespace-nowrap">
                    Игровой отчет
                  </span>
                </div>
              )}

              {displayedItems && (
                <div
                  className="absolute border-2 border-[#5B8DEF] bg-[#5B8DEF]/15 pointer-events-none"
                  style={{
                    left: `${displayedItems.x * 100}%`,
                    top: `${displayedItems.y * 100}%`,
                    width: `${displayedItems.w * 100}%`,
                    height: `${displayedItems.h * 100}%`,
                  }}
                >
                  <span className="absolute -top-5 left-0 px-1.5 py-0.5 text-[10px] font-semibold bg-[#5B8DEF] text-[#0B111C] rounded-t whitespace-nowrap">
                    Предметы
                  </span>
                </div>
              )}
            </div>
          ) : (
            <p className="text-sm text-[#7E8B9E]">
              Откройте окно «Игровой отчет» и список «Трофеи» в игре, затем нажмите «Обновить кадр».
            </p>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#232C3A] flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11px] text-[#7E8B9E]">
            Координаты сохраняются в долях от размера окна — повторно выделять зоны не понадобится.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#CBD5E1] rounded-md transition-colors"
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={() => onSave(reportRect, itemsRect)}
              disabled={!reportRect && !itemsRect}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#D4A14A] hover:bg-[#E2B361] text-[#111317] rounded-md transition-colors disabled:opacity-40"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Сохранить зоны</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
