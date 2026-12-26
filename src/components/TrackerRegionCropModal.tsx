import { type PointerEvent, useEffect, useRef, useState } from 'react';
import { Check, RefreshCw, RotateCcw, Sparkles, Trash2, X } from 'lucide-react';
import type {
  CharacterConsumableEntry,
  NormalizedRect,
  TrackerCaptureZones,
  TrackerScanField,
} from '../types';

export interface CropTargetSpec {
  id: string;
  label: string;
  shortLabel: string;
  hint: string;
  color: string;
  kind: 'field' | 'consumable';
}

interface TrackerRegionCropModalProps {
  open: boolean;
  frameDataUrl: string | null;
  windowName: string;
  coinLabel: string;
  showSoulshots: boolean;
  showSpiritshots: boolean;
  consumables: CharacterConsumableEntry[];
  initialZones: TrackerCaptureZones;
  initialConsumableZones: Record<string, NormalizedRect | null>;
  initialInventoryRect: NormalizedRect | null;
  capturing: boolean;
  autoDetecting?: boolean;
  onAutoDetect?: (frameDataUrl: string) => Promise<{
    zones: TrackerCaptureZones;
    consumableZones: Record<string, NormalizedRect | null>;
  } | null>;
  onRefreshFrame: () => void;
  onClose: () => void;
  onSave: (
    zones: TrackerCaptureZones,
    consumableZones: Record<string, NormalizedRect | null>,
    inventoryRect: NormalizedRect | null,
  ) => void;
}

const CONSUMABLE_COLORS = ['#34D399', '#2DD4BF', '#A78BFA', '#F472B6', '#FBBF24', '#60A5FA'];

