import { useState } from 'react';
import {
  CalendarPlus,
  Copy,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  CATEGORY_PLURAL_LABELS,
  REPEAT_LABELS,
} from '../constants';
import { formatDurationCompact, formatLeadMinutes } from '../lib/format';
import {
  areTimezonesDifferent,
  formatWeeklyScheduleSummary,
  getTimezoneShortLabel,
  resolveScheduleEffectiveTz,
} from '../lib/schedule';
import type { Character, EventTemplate, TimerCategory } from '../types';

interface TemplatesViewProps {
  templates: EventTemplate[];
  characters: Character[];
  serverTimezone: string;
  displayTimezone: string;
  onQuickAddTemplate: (
    template: EventTemplate,
    targetCharIds: string[],
    isGlobal: boolean,
  ) => void;
  onCustomizeTemplate: (
    template: EventTemplate,
    targetCharIds: string[],
    isGlobal: boolean,
  ) => void;
  onCreateTemplate: () => void;
  onEditTemplate: (template: EventTemplate) => void;
  onDuplicateTemplate: (template: EventTemplate) => void;
  onToggleHideTemplate: (templateId: string) => void;
  onRestoreAllHiddenTemplates: () => void;
  onDeleteTemplate: (templateId: string) => void;
  onRestoreDefaultTemplates: () => void;
  onLoadArcaneWorldPack: (
    region: 'eu' | 'br',
    targetCharIds: string[],
    isGlobal: boolean,
  ) => void;
}

