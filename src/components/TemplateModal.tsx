import { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, Volume2, X } from 'lucide-react';
import {
  BUILT_IN_SOUNDS,
  CATEGORY_LABELS,
  DURATION_PRESETS,
  LEAD_TIME_OPTIONS,
  REPEAT_LABELS,
} from '../constants';
import { createId } from '../lib/format';
import {
  areTimezonesDifferent,
  buildSlotsFromDaysAndTimes,
  formatOccurrenceShortRu,
  formatWeekdayShort,
  getLocalTimezoneLabel,
  getTimezoneShortLabel,
  getUpcomingWeeklyOccurrences,
  normalizeTimeHHMM,
  normalizeWeeklySlots,
  SERVER_TIMEZONES,
  WEEKDAYS_MON_FIRST,
} from '../lib/schedule';
import { playSound } from '../lib/soundEngine';
import type {
  AppSettings,
  BuiltInSoundId,
  EventTemplate,
  RepeatMode,
  TimerCategory,
  WeeklySlot,
} from '../types';

interface TemplateModalProps {
  open: boolean;
  editingTemplate: EventTemplate | null;
  settings: AppSettings;
  activeServerId: string;
  activeServerName: string;
  defaultServerTimezone: string;
  onClose: () => void;
  onSave: (template: EventTemplate) => void;
}