export function TrackerRegionCropModal({
  open,
  frameDataUrl,
  windowName,
  coinLabel,
  showSoulshots,
  showSpiritshots,
  consumables,
  initialZones,
  initialConsumableZones,
  initialInventoryRect,
  capturing,
  autoDetecting = false,
  onAutoDetect,
  onRefreshFrame,
  onClose,
  onSave,
}: TrackerRegionCropModalProps) {
  const targets: CropTargetSpec[] = [
    {
      id: 'level',
      label: 'Уровень',
      shortLabel: 'Ур.',
      hint: 'цифра уровня персонажа',
      color: '#F1F5F9',
      kind: 'field',
    },
    {
      id: 'expPercent',
      label: '% опыта',
      shortLabel: 'Опыт %',
      hint: 'процент опыта (например 61.6930%)',
      color: '#D4A14A',
      kind: 'field',
    },
    {
      id: 'adena',
      label: 'Адена',
      shortLabel: 'Адена',
      hint: 'сумма адены в инвентаре или отчёте',
      color: '#F59E0B',
      kind: 'field',
    },
    {
      id: 'coins',
      label: coinLabel,
      shortLabel: coinLabel,
      hint: `количество «${coinLabel}»`,
      color: '#38BDF8',
      kind: 'field',
    },
    ...(showSoulshots
      ? [
          {
            id: 'soulshots',
            label: 'Заряды души',
            shortLabel: 'Души',
            hint: 'всю иконку зарядов души (Есть при 99+, при < 99 или без иконки — Нет)',
            color: '#FB923C',
            kind: 'field' as const,
          },
        ]
      : []),
    ...(showSpiritshots
      ? [
          {
            id: 'spiritshots',
            label: 'Заряды духа',
            shortLabel: 'Духа',
            hint: 'всю иконку зарядов духа (Есть при 99+, при < 99 или без иконки — Нет)',
            color: '#5B8DEF',
            kind: 'field' as const,
          },
        ]
      : []),
    {
      id: 'inventoryRect',
      label: 'Инвентарь (список)',
      shortLabel: 'Инвентарь',
      hint: 'область строк «название + кол-во» в инвентаре или отчёте',
      color: '#10B981',
      kind: 'field' as const,
    },
    ...consumables.map((item, idx) => ({
      id: `cns:${item.id}`,
      label: item.name,
      shortLabel: item.name,
      hint: item.trackCooldown
        ? `всю иконку «${item.name}» на панели (для чтения числа и затемнения перезарядки)`
        : `счётчик «${item.name}» на панели быстрого доступа`,
      color: CONSUMABLE_COLORS[idx % CONSUMABLE_COLORS.length],
      kind: 'consumable' as const,
    })),
  ];

  const [activeTargetId, setActiveTargetId] = useState<string>('level');
  const [zones, setZones] = useState<TrackerCaptureZones>(initialZones);
  const [consumableZones, setConsumableZones] = useState<Record<string, NormalizedRect | null>>(
    initialConsumableZones,
  );
  const [inventoryRect, setInventoryRect] = useState<NormalizedRect | null>(initialInventoryRect);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setZones({ ...initialZones });
    setConsumableZones({ ...initialConsumableZones });
    setInventoryRect(initialInventoryRect ? { ...initialInventoryRect } : null);
    setActiveTargetId('level');
    setDragStart(null);
    setDragCurrent(null);
  }, [open, initialZones, initialConsumableZones, initialInventoryRect]);

  if (!open) return null;

  const activeTarget = targets.find((t) => t.id === activeTargetId) ?? targets[0];

  const getZoneForTarget = (id: string): NormalizedRect | null => {
    if (id === 'inventoryRect') return inventoryRect;
    if (id.startsWith('cns:')) {
      return consumableZones[id.slice(4)] ?? null;
    }
    return zones[id as TrackerScanField] ?? null;
  };

  const setZoneForTarget = (id: string, rect: NormalizedRect | null) => {
    if (id === 'inventoryRect') {
      setInventoryRect(rect);
    } else if (id.startsWith('cns:')) {
      const cnsId = id.slice(4);
      setConsumableZones((prev) => ({ ...prev, [cnsId]: rect }));
    } else {
      const field = id as TrackerScanField;
      setZones((prev) => ({ ...prev, [field]: rect }));
    }
  };

  const toNormalizedPoint = (e: PointerEvent<HTMLDivElement>) => {
    const el = stageRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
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
    if (w >= 0.008 && h >= 0.008) {
      setZoneForTarget(activeTarget.id, {
        x: Number(x.toFixed(4)),
        y: Number(y.toFixed(4)),
        w: Number(w.toFixed(4)),
        h: Number(h.toFixed(4)),
      });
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

  const configuredCount = targets.filter((t) => Boolean(getZoneForTarget(t.id))).length;

  return (
    <div className="fixed inset-0 z-50 bg-[#07090D]/90 flex items-center justify-center p-4">
      <div className="bg-[#131820] border border-[#232C3A] rounded-lg w-full max-w-6xl max-h-[94vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#232C3A] flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-display font-semibold text-[#F1F5F9]">
              Разметка зон захвата для трекера
            </h3>
            <p className="text-xs text-[#8C98AB] truncate">
              {windowName
                ? `Источник: ${windowName}`
                : 'Выделите рамкой числа на кадре окна игры (плотно вокруг цифр)'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onAutoDetect && (
              <button
                type="button"
                onClick={() => {
                  if (!frameDataUrl) return;
                  void onAutoDetect(frameDataUrl).then((res) => {
                    if (!res) return;
                    setZones({ ...res.zones });
                    setConsumableZones({ ...res.consumableZones });
                  });
                }}
                disabled={!frameDataUrl || capturing || autoDetecting}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#221D12] hover:bg-[#2E2615] border border-[#6E5626] text-[#F3CA7A] rounded-md transition-colors disabled:opacity-50"
              >
                <Sparkles className={`w-3.5 h-3.5 ${autoDetecting ? 'animate-pulse' : ''}`} />
                <span>{autoDetecting ? 'Поиск зон...' : 'Автопоиск зон'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onRefreshFrame}
              disabled={capturing || autoDetecting}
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

        {/* Target tabs */}
        <div className="px-5 py-2.5 bg-[#0F141B] border-b border-[#202836] space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {targets.map((t) => {
              const hasRect = Boolean(getZoneForTarget(t.id));
              const active = t.id === activeTarget.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTargetId(t.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border transition-colors ${
                    active
                      ? 'bg-[#1D2532] text-[#F1F5F9]'
                      : 'bg-[#131820] border-[#263141] text-[#9BA6B8] hover:text-[#F1F5F9]'
                  }`}
                  style={active ? { borderColor: t.color } : undefined}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: t.color, opacity: hasRect || active ? 1 : 0.45 }}
                  />
                  <span className="max-w-[140px] truncate">{t.label}</span>
                  {hasRect && <Check className="w-3 h-3 text-[#34D399] shrink-0" />}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-[#8C98AB]">
              Активная зона: <span className="text-[#F1F5F9] font-medium">{activeTarget.label}</span> — выделите {activeTarget.hint}.
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setZoneForTarget(activeTarget.id, null)}
                disabled={!getZoneForTarget(activeTarget.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] text-[#9BA6B8] hover:text-[#F1F5F9] rounded border border-[#263141] hover:bg-[#1A212C] disabled:opacity-40"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Сбросить зону</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setZones({});
                  setConsumableZones({});
                  setInventoryRect(null);
                }}
                disabled={configuredCount === 0}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] text-[#F87171] hover:text-[#FCA5A5] rounded border border-[#5B252B] bg-[#2B171A]/50 hover:bg-[#2B171A] disabled:opacity-40"
              >
                <Trash2 className="w-3 h-3" />
                <span>Сбросить все</span>
              </button>
            </div>
          </div>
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
                alt="Снимок окна игры для разметки трекера"
                draggable={false}
                className="block max-w-full max-h-[62vh] w-auto h-auto pointer-events-none"
              />

              {targets.map((t) => {
                const isSelected = t.id === activeTarget.id;
                const rect =
                  isSelected && liveDragRect ? liveDragRect : getZoneForTarget(t.id);
                if (!rect) return null;
                return (
                  <div
                    key={t.id}
                    className="absolute pointer-events-none"
                    style={{
                      left: `${rect.x * 100}%`,
                      top: `${rect.y * 100}%`,
                      width: `${rect.w * 100}%`,
                      height: `${rect.h * 100}%`,
                      border: `2px solid ${t.color}`,
                      backgroundColor: `${t.color}22`,
                      zIndex: isSelected ? 20 : 10,
                    }}
                  >
                    <span
                      className="absolute -top-4 left-0 px-1 py-0.25 text-[9px] font-semibold rounded-t whitespace-nowrap leading-tight text-[#0C0F14]"
                      style={{ backgroundColor: t.color }}
                    >
                      {t.shortLabel}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-sm text-[#7E8B9E]">
              Выберите окно или экран игры и нажмите «Обновить кадр».
            </p>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#232C3A] flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11px] text-[#7E8B9E]">
            Настроено зон: <span className="font-mono text-[#E6E9EF]">{configuredCount}</span>. Координаты сохраняются в долях от размера окна для этого персонажа.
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
              onClick={() => onSave(zones, consumableZones, inventoryRect)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#D4A14A] hover:bg-[#E2B361] text-[#111317] rounded-md transition-colors"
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
