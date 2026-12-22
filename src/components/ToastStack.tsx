import { BellRing, RotateCcw, X } from 'lucide-react';

export interface ActiveToast {
  id: string;
  timerId: string;
  title: string;
  subtitle: string;
  kind: 'lead' | 'expired' | 'info';
}

interface ToastStackProps {
  toasts: ActiveToast[];
  onDismiss: (id: string) => void;
  onResetTimer: (timerId: string) => void;
}

export function ToastStack({ toasts, onDismiss, onResetTimer }: ToastStackProps) {
  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2.5 w-full max-w-sm pointer-events-none px-4 sm:px-0">
      {toasts.map((toast) => {
        const borderClass =
          toast.kind === 'expired'
            ? 'border-[#DC2626]/70'
            : toast.kind === 'lead'
              ? 'border-[#D4A14A]/70'
              : 'border-[#2E3A4D]';
        const iconColor =
          toast.kind === 'expired'
            ? 'text-[#F87171]'
            : toast.kind === 'lead'
              ? 'text-[#E6B862]'
              : 'text-[#94A3B8]';

        return (
          <div
            key={toast.id}
            className={`pointer-events-auto bg-[#151B24] border ${borderClass} rounded-lg p-3.5 shadow-2xl flex items-start gap-3`}
          >
            <BellRing className={`w-4 h-4 mt-0.5 shrink-0 ${iconColor}`} />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-[#F1F5F9] truncate">{toast.title}</p>
              <p className="text-xs text-[#9BA6B8] mt-0.5">{toast.subtitle}</p>
              {toast.timerId && toast.kind !== 'info' && (
                <button
                  type="button"
                  onClick={() => {
                    onResetTimer(toast.timerId);
                    onDismiss(toast.id);
                  }}
                  className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-[#D4A14A] hover:text-[#E6B862] transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Сбросить таймер</span>
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              className="p-1 text-[#7E8B9E] hover:text-[#F1F5F9] transition-colors shrink-0"
              aria-label="Закрыть уведомление"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
