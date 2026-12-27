import { useEffect, useState } from 'react';
import { BookOpen, CheckCircle2, Lightbulb, X } from 'lucide-react';
import { TAB_HELP_GUIDES, TAB_HELP_ORDER } from '../data/tabHelpGuides';
import { isDesktopApp } from '../lib/storage';
import type { ActiveView } from '../types';

interface TabHelpModalProps {
  open: boolean;
  activeView: ActiveView;
  onClose: () => void;
}

export function TabHelpModal({ open, activeView, onClose }: TabHelpModalProps) {
  const [selectedView, setSelectedView] = useState<ActiveView>(activeView);

  useEffect(() => {
    if (open) {
      setSelectedView(activeView);
    }
  }, [open, activeView]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const isDesktop = isDesktopApp();
  const visibleTabs = TAB_HELP_ORDER.filter((id) => {
    const g = TAB_HELP_GUIDES[id];
    if (g.desktopOnly && !isDesktop && activeView !== id) return false;
    return true;
  });

  const guide = TAB_HELP_GUIDES[selectedView] || TAB_HELP_GUIDES[activeView];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="tab-help-modal-title"
    >
      <div className="w-full max-w-4xl max-h-[88vh] bg-[#12161E] border border-[#2A3446] rounded-xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#222B3A] bg-[#0E1218] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#D4A14A]/15 border border-[#D4A14A]/40 flex items-center justify-center shrink-0">
              <BookOpen className="w-4 h-4 text-[#D4A14A]" />
            </div>
            <div className="min-w-0">
              <h2
                id="tab-help-modal-title"
                className="text-base font-display font-semibold text-[#F1F5F9] truncate"
              >
                {guide.title}
              </h2>
              <p className="text-[11px] text-[#8B97A8]">
                Справочник по возможностям вкладки «{guide.tabLabel}»
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-[#8B97A8] hover:text-[#F1F5F9] hover:bg-[#1C2432] transition-colors shrink-0"
            aria-label="Закрыть справку"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Sidebar list of tabs */}
          <nav
            aria-label="Разделы справки"
            className="md:w-52 shrink-0 border-b md:border-b-0 md:border-r border-[#222B3A] bg-[#0F131A] p-2.5 overflow-x-auto md:overflow-y-auto"
          >
            <div className="flex md:flex-col gap-1">
              {visibleTabs.map((tabId) => {
                const item = TAB_HELP_GUIDES[tabId];
                const isSelected = tabId === guide.id;
                const isCurrent = tabId === activeView;
                return (
                  <button
                    key={tabId}
                    type="button"
                    onClick={() => setSelectedView(tabId)}
                    className={`flex items-center justify-between gap-2 px-3 py-2 rounded-md text-xs font-medium text-left transition-colors whitespace-nowrap ${
                      isSelected
                        ? 'bg-[#D4A14A]/15 text-[#F4D08A] border border-[#D4A14A]/40'
                        : 'text-[#9BA6B8] hover:text-[#E6E9EF] hover:bg-[#171D28] border border-transparent'
                    }`}
                  >
                    <span className="truncate">{item.tabLabel}</span>
                    {isCurrent && (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-[#D4A14A] shrink-0"
                        title="Текущая открытая вкладка"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </nav>

          {/* Guide content */}
          <div className="flex-1 min-w-0 overflow-y-auto p-5 sm:p-6 space-y-5">
            {/* Summary */}
            <div className="bg-[#161C27] border border-[#242F40] rounded-lg p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#D4A14A] mb-1.5">
                Для чего нужна вкладка
              </p>
              <p className="text-sm text-[#E2E8F0] leading-relaxed">{guide.summary}</p>
            </div>

            {/* Steps */}
            <div className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9BA6B8]">
                Как пользоваться
              </h3>
              <ol className="space-y-2.5">
                {guide.steps.map((step, index) => (
                  <li
                    key={step.title}
                    className="flex items-start gap-3 bg-[#151A24] border border-[#222B3A] rounded-lg p-3.5"
                  >
                    <span className="w-6 h-6 rounded-md bg-[#D4A14A]/15 border border-[#D4A14A]/35 text-[#E6B862] text-xs font-mono font-semibold flex items-center justify-center shrink-0 mt-0.5">
                      {index + 1}
                    </span>
                    <div className="min-w-0 space-y-1">
                      <p className="text-sm font-medium text-[#F1F5F9]">{step.title}</p>
                      <p className="text-xs text-[#A8B3C5] leading-relaxed">{step.description}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>

            {/* Tips */}
            {guide.tips.length > 0 && (
              <div className="bg-[#191710] border border-[#D4A14A]/30 rounded-lg p-4 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#E6B862]">
                  <Lightbulb className="w-4 h-4 shrink-0" />
                  <span>Полезные советы</span>
                </div>
                <ul className="space-y-2">
                  {guide.tips.map((tip) => (
                    <li
                      key={tip}
                      className="flex items-start gap-2 text-xs text-[#D6D0C0] leading-relaxed"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#D4A14A] shrink-0 mt-0.5" />
                      <span>{tip}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#222B3A] bg-[#0E1218] flex items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] text-[#7F8B9E]">
            Нажмите <span className="font-mono text-[#CBD5E1]">Esc</span> или кнопку справа, чтобы закрыть руководство
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors"
          >
            Понятно
          </button>
        </div>
      </div>
    </div>
  );
}