export function TemplatesView({
  templates,
  characters,
  serverTimezone,
  displayTimezone,
  onQuickAddTemplate,
  onCustomizeTemplate,
  onCreateTemplate,
  onEditTemplate,
  onDuplicateTemplate,
  onToggleHideTemplate,
  onRestoreAllHiddenTemplates,
  onDeleteTemplate,
  onRestoreDefaultTemplates,
  onLoadArcaneWorldPack,
}: TemplatesViewProps) {
  const [visibilityTab, setVisibilityTab] = useState<'active' | 'hidden'>('active');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | TimerCategory>('all');
  const [selectedCharIds, setSelectedCharIds] = useState<string[]>(() =>
    characters.map((c) => c.id),
  );
  const [useGlobal, setUseGlobal] = useState(true);

  const toggleChar = (id: string) => {
    setUseGlobal(false);
    setSelectedCharIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const activeTemplates = templates.filter((t) => !t.hidden);
  const hiddenTemplates = templates.filter((t) => Boolean(t.hidden));
  const scopedTemplates = visibilityTab === 'hidden' ? hiddenTemplates : activeTemplates;

  const q = search.trim().toLowerCase();
  const filtered = scopedTemplates.filter((t) => {
    if (categoryFilter !== 'all' && t.category !== categoryFilter) return false;
    if (q) {
      const hay = `${t.title} ${t.description} ${CATEGORY_LABELS[t.category]}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const isGlob = useGlobal || selectedCharIds.length === 0;
  const charArgs = isGlob ? [] : selectedCharIds;

  return (
    <div className="space-y-6">
      {/* One-Click ArcaneWorld GoD Schedule Import */}
      <div className="bg-[#161B24] border border-[#D4A14A]/40 rounded-lg p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <h3 className="text-base font-display font-semibold text-[#F1F5F9]">
            Расписание ArcaneWorld GoD (GMT+3)
          </h3>
          <p className="text-xs text-[#9BA6B8] leading-relaxed">
            Включены события со страниц{' '}
            <span className="font-mono text-[#CBD5E1]">news/417</span> (эпик-боссы Пн–Чт),{' '}
            <span className="font-mono text-[#CBD5E1]">news/420</span> (кросс-сервер PvP Вт–Пт) и{' '}
            <span className="font-mono text-[#CBD5E1]">news/413</span> (Катакомбы, Lilith vs. Anakim, Fort Capture EU/BR). При загрузке используется выбранный вами часовой пояс в боковом меню (дубликаты пропускаются).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onLoadArcaneWorldPack('eu', charArgs, isGlob)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <CalendarPlus className="w-4 h-4" />
            <span>Загрузить GoD Europe</span>
          </button>
          <button
            type="button"
            onClick={() => onLoadArcaneWorldPack('br', charArgs, isGlob)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2F3B4D] text-[#E6E9EF] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <CalendarPlus className="w-4 h-4 text-[#D4A14A]" />
            <span>Загрузить GoD Brazil</span>
          </button>
        </div>
      </div>

      {/* Target Characters Bar */}
      <div className="bg-[#131820] border border-[#232C3A] rounded-lg p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-display font-semibold text-[#F1F5F9]">
              Кому назначать добавляемые события
            </h3>
            <p className="text-xs text-[#8C98AB] mt-0.5">
              Выберите одного, нескольких персонажей или режим «Все / Глобально» перед добавлением таймера.
            </p>
          </div>
          {characters.length > 0 && (
            <button
              type="button"
              onClick={() => setUseGlobal((prev) => !prev)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                useGlobal
                  ? 'bg-[#262016] border-[#D4A14A]/70 text-[#E6B862]'
                  : 'bg-[#0C0F14] border-[#232C3A] text-[#94A3B8] hover:border-[#37455B]'
              }`}
            >
              Все / Глобально
            </button>
          )}
        </div>

        {characters.length > 0 && !useGlobal && (
          <div className="flex flex-wrap gap-2">
            {characters.map((ch) => {
              const checked = selectedCharIds.includes(ch.id);
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => toggleChar(ch.id)}
                  className={`flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                    checked
                      ? 'bg-[#1D2532] border-[#D4A14A]/70 text-[#F1F5F9]'
                      : 'bg-[#0C0F14] border-[#232C3A] text-[#94A3B8] hover:border-[#37455B]'
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-sm shrink-0"
                    style={{ backgroundColor: ch.colorHex }}
                    aria-hidden="true"
                  />
                  <span>{ch.name}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Active / Hidden Templates Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#202836] pb-3">
        <div className="flex items-center gap-1 p-1 bg-[#131820] border border-[#232C3A] rounded-lg">
          <button
            type="button"
            onClick={() => setVisibilityTab('active')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              visibilityTab === 'active'
                ? 'bg-[#262016] text-[#E6B862]'
                : 'text-[#8C98AB] hover:text-[#F1F5F9]'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Активные</span>
            <span className="font-mono tabular-nums opacity-80">
              {activeTemplates.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setVisibilityTab('hidden')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              visibilityTab === 'hidden'
                ? 'bg-[#262016] text-[#E6B862]'
                : 'text-[#8C98AB] hover:text-[#F1F5F9]'
            }`}
          >
            <EyeOff className="w-3.5 h-3.5" />
            <span>Скрытые</span>
            <span className="font-mono tabular-nums opacity-80">
              {hiddenTemplates.length}
            </span>
          </button>
        </div>

        {visibilityTab === 'hidden' && hiddenTemplates.length > 0 && (
          <button
            type="button"
            onClick={onRestoreAllHiddenTemplates}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Восстановить все ({hiddenTemplates.length})</span>
          </button>
        )}
      </div>

      {/* Toolbar: Search + Create Template + Restore Defaults */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-[#6F7E94] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              visibilityTab === 'hidden'
                ? 'Поиск по скрытым шаблонам...'
                : 'Поиск по шаблонам...'
            }
            className="w-full pl-9 pr-3 py-2 text-sm bg-[#131820] border border-[#232C3A] rounded-md text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#D4A14A]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {visibilityTab === 'active' && (
            <>
              <button
                type="button"
                onClick={onRestoreDefaultTemplates}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#131820] hover:bg-[#1B222E] border border-[#263141] text-[#CBD5E1] rounded-md transition-colors whitespace-nowrap shrink-0"
                title="Вернуть удалённые стандартные шаблоны без перезаписи ваших"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Вернуть стандартные</span>
              </button>
              <button
                type="button"
                onClick={onCreateTemplate}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>Новый шаблон</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Category Filter */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-[#131820] border border-[#232C3A] rounded-lg w-fit">
        <button
          type="button"
          onClick={() => setCategoryFilter('all')}
          className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            categoryFilter === 'all'
              ? 'bg-[#262016] text-[#E6B862]'
              : 'text-[#8C98AB] hover:text-[#F1F5F9]'
          }`}
        >
          Все ({scopedTemplates.length})
        </button>
        {(Object.keys(CATEGORY_PLURAL_LABELS) as TimerCategory[]).map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategoryFilter(cat)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              categoryFilter === cat
                ? 'bg-[#262016] text-[#E6B862]'
                : 'text-[#8C98AB] hover:text-[#F1F5F9]'
            }`}
          >
            {CATEGORY_PLURAL_LABELS[cat]}
          </button>
        ))}
      </div>

      {/* Templates Grid */}
      {filtered.length === 0 ? (
        <div className="border border-dashed border-[#2A3546] rounded-lg bg-[#131820]/60 p-8 text-center">
          {visibilityTab === 'hidden' ? (
            <>
              <EyeOff className="w-6 h-6 text-[#6F7E94] mx-auto mb-2" />
              <p className="text-sm text-[#CBD5E1]">
                {hiddenTemplates.length === 0
                  ? 'Скрытых шаблонов пока нет.'
                  : 'Скрытые шаблоны по вашему фильтру не найдены.'}
              </p>
              <p className="text-xs text-[#8C98AB] mt-1">
                Нажмите на иконку глаза на карточке любого активного шаблона, чтобы убрать его сюда и позже восстановить.
              </p>
              <button
                type="button"
                onClick={() => setVisibilityTab('active')}
                className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#E6E9EF] rounded-md transition-colors"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Перейти к активным</span>
              </button>
            </>
          ) : (
            <>
              <p className="text-sm text-[#CBD5E1]">Подходящие шаблоны не найдены.</p>
              <button
                type="button"
                onClick={onCreateTemplate}
                className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Создать новый шаблон</span>
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((tpl) => {
            const isHidden = Boolean(tpl.hidden);
            return (
            <article
              key={tpl.id}
              className={`border rounded-lg p-5 flex flex-col justify-between gap-4 transition-colors ${
                isHidden
                  ? 'bg-[#10141B] border-[#1F2734] opacity-90 hover:border-[#334155]'
                  : 'bg-[#131820] border-[#232C3A] hover:border-[#334155]'
              }`}
            >
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs text-[#8C98AB] min-w-0 truncate">
                    {CATEGORY_LABELS[tpl.category]}
                    <span aria-hidden="true"> · </span>
                    {tpl.weeklySchedule && tpl.weeklySchedule.slots.length > 0 ? (
                      <>
                        <span className="text-[#E6B862]">
                          {formatWeeklyScheduleSummary(
                            tpl.weeklySchedule,
                            serverTimezone,
                            displayTimezone,
                          )}
                        </span>
                        {areTimezonesDifferent(
                          resolveScheduleEffectiveTz(tpl.weeklySchedule, serverTimezone),
                          displayTimezone,
                        ) && (
                          <span className="text-[#6F7E94]">
                            {' '}({getTimezoneShortLabel(resolveScheduleEffectiveTz(tpl.weeklySchedule, serverTimezone))})
                          </span>
                        )}
                      </>
                    ) : tpl.alignToTopOfHour && tpl.repeatMode === 'hourly' ? (
                      <span className="text-[#E6B862]">Каждый час в :00</span>
                    ) : (
                      <>
                        <span className="font-mono tabular-nums">
                          {formatDurationCompact(tpl.defaultDurationSec)}
                        </span>
                        <span aria-hidden="true"> · </span>
                        {REPEAT_LABELS[tpl.repeatMode]}
                      </>
                    )}
                  </p>
                  <div className="flex items-center gap-0.5 shrink-0 -mr-1 -mt-1">
                    <button
                      type="button"
                      onClick={() => onEditTemplate(tpl)}
                      className="p-1.5 text-[#7E8B9E] hover:text-[#F1F5F9] hover:bg-[#1E2633] rounded transition-colors"
                      title="Редактировать шаблон"
                      aria-label="Редактировать шаблон"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDuplicateTemplate(tpl)}
                      className="p-1.5 text-[#7E8B9E] hover:text-[#D4A14A] hover:bg-[#1E2633] rounded transition-colors"
                      title="Дублировать шаблон"
                      aria-label="Дублировать шаблон"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleHideTemplate(tpl.id)}
                      className="p-1.5 text-[#7E8B9E] hover:text-[#E6B862] hover:bg-[#1E2633] rounded transition-colors"
                      title={isHidden ? 'Восстановить шаблон' : 'Скрыть шаблон'}
                      aria-label={isHidden ? 'Восстановить шаблон' : 'Скрыть шаблон'}
                    >
                      {isHidden ? (
                        <Eye className="w-3.5 h-3.5" />
                      ) : (
                        <EyeOff className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteTemplate(tpl.id)}
                      className="p-1.5 text-[#7E8B9E] hover:text-[#F87171] hover:bg-[#2A171B] rounded transition-colors"
                      title="Удалить шаблон"
                      aria-label="Удалить шаблон"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <h3 className="text-sm font-display font-semibold text-[#F1F5F9]">
                  {tpl.title}
                </h3>
                {tpl.description && (
                  <p className="text-xs text-[#9BA6B8] leading-relaxed">
                    {tpl.description}
                  </p>
                )}
                <p className="text-[11px] text-[#6F7E94] pt-1">
                  Напоминания:{' '}
                  {tpl.leadAlertMinutes.length > 0
                    ? tpl.leadAlertMinutes.map((m) => `-${formatLeadMinutes(m)}`).join(' · ')
                    : 'только в момент события'}
                </p>
              </div>

              <div className="flex items-center gap-2 pt-3 border-t border-[#1E2633]">
                {isHidden ? (
                  <>
                    <button
                      type="button"
                      onClick={() => onToggleHideTemplate(tpl.id)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Восстановить</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteTemplate(tpl.id)}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#2B171A] hover:bg-[#3A1E24] border border-[#5B252B] text-[#FCA5A5] rounded-md transition-colors whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Удалить</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => onQuickAddTemplate(tpl, charArgs, isGlob)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>В таймеры</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onCustomizeTemplate(tpl, charArgs, isGlob)}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#E6E9EF] rounded-md transition-colors whitespace-nowrap shrink-0"
                      title="Настроить параметры перед запуском таймера"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span>Настроить</span>
                    </button>
                  </>
                )}
              </div>
            </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