export function TemplateModal({
  open,
  editingTemplate,
  settings,
  activeServerId,
  activeServerName,
  defaultServerTimezone,
  onClose,
  onSave,
}: TemplateModalProps) {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<TimerCategory>('event');
  const [description, setDescription] = useState('');
  const [mode, setMode] = useState<'weekly' | 'duration'>('weekly');

  // Duration fields
  const [days, setDays] = useState(0);
  const [hours, setHours] = useState(1);
  const [minutes, setMinutes] = useState(0);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('none');
  const [customRepeatHours, setCustomRepeatHours] = useState(4);

  // Weekly schedule fields
  const [weeklySlots, setWeeklySlots] = useState<WeeklySlot[]>([]);
  const [weeklySourceTz, setWeeklySourceTz] = useState<string>(defaultServerTimezone);
  const [builderDays, setBuilderDays] = useState<number[]>([1, 3, 5]);
  const [builderTime, setBuilderTime] = useState('20:00');
  const [onlyThisServer, setOnlyThisServer] = useState(false);

  const [leadMinutes, setLeadMinutes] = useState<number[]>([15, 5]);
  const [customLeadInput, setCustomLeadInput] = useState('');
  const [recommendedSound, setRecommendedSound] = useState<BuiltInSoundId>('bell');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setCustomLeadInput('');

    if (editingTemplate) {
      setTitle(editingTemplate.title);
      setCategory(editingTemplate.category);
      setDescription(editingTemplate.description);
      setOnlyThisServer(Boolean(editingTemplate.serverId));
      if (
        editingTemplate.weeklySchedule &&
        editingTemplate.weeklySchedule.slots.length > 0
      ) {
        setMode('weekly');
        const cleaned = normalizeWeeklySlots(editingTemplate.weeklySchedule.slots);
        setWeeklySlots(cleaned);
        setWeeklySourceTz(
          editingTemplate.weeklySchedule.timezoneMode === 'local'
            ? 'local'
            : (editingTemplate.weeklySchedule.sourceTimezone ?? defaultServerTimezone),
        );
        setBuilderDays(Array.from(new Set(cleaned.map((s) => s.weekday))));
        setBuilderTime(cleaned[0]?.time ?? '20:00');
      } else {
        setMode('duration');
        setWeeklySlots([]);
        setWeeklySourceTz(defaultServerTimezone);
        setBuilderDays([1, 3, 5]);
        setBuilderTime('20:00');
      }
      const dur = editingTemplate.defaultDurationSec || 3600;
      setDays(Math.floor(dur / 86400));
      setHours(Math.floor((dur % 86400) / 3600));
      setMinutes(Math.floor((dur % 3600) / 60));
      setRepeatMode(
        editingTemplate.repeatMode === 'weekly_schedule'
          ? 'none'
          : editingTemplate.repeatMode,
      );
      setCustomRepeatHours(
        editingTemplate.repeatIntervalSec
          ? Math.max(1, Math.round(editingTemplate.repeatIntervalSec / 3600))
          : 4,
      );
      setLeadMinutes([...editingTemplate.leadAlertMinutes]);
      setRecommendedSound(editingTemplate.recommendedSound || 'bell');
    } else {
      setTitle('');
      setCategory('event');
      setDescription('');
      setOnlyThisServer(true);
      setMode('weekly');
      setDays(0);
      setHours(1);
      setMinutes(0);
      setRepeatMode('none');
      setCustomRepeatHours(4);
      setWeeklySlots(buildSlotsFromDaysAndTimes([1, 3, 5], ['20:00']));
      setWeeklySourceTz(defaultServerTimezone);
      setBuilderDays([1, 3, 5]);
      setBuilderTime('20:00');
      setLeadMinutes([...settings.defaultLeadMinutes]);
      setRecommendedSound(settings.defaultSound);
    }
  }, [open, editingTemplate, settings.defaultLeadMinutes, settings.defaultSound, defaultServerTimezone]);

  const effectiveTzKey = weeklySourceTz;

  const previewOccurrences = useMemo(() => {
    if (mode !== 'weekly' || weeklySlots.length === 0) return [];
    const tzMode = weeklySourceTz === 'local' ? 'local' : 'server';
    return getUpcomingWeeklyOccurrences(
      { slots: weeklySlots, timezoneMode: tzMode, sourceTimezone: weeklySourceTz },
      3,
      Date.now(),
      weeklySourceTz,
    );
  }, [mode, weeklySlots, weeklySourceTz]);

  if (!open) return null;

  const toggleBuilderDay = (weekday: number) => {
    setBuilderDays((prev) =>
      prev.includes(weekday)
        ? prev.filter((d) => d !== weekday)
        : [...prev, weekday],
    );
  };

  const addSlotsFromBuilder = () => {
    if (builderDays.length === 0) {
      setError('Выберите хотя бы один день недели.');
      return;
    }
    setError('');
    const time = normalizeTimeHHMM(builderTime);
    setWeeklySlots((prev) =>
      normalizeWeeklySlots([
        ...prev,
        ...builderDays.map((weekday) => ({ weekday, time })),
      ]),
    );
  };

  const replaceSlotsWithBuilder = () => {
    if (builderDays.length === 0) {
      setError('Выберите хотя бы один день недели.');
      return;
    }
    setError('');
    const time = normalizeTimeHHMM(builderTime);
    setWeeklySlots(buildSlotsFromDaysAndTimes(builderDays, [time]));
  };

  const removeSlot = (weekday: number, time: string) => {
    setWeeklySlots((prev) =>
      prev.filter((s) => !(s.weekday === weekday && s.time === time)),
    );
  };

  const applyDurationPreset = (totalSec: number) => {
    setMode('duration');
    setDays(Math.floor(totalSec / 86400));
    setHours(Math.floor((totalSec % 86400) / 3600));
    setMinutes(Math.floor((totalSec % 3600) / 60));
  };

  const toggleLead = (min: number) => {
    setLeadMinutes((prev) =>
      prev.includes(min)
        ? prev.filter((item) => item !== min)
        : [...prev, min].sort((a, b) => b - a),
    );
  };

  const addCustomLead = () => {
    const val = Math.round(Number(customLeadInput));
    if (!Number.isFinite(val) || val < 1 || val > 10080) return;
    if (!leadMinutes.includes(val)) {
      setLeadMinutes((prev) => [...prev, val].sort((a, b) => b - a));
    }
    setCustomLeadInput('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('Введите название шаблона.');
      return;
    }

    let weeklySchedule: EventTemplate['weeklySchedule'];
    let defaultDurationSec = 3600;
    let finalRepeatMode: RepeatMode = 'none';
    let repeatIntervalSec = 0;

    if (mode === 'weekly') {
      if (weeklySlots.length === 0) {
        setError('Добавьте хотя бы один день недели и время запуска.');
        return;
      }
      weeklySchedule = {
        slots: normalizeWeeklySlots(weeklySlots),
        timezoneMode: weeklySourceTz === 'local' ? 'local' : 'server',
        sourceTimezone: weeklySourceTz,
      };
      defaultDurationSec = 24 * 3600;
      finalRepeatMode = 'weekly_schedule';
    } else {
      defaultDurationSec =
        Math.max(0, days) * 86400 +
        Math.max(0, hours) * 3600 +
        Math.max(0, minutes) * 60;
      if (defaultDurationSec < 60) {
        setError('Длительность шаблона должна быть не менее 1 минуты.');
        return;
      }
      finalRepeatMode = repeatMode === 'weekly_schedule' ? 'none' : repeatMode;
      repeatIntervalSec =
        finalRepeatMode === 'hourly'
          ? 3600
          : finalRepeatMode === 'daily'
            ? 86400
            : finalRepeatMode === 'weekly'
              ? 7 * 86400
              : finalRepeatMode === 'custom'
                ? Math.max(60, customRepeatHours * 3600)
                : 0;
    }

    const result: EventTemplate = {
      id: editingTemplate ? editingTemplate.id : createId('tpl'),
      ...(onlyThisServer ? { serverId: editingTemplate?.serverId ?? activeServerId } : {}),
      title: cleanTitle.slice(0, 80),
      category,
      defaultDurationSec,
      repeatMode: finalRepeatMode,
      repeatIntervalSec,
      weeklySchedule,
      leadAlertMinutes: [...leadMinutes].sort((a, b) => b - a),
      recommendedSound,
      description: description.trim().slice(0, 300),
    };

    onSave(result);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="template-modal-title"
    >
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-[#131820] border border-[#263141] rounded-lg shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#232C3A] shrink-0">
          <h2
            id="template-modal-title"
            className="text-lg font-display font-semibold text-[#F1F5F9]"
          >
            {editingTemplate ? 'Редактировать шаблон' : 'Новый шаблон'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#94A3B8] hover:text-[#F1F5F9] rounded-md hover:bg-[#1E2633] transition-colors"
            aria-label="Закрыть окно"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {error && (
            <div className="px-4 py-2.5 text-sm text-[#FCA5A5] bg-[#2B171A] border border-[#5B252B] rounded-md">
              {error}
            </div>
          )}

          <label className="flex items-center gap-2 text-xs text-[#CBD5E1] bg-[#0C0F14] border border-[#232C3A] rounded-md px-3 py-2 cursor-pointer">
            <input
              type="checkbox"
              checked={onlyThisServer}
              onChange={(e) => setOnlyThisServer(e.target.checked)}
              className="accent-[#D4A14A]"
            />
            <span>Привязать шаблон только к серверу «{activeServerName}»</span>
          </label>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-[#9BA6B8] mb-1.5">
                Название шаблона
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Например: Сбор на Антараса или Руна 7 дн."
                maxLength={80}
                className="w-full px-3.5 py-2 text-sm bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#9BA6B8] mb-1.5">
                Категория
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as TimerCategory)}
                className="w-full px-3 py-2 text-sm bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
              >
                {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#9BA6B8] mb-1.5">
              Описание
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Краткая заметка о событии, локации или предмете"
              maxLength={300}
              className="w-full px-3.5 py-2 text-sm bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A]"
            />
          </div>

          {/* Schedule Mode */}
          <div className="space-y-3.5 pt-3 border-t border-[#202936]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-[#9BA6B8]">
                Тип расписания
              </label>
              <div className="inline-flex p-0.5 bg-[#0C0F14] border border-[#232C3A] rounded-md">
                <button
                  type="button"
                  onClick={() => setMode('weekly')}
                  className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    mode === 'weekly'
                      ? 'bg-[#262016] text-[#E6B862]'
                      : 'text-[#8C98AB] hover:text-[#E6E9EF]'
                  }`}
                >
                  По дням недели
                </button>
                <button
                  type="button"
                  onClick={() => setMode('duration')}
                  className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    mode === 'duration'
                      ? 'bg-[#262016] text-[#E6B862]'
                      : 'text-[#8C98AB] hover:text-[#E6E9EF]'
                  }`}
                >
                  Длительность / интервал
                </button>
              </div>
            </div>

            {mode === 'weekly' ? (
              <div className="space-y-4 bg-[#0C0F14] border border-[#232C3A] rounded-md p-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-[#9BA6B8]">Дни недели</span>
                    <div className="flex items-center gap-3 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setBuilderDays([0, 1, 2, 3, 4, 5, 6])}
                        className="text-[#D4A14A] hover:underline"
                      >
                        Каждый день
                      </button>
                      <button
                        type="button"
                        onClick={() => setBuilderDays([1, 2, 3, 4, 5])}
                        className="text-[#9BA6B8] hover:text-[#F1F5F9]"
                      >
                        Будни
                      </button>
                      <button
                        type="button"
                        onClick={() => setBuilderDays([6, 0])}
                        className="text-[#9BA6B8] hover:text-[#F1F5F9]"
                      >
                        Выходные
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-7 gap-1.5">
                    {WEEKDAYS_MON_FIRST.map((day) => {
                      const active = builderDays.includes(day.value);
                      return (
                        <button
                          key={day.value}
                          type="button"
                          onClick={() => toggleBuilderDay(day.value)}
                          className={`py-2 text-xs font-medium rounded border transition-colors ${
                            active
                              ? 'bg-[#262016] border-[#D4A14A] text-[#E6B862]'
                              : 'bg-[#131820] border-[#252E3D] text-[#8C98AB] hover:text-[#F1F5F9]'
                          }`}
                        >
                          {day.short}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap items-end gap-2.5">
                  <div>
                    <label className="block text-[11px] text-[#7E8B9E] mb-1">
                      Точное время (24 ч)
                    </label>
                    <input
                      type="time"
                      value={builderTime}
                      onChange={(e) => setBuilderTime(e.target.value)}
                      className="px-3 py-1.5 text-sm font-mono tabular-nums bg-[#131820] border border-[#283344] rounded-md text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={addSlotsFromBuilder}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap shrink-0 h-[34px]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Добавить к расписанию</span>
                  </button>
                  {weeklySlots.length > 0 && (
                    <button
                      type="button"
                      onClick={replaceSlotsWithBuilder}
                      className="px-3 py-1.5 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#CBD5E1] rounded-md transition-colors whitespace-nowrap shrink-0 h-[34px]"
                    >
                      Заменить
                    </button>
                  )}
                </div>

                <div className="space-y-2 pt-2 border-t border-[#1D2532]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-[#9BA6B8]">
                      Запуски ({weeklySlots.length})
                    </span>
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-[#7E8B9E]">Пояс сервера:</span>
                      <select
                        value={weeklySourceTz}
                        onChange={(e) => setWeeklySourceTz(e.target.value)}
                        className="px-2 py-1 text-xs bg-[#131820] border border-[#283344] rounded text-[#E6E9EF] focus:outline-none focus:border-[#D4A14A]"
                      >
                        {SERVER_TIMEZONES.map((tz) => (
                          <option key={tz.value} value={tz.value}>
                            {tz.value === 'local'
                              ? `Локальное ПК (${getLocalTimezoneLabel()})`
                              : tz.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {weeklySlots.length === 0 ? (
                    <p className="text-xs text-[#6F7E94]">
                      Добавьте хотя бы один день и время запуска.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {weeklySlots.map((slot) => (
                        <span
                          key={`${slot.weekday}_${slot.time}`}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono tabular-nums bg-[#18202B] border border-[#2D3849] rounded text-[#F1F5F9]"
                        >
                          <span className="font-sans font-medium text-[#E6B862]">
                            {formatWeekdayShort(slot.weekday)}
                          </span>
                          <span>{slot.time}</span>
                          <button
                            type="button"
                            onClick={() => removeSlot(slot.weekday, slot.time)}
                            className="text-[#6F7E94] hover:text-[#F87171] ml-0.5"
                            aria-label={`Удалить ${formatWeekdayShort(slot.weekday)} ${slot.time}`}
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  {previewOccurrences.length > 0 && (
                    <div className="pt-1.5 text-xs text-[#8C98AB] space-y-1">
                      <div>
                        <span>Ближайшие ({getTimezoneShortLabel(settings.displayTimezone)} — мой пояс): </span>
                        <span className="text-[#CBD5E1] font-mono tabular-nums">
                          {previewOccurrences
                            .map((ms) => formatOccurrenceShortRu(ms, settings.displayTimezone))
                            .join(' · ')}
                        </span>
                      </div>
                      {areTimezonesDifferent(effectiveTzKey, settings.displayTimezone) && (
                        <div>
                          <span>Сервер ({getTimezoneShortLabel(effectiveTzKey)}): </span>
                          <span className="text-[#E6B862] font-mono tabular-nums">
                            {previewOccurrences
                              .map((ms) => formatOccurrenceShortRu(ms, effectiveTzKey))
                              .join(' · ')}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {DURATION_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => applyDurationPreset(p.seconds)}
                      className="px-2.5 py-1 text-xs font-mono tabular-nums bg-[#0C0F14] border border-[#232C3A] hover:border-[#D4A14A]/60 text-[#CBD5E1] rounded transition-colors whitespace-nowrap shrink-0"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <span className="block text-[11px] text-[#7E8B9E] mb-1">Дни</span>
                    <input
                      type="number"
                      min={0}
                      max={365}
                      value={days}
                      onChange={(e) => setDays(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9]"
                    />
                  </div>
                  <div>
                    <span className="block text-[11px] text-[#7E8B9E] mb-1">Часы</span>
                    <input
                      type="number"
                      min={0}
                      max={23}
                      value={hours}
                      onChange={(e) => setHours(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9]"
                    />
                  </div>
                  <div>
                    <span className="block text-[11px] text-[#7E8B9E] mb-1">Минуты</span>
                    <input
                      type="number"
                      min={0}
                      max={59}
                      value={minutes}
                      onChange={(e) => setMinutes(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9]"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <select
                    value={repeatMode}
                    onChange={(e) => setRepeatMode(e.target.value as RepeatMode)}
                    className="px-3 py-2 text-sm bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9]"
                  >
                    {Object.entries(REPEAT_LABELS)
                      .filter(([k]) => k !== 'weekly_schedule')
                      .map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                  </select>
                  {repeatMode === 'custom' && (
                    <div className="flex items-center gap-2 text-xs text-[#8C98AB]">
                      <span>Каждые</span>
                      <input
                        type="number"
                        min={1}
                        max={720}
                        value={customRepeatHours}
                        onChange={(e) =>
                          setCustomRepeatHours(Math.max(1, Number(e.target.value) || 1))
                        }
                        className="w-20 px-2.5 py-1 font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded text-[#F1F5F9]"
                      />
                      <span>ч</span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Lead Alerts & Sound */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-[#202936]">
            <div className="space-y-2">
              <label className="block text-xs font-medium text-[#9BA6B8]">
                Звуковой сигнал шаблона
              </label>
              <div className="flex gap-2">
                <select
                  value={recommendedSound}
                  onChange={(e) =>
                    setRecommendedSound(e.target.value as BuiltInSoundId)
                  }
                  className="flex-1 px-3 py-2 text-sm bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9]"
                >
                  {BUILT_IN_SOUNDS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() =>
                    void playSound(recommendedSound, settings.globalVolume)
                  }
                  className="px-3 py-2 bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#E6E9EF] rounded-md transition-colors shrink-0"
                  title="Прослушать сигнал"
                  aria-label="Прослушать сигнал"
                >
                  <Volume2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-[#9BA6B8]">
                Предварительные напоминания
              </label>
              <div className="flex flex-wrap gap-1.5">
                {LEAD_TIME_OPTIONS.map((opt) => {
                  const active = leadMinutes.includes(opt.minutes);
                  return (
                    <button
                      key={opt.minutes}
                      type="button"
                      onClick={() => toggleLead(opt.minutes)}
                      className={`px-2 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-[#262016] border-[#D4A14A]/70 text-[#E6B862]'
                          : 'bg-[#0C0F14] border-[#232C3A] text-[#94A3B8] hover:border-[#37455B]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="number"
                  min={1}
                  max={10080}
                  value={customLeadInput}
                  onChange={(e) => setCustomLeadInput(e.target.value)}
                  placeholder="Свои мин"
                  className="w-28 px-2.5 py-1 text-xs font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded text-[#F1F5F9]"
                />
                <button
                  type="button"
                  onClick={addCustomLead}
                  className="px-2.5 py-1 text-xs bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#E6E9EF] rounded"
                >
                  Добавить
                </button>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-[#232C3A]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-[#CBD5E1] hover:text-[#F1F5F9] bg-[#1A212C] hover:bg-[#232D3C] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              Отмена
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-sm font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              {editingTemplate ? 'Сохранить шаблон' : 'Создать шаблон'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
