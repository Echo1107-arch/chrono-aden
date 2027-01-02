import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Trash2, Volume2, X } from 'lucide-react';
import {
  BUILT_IN_SOUNDS,
  CATEGORY_LABELS,
  DURATION_PRESETS,
  LEAD_TIME_OPTIONS,
  REPEAT_LABELS,
} from '../constants';
import { createId, formatDateTimeLocal } from '../lib/format';
import {
  areTimezonesDifferent,
  buildSlotsFromDaysAndTimes,
  formatOccurrenceShortRu,
  formatWeekdayShort,
  getNextTopOfHourMs,
  getNextWeeklyOccurrenceMs,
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
  Character,
  CustomAudioMeta,
  RepeatMode,
  ServerProfile,
  TimerCategory,
  TimerItem,
  TimerScope,
  TimerSoundSetting,
  WeeklySlot,
} from '../types';

interface TimerModalProps {
  open: boolean;
  editingTimer: TimerItem | null;
  initialDraft?: Partial<TimerItem> | null;
  servers: ServerProfile[];
  activeServer: ServerProfile;
  characters: Character[];
  customSounds: CustomAudioMeta[];
  settings: AppSettings;
  onClose: () => void;
  onSave: (timer: TimerItem) => void;
}

type TimeMode = 'duration' | 'exact' | 'weekly';

export function TimerModal({
  open,
  editingTimer,
  initialDraft,
  servers,
  activeServer,
  characters,
  customSounds,
  settings,
  onClose,
  onSave,
}: TimerModalProps) {
  const [title, setTitle] = useState('');
  const [serverId, setServerId] = useState(activeServer.id);
  const [category, setCategory] = useState<TimerCategory>('event');
  const [scope, setScope] = useState<TimerScope>('single');
  const [selectedCharIds, setSelectedCharIds] = useState<string[]>([]);
  const [timeMode, setTimeMode] = useState<TimeMode>('duration');

  // Duration state
  const [days, setDays] = useState(0);
  const [hours, setHours] = useState(1);
  const [minutes, setMinutes] = useState(0);
  const [seconds, setSeconds] = useState(0);

  // Exact datetime state
  const [exactDateTime, setExactDateTime] = useState('');

  // Weekly schedule state
  const [weeklySlots, setWeeklySlots] = useState<WeeklySlot[]>([]);
  const [weeklySourceTz, setWeeklySourceTz] = useState<string>(activeServer.defaultTimezone);
  const [builderDays, setBuilderDays] = useState<number[]>([1, 3, 5]);
  const [builderTime, setBuilderTime] = useState('20:00');

  const targetServer = servers.find((s) => s.id === serverId) ?? activeServer;
  const serverCharacters = useMemo(
    () => characters.filter((c) => c.serverId === targetServer.id),
    [characters, targetServer.id],
  );

  const [repeatMode, setRepeatMode] = useState<RepeatMode>('none');
  const [customRepeatHours, setCustomRepeatHours] = useState(4);
  const [leadMinutes, setLeadMinutes] = useState<number[]>([60, 15, 5]);
  const [customLeadInput, setCustomLeadInput] = useState('');
  const [soundPreset, setSoundPreset] = useState<TimerSoundSetting>('inherit');
  const [alertEnabled, setAlertEnabled] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');

  const charactersRef = useRef(characters);
  charactersRef.current = characters;
  const serversRef = useRef(servers);
  serversRef.current = servers;
  const activeServerRef = useRef(activeServer);
  activeServerRef.current = activeServer;
  const editingTimerRef = useRef(editingTimer);
  editingTimerRef.current = editingTimer;
  const initialDraftRef = useRef(initialDraft);
  initialDraftRef.current = initialDraft;
  const defaultLeadMinutesRef = useRef(settings.defaultLeadMinutes);
  defaultLeadMinutesRef.current = settings.defaultLeadMinutes;
  const editingTimerId = editingTimer?.id ?? null;

  useEffect(() => {
    if (!open) return;
    setError('');
    setCustomLeadInput('');

    const currentEditingTimer = editingTimerRef.current;
    const source = currentEditingTimer ?? initialDraftRef.current;
    const initSrv =
      serversRef.current.find((s) => s.id === source?.serverId) ?? activeServerRef.current;
    const initChars = charactersRef.current.filter((c) => c.serverId === initSrv.id);
    setServerId(initSrv.id);

    if (source) {
      setTitle(source.title ?? '');
      setCategory(source.category ?? 'event');
      const fallbackScope: TimerScope =
        initChars.length === 0 ? 'global' : (source.scope ?? 'single');
      setScope(fallbackScope);
      if (source.characterIds && source.characterIds.length > 0) {
        setSelectedCharIds(
          source.characterIds.filter((id) => initChars.some((c) => c.id === id)),
        );
      } else if (fallbackScope === 'single' && initChars[0]) {
        setSelectedCharIds([initChars[0].id]);
      } else {
        setSelectedCharIds([]);
      }

      if (source.weeklySchedule && source.weeklySchedule.slots.length > 0) {
        setTimeMode('weekly');
        const cleaned = normalizeWeeklySlots(source.weeklySchedule.slots);
        setWeeklySlots(cleaned);
        setWeeklySourceTz(
          source.weeklySchedule.timezoneMode === 'local'
            ? 'local'
            : (source.weeklySchedule.sourceTimezone ?? initSrv.defaultTimezone),
        );
        setBuilderDays(Array.from(new Set(cleaned.map((s) => s.weekday))));
        setBuilderTime(cleaned[0]?.time ?? '20:00');
      } else if (currentEditingTimer) {
        setTimeMode('exact');
        setWeeklySlots([]);
        setWeeklySourceTz(initSrv.defaultTimezone);
        setBuilderDays([1, 3, 5]);
        setBuilderTime('20:00');
      } else if (source.alignToTopOfHour && source.repeatMode === 'hourly') {
        setTimeMode('exact');
        setWeeklySlots([]);
        setWeeklySourceTz(initSrv.defaultTimezone);
        setBuilderDays([1, 3, 5]);
        setBuilderTime('20:00');
      } else {
        setTimeMode('duration');
        setWeeklySlots([]);
        setWeeklySourceTz(initSrv.defaultTimezone);
        setBuilderDays([1, 3, 5]);
        setBuilderTime('20:00');
      }

      if (currentEditingTimer) {
        setExactDateTime(formatDateTimeLocal(currentEditingTimer.targetTimeMs));
        const remSec = Math.max(60, currentEditingTimer.durationSec || 3600);
        setDays(Math.floor(remSec / 86400));
        setHours(Math.floor((remSec % 86400) / 3600));
        setMinutes(Math.floor((remSec % 3600) / 60));
        setSeconds(remSec % 60);
      } else {
        const isTopOfHourDraft = Boolean(source.alignToTopOfHour && source.repeatMode === 'hourly');
        const nextTopMs = getNextTopOfHourMs(Date.now());
        const dur = isTopOfHourDraft
          ? Math.max(60, Math.round((nextTopMs - Date.now()) / 1000))
          : (source.durationSec ?? 3600);
        setDays(Math.floor(dur / 86400));
        setHours(Math.floor((dur % 86400) / 3600));
        setMinutes(Math.floor((dur % 3600) / 60));
        setSeconds(dur % 60);
        setExactDateTime(
          formatDateTimeLocal(isTopOfHourDraft ? nextTopMs : Date.now() + dur * 1000),
        );
      }

      setRepeatMode(source.repeatMode ?? 'none');
      setCustomRepeatHours(
        source.repeatIntervalSec ? Math.max(1, Math.round(source.repeatIntervalSec / 3600)) : 4,
      );
      setLeadMinutes(
        source.leadAlertMinutes && source.leadAlertMinutes.length > 0
          ? [...source.leadAlertMinutes]
          : [...defaultLeadMinutesRef.current],
      );
      setSoundPreset(source.soundPreset ?? 'inherit');
      setAlertEnabled(source.alertEnabled ?? true);
      setSoundEnabled(source.soundEnabled ?? true);
      setNotes(source.notes ?? '');
    } else {
      setTitle('');
      setCategory('event');
      setScope(initChars.length > 0 ? 'multi' : 'global');
      setSelectedCharIds(initChars.slice(0, 1).map((c) => c.id));
      setTimeMode('weekly');
      setDays(0);
      setHours(1);
      setMinutes(0);
      setSeconds(0);
      setExactDateTime(formatDateTimeLocal(Date.now() + 3600 * 1000));
      setWeeklySlots(buildSlotsFromDaysAndTimes([1, 3, 5], ['20:00']));
      setWeeklySourceTz(initSrv.defaultTimezone);
      setBuilderDays([1, 3, 5]);
      setBuilderTime('20:00');
      setRepeatMode('weekly_schedule');
      setCustomRepeatHours(4);
      setLeadMinutes([...defaultLeadMinutesRef.current]);
      setSoundPreset('inherit');
      setAlertEnabled(true);
      setSoundEnabled(true);
      setNotes('');
    }
  }, [open, editingTimerId, initialDraft]);

  const previewOccurrences = useMemo(() => {
    if (timeMode !== 'weekly' || weeklySlots.length === 0) return [];
    const tzMode = weeklySourceTz === 'local' ? 'local' : 'server';
    return getUpcomingWeeklyOccurrences(
      { slots: weeklySlots, timezoneMode: tzMode, sourceTimezone: weeklySourceTz },
      3,
      Date.now(),
      weeklySourceTz,
    );
  }, [timeMode, weeklySlots, weeklySourceTz]);

  if (!open) return null;

  const effectiveTzKey = weeklySourceTz;

  const applyDurationPreset = (totalSec: number) => {
    setTimeMode('duration');
    setDays(Math.floor(totalSec / 86400));
    setHours(Math.floor((totalSec % 86400) / 3600));
    setMinutes(Math.floor((totalSec % 3600) / 60));
    setSeconds(totalSec % 60);
  };

  const toggleCharacter = (id: string) => {
    if (scope === 'single') {
      setSelectedCharIds([id]);
      return;
    }
    setSelectedCharIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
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
    const added = builderDays.map((weekday) => ({ weekday, time }));
    setWeeklySlots((prev) => normalizeWeeklySlots([...prev, ...added]));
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

  const handlePreviewSound = () => {
    const soundToPlay =
      soundPreset === 'inherit'
        ? (characters.find((c) => selectedCharIds.includes(c.id))?.soundPreset ??
          settings.defaultSound)
        : soundPreset;
    void playSound(soundToPlay, settings.globalVolume, settings.defaultSound);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('Укажите название события или предмета.');
      return;
    }
    if (scope !== 'global' && serverCharacters.length > 0 && selectedCharIds.length === 0) {
      setError('Выберите хотя бы одного персонажа или переключите охват на «Все / Глобально».');
      return;
    }

    const now = Date.now();
    let targetTimeMs: number;
    let durationSec: number;
    let finalRepeatMode: RepeatMode = repeatMode;
    let finalWeeklySchedule: TimerItem['weeklySchedule'];

    if (timeMode === 'weekly') {
      if (weeklySlots.length === 0) {
        setError('Добавьте хотя бы один день недели и время запуска.');
        return;
      }
      const cleaned = normalizeWeeklySlots(weeklySlots);
      const existingSchedule = editingTimer?.weeklySchedule ?? initialDraft?.weeklySchedule;
      finalWeeklySchedule = {
        slots: cleaned,
        timezoneMode: weeklySourceTz === 'local' ? 'local' : 'server',
        sourceTimezone: weeklySourceTz,
        ...(existingSchedule?.intervalWeeks && existingSchedule.intervalWeeks > 1
          ? { intervalWeeks: existingSchedule.intervalWeeks }
          : {}),
        ...(existingSchedule?.anchorDate ? { anchorDate: existingSchedule.anchorDate } : {}),
        ...(existingSchedule?.skipRanges && existingSchedule.skipRanges.length > 0
          ? { skipRanges: existingSchedule.skipRanges.map((r) => ({ ...r })) }
          : {}),
      };
      const nextMs = getNextWeeklyOccurrenceMs(
        finalWeeklySchedule,
        now,
        weeklySourceTz,
      );
      if (nextMs === null) {
        setError('Не удалось вычислить ближайший запуск по расписанию.');
        return;
      }
      targetTimeMs = nextMs;
      durationSec = Math.max(60, Math.round((nextMs - now) / 1000));
      finalRepeatMode = 'weekly_schedule';
    } else if (timeMode === 'duration') {
      durationSec =
        Math.max(0, days) * 86400 +
        Math.max(0, hours) * 3600 +
        Math.max(0, minutes) * 60 +
        Math.max(0, seconds);
      if (durationSec < 5) {
        setError('Длительность должна быть не менее 5 секунд.');
        return;
      }
      targetTimeMs = now + durationSec * 1000;
      if (finalRepeatMode === 'weekly_schedule') finalRepeatMode = 'none';
    } else {
      const parsedMs = new Date(exactDateTime).getTime();
      if (!Number.isFinite(parsedMs)) {
        setError('Укажите корректную дату и время.');
        return;
      }
      targetTimeMs = parsedMs;
      durationSec = Math.max(60, Math.round((parsedMs - now) / 1000));
      if (finalRepeatMode === 'weekly_schedule') finalRepeatMode = 'none';
    }

    const repeatIntervalSec =
      finalRepeatMode === 'hourly'
        ? 3600
        : finalRepeatMode === 'daily'
          ? 86400
          : finalRepeatMode === 'weekly'
            ? 7 * 86400
            : finalRepeatMode === 'custom'
              ? Math.max(60, customRepeatHours * 3600)
              : 0;

    const result: TimerItem = {
      id: editingTimer ? editingTimer.id : createId('tmr'),
      serverId: targetServer.id,
      title: cleanTitle.slice(0, 80),
      category,
      scope: serverCharacters.length === 0 ? 'global' : scope,
      characterIds:
        scope === 'global'
          ? []
          : selectedCharIds.filter((id) => serverCharacters.some((c) => c.id === id)),
      targetTimeMs,
      durationSec:
        editingTimer && timeMode === 'exact'
          ? Math.max(editingTimer.durationSec, durationSec)
          : durationSec,
      repeatMode: finalRepeatMode,
      repeatIntervalSec,
      ...(finalRepeatMode === 'hourly' && (editingTimer?.alignToTopOfHour || initialDraft?.alignToTopOfHour)
        ? { alignToTopOfHour: true }
        : {}),
      weeklySchedule: finalWeeklySchedule,
      leadAlertMinutes: [...leadMinutes].sort((a, b) => b - a),
      soundPreset,
      alertEnabled,
      soundEnabled,
      status: 'active',
      pausedRemainingSec: 0,
      notes: notes.trim().slice(0, 300),
      createdAtMs: editingTimer ? editingTimer.createdAtMs : now,
    };

    onSave(result);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="timer-modal-title"
    >
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-[#131820] border border-[#263141] rounded-lg shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#232C3A] shrink-0">
          <h2 id="timer-modal-title" className="text-lg font-display font-semibold text-[#F1F5F9]">
            {editingTimer ? 'Редактировать таймер' : 'Новый таймер'}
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

          {/* Title & Category */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-[#9BA6B8] mb-1.5">
                Название события или предмета
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Например: Осада Адена, Олимпиада или Руна Опыта"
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
                {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {servers.length > 1 && (
            <div>
              <label className="block text-xs font-medium text-[#9BA6B8] mb-1.5">
                Сервер события
              </label>
              <select
                value={targetServer.id}
                onChange={(e) => {
                  const nextSrv = servers.find((s) => s.id === e.target.value);
                  if (!nextSrv) return;
                  setServerId(nextSrv.id);
                  const nextChars = characters.filter((c) => c.serverId === nextSrv.id);
                  setSelectedCharIds((prev) =>
                    prev.filter((id) => nextChars.some((c) => c.id === id)),
                  );
                  if (nextChars.length === 0) setScope('global');
                }}
                className="w-full px-3 py-2 text-sm bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
              >
                {servers.map((srv) => (
                  <option key={srv.id} value={srv.id}>
                    {srv.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Scope & Multi-Character Selection */}
          <div className="space-y-3 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-[#9BA6B8]">
                Назначение персонажам ({targetServer.name})
              </label>
              <div className="inline-flex p-0.5 bg-[#0C0F14] border border-[#232C3A] rounded-md">
                {(
                  [
                    { id: 'single', label: 'Один' },
                    { id: 'multi', label: 'Несколько' },
                    { id: 'global', label: 'Все / Глобально' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setScope(item.id);
                      if (item.id === 'single' && selectedCharIds.length > 1) {
                        setSelectedCharIds([selectedCharIds[0]]);
                      }
                      if (item.id === 'multi' && selectedCharIds.length === 0) {
                        setSelectedCharIds(serverCharacters.map((c) => c.id));
                      }
                    }}
                    className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                      scope === item.id
                        ? 'bg-[#262016] text-[#E6B862]'
                        : 'text-[#8C98AB] hover:text-[#E6E9EF]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {scope !== 'global' && serverCharacters.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-2">
                  {serverCharacters.map((ch) => {
                    const checked = selectedCharIds.includes(ch.id);
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => toggleCharacter(ch.id)}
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
                        {ch.muted && <span className="text-[#64748B]">(без звука)</span>}
                      </button>
                    );
                  })}
                </div>
                {scope === 'multi' && serverCharacters.length > 1 && (
                  <div className="flex items-center gap-3 text-xs">
                    <button
                      type="button"
                      onClick={() => setSelectedCharIds(serverCharacters.map((c) => c.id))}
                      className="text-[#D4A14A] hover:underline"
                    >
                      Выбрать всех
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedCharIds([])}
                      className="text-[#8C98AB] hover:text-[#E6E9EF]"
                    >
                      Снять выбор
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Time Mode Switcher (3 modes: Weekly Schedule / Duration / Exact Date) */}
          <div className="space-y-3.5 pt-3 border-t border-[#202936]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-[#9BA6B8]">
                Режим расчёта времени
              </label>
              <div className="inline-flex flex-wrap p-0.5 bg-[#0C0F14] border border-[#232C3A] rounded-md">
                <button
                  type="button"
                  onClick={() => {
                    setTimeMode('weekly');
                    setRepeatMode('weekly_schedule');
                  }}
                  className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    timeMode === 'weekly'
                      ? 'bg-[#262016] text-[#E6B862]'
                      : 'text-[#8C98AB] hover:text-[#E6E9EF]'
                  }`}
                >
                  По дням недели
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTimeMode('duration');
                    if (repeatMode === 'weekly_schedule') setRepeatMode('none');
                  }}
                  className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    timeMode === 'duration'
                      ? 'bg-[#262016] text-[#E6B862]'
                      : 'text-[#8C98AB] hover:text-[#E6E9EF]'
                  }`}
                >
                  Через длительность
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTimeMode('exact');
                    if (repeatMode === 'weekly_schedule') setRepeatMode('none');
                  }}
                  className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    timeMode === 'exact'
                      ? 'bg-[#262016] text-[#E6B862]'
                      : 'text-[#8C98AB] hover:text-[#E6E9EF]'
                  }`}
                >
                  Точная дата
                </button>
              </div>
            </div>

            {timeMode === 'weekly' && (
              <div className="space-y-4 bg-[#0C0F14] border border-[#232C3A] rounded-md p-4">
                {/* Quick day selection */}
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
                          title={day.full}
                        >
                          {day.short}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Exact Hour & Minute Builder */}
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

                {/* Configured Weekly Slots */}
                <div className="space-y-2 pt-2 border-t border-[#1D2532]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-[#9BA6B8]">
                      Настроенные запуски ({weeklySlots.length})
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
                      Выберите дни недели, укажите время и нажмите «Добавить к расписанию».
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
                    <div className="pt-2 text-xs text-[#8C98AB] space-y-1">
                      <div>
                        <span>Ближайшие запуски ({getTimezoneShortLabel(settings.displayTimezone)} — мой пояс): </span>
                        <span className="text-[#CBD5E1] font-mono tabular-nums">
                          {previewOccurrences
                            .map((ms) => formatOccurrenceShortRu(ms, settings.displayTimezone))
                            .join(' · ')}
                        </span>
                      </div>
                      {areTimezonesDifferent(effectiveTzKey, settings.displayTimezone) && (
                        <div>
                          <span>По времени сервера ({getTimezoneShortLabel(effectiveTzKey)}): </span>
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
            )}

            {timeMode === 'duration' && (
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
                <div className="grid grid-cols-4 gap-3">
                  <div>
                    <span className="block text-[11px] text-[#7E8B9E] mb-1">Дни</span>
                    <input
                      type="number"
                      min={0}
                      max={365}
                      value={days}
                      onChange={(e) => setDays(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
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
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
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
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
                    />
                  </div>
                  <div>
                    <span className="block text-[11px] text-[#7E8B9E] mb-1">Секунды</span>
                    <input
                      type="number"
                      min={0}
                      max={59}
                      value={seconds}
                      onChange={(e) => setSeconds(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
                    />
                  </div>
                </div>
              </div>
            )}

            {timeMode === 'exact' && (
              <div>
                <input
                  type="datetime-local"
                  value={exactDateTime}
                  onChange={(e) => setExactDateTime(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
                />
              </div>
            )}
          </div>

          {/* Repeat (for non-weekly modes) & Sound */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-[#202936]">
            {timeMode !== 'weekly' ? (
              <div>
                <label className="block text-xs font-medium text-[#9BA6B8] mb-1.5">
                  Повтор после срабатывания
                </label>
                <select
                  value={repeatMode}
                  onChange={(e) => {
                    const next = e.target.value as RepeatMode;
                    setRepeatMode(next);
                    if (next === 'weekly_schedule') setTimeMode('weekly');
                  }}
                  className="w-full px-3 py-2 text-sm bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
                >
                  {Object.entries(REPEAT_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
                {repeatMode === 'custom' && (
                  <div className="mt-2 flex items-center gap-2">
                    <span className="text-xs text-[#8C98AB]">Каждые</span>
                    <input
                      type="number"
                      min={1}
                      max={720}
                      value={customRepeatHours}
                      onChange={(e) =>
                        setCustomRepeatHours(Math.max(1, Number(e.target.value) || 1))
                      }
                      className="w-20 px-2.5 py-1 text-xs font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded text-[#F1F5F9]"
                    />
                    <span className="text-xs text-[#8C98AB]">ч</span>
                  </div>
                )}
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-[#9BA6B8] mb-1.5">
                  Повтор
                </label>
                <div className="px-3 py-2 text-sm bg-[#0C0F14] border border-[#232C3A] rounded-md text-[#CBD5E1]">
                  Автоперенос на следующий день и час
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-[#9BA6B8] mb-1.5">
                Звуковой сигнал
              </label>
              <div className="flex gap-2">
                <select
                  value={soundPreset}
                  onChange={(e) => setSoundPreset(e.target.value as TimerSoundSetting)}
                  className="flex-1 min-w-0 px-3 py-2 text-sm bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
                >
                  <option value="inherit">Как у персонажа</option>
                  <optgroup label="Встроенные сигналы">
                    {BUILT_IN_SOUNDS.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </optgroup>
                  {customSounds.length > 0 && (
                    <optgroup label="Мои локальные файлы">
                      {customSounds.map((s) => (
                        <option key={s.id} value={`custom:${s.id}`}>
                          {s.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                <button
                  type="button"
                  onClick={handlePreviewSound}
                  className="px-3 py-2 bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#E6E9EF] rounded-md transition-colors shrink-0"
                  title="Прослушать сигнал"
                  aria-label="Прослушать сигнал"
                >
                  <Volume2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Lead Alert Minutes */}
          <div className="space-y-2.5 pt-2 border-t border-[#202936]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-[#9BA6B8]">
                Предварительные напоминания
              </label>
              <div className="flex flex-wrap items-center gap-4">
                <label
                  className="flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer"
                  title="Показывать всплывающие уведомления в приложении, оверлей поверх игры и Push"
                >
                  <input
                    type="checkbox"
                    checked={alertEnabled}
                    onChange={(e) => setAlertEnabled(e.target.checked)}
                    className="accent-[#D4A14A]"
                  />
                  <span>Всплывающие уведомления</span>
                </label>
                <label
                  className={`flex items-center gap-2 text-xs cursor-pointer ${
                    alertEnabled ? 'text-[#CBD5E1]' : 'text-[#64748B]'
                  }`}
                  title="Воспроизводить звуковой сигнал при срабатывании (можно выключить и оставить только всплывающее уведомление)"
                >
                  <input
                    type="checkbox"
                    checked={soundEnabled}
                    disabled={!alertEnabled}
                    onChange={(e) => setSoundEnabled(e.target.checked)}
                    className="accent-[#D4A14A]"
                  />
                  <span>Звук события</span>
                </label>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {LEAD_TIME_OPTIONS.map((opt) => {
                const active = leadMinutes.includes(opt.minutes);
                return (
                  <button
                    key={opt.minutes}
                    type="button"
                    onClick={() => toggleLead(opt.minutes)}
                    className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[#262016] border-[#D4A14A]/70 text-[#E6B862]'
                        : 'bg-[#0C0F14] border-[#232C3A] text-[#94A3B8] hover:border-[#37455B]'
                    }`}
                  >
                    За {opt.label}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={10080}
                value={customLeadInput}
                onChange={(e) => setCustomLeadInput(e.target.value)}
                placeholder="Свои минуты (например, 10)"
                className="w-56 px-3 py-1.5 text-xs font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A]"
              />
              <button
                type="button"
                onClick={addCustomLead}
                className="px-3 py-1.5 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#E6E9EF] rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                Добавить
              </button>
            </div>
            {leadMinutes.length > 0 && (
              <p className="text-xs text-[#7E8B9E]">
                Активные: {leadMinutes.map((m) => `${m} мин`).join(' · ')}
              </p>
            )}
          </div>

          {/* Notes */}
          <div>
            <label className="block text-xs font-medium text-[#9BA6B8] mb-1.5">
              Заметка
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Локация, НПС, состав пати или напоминание"
              maxLength={300}
              className="w-full px-3.5 py-2 text-sm bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A]"
            />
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
              {editingTimer ? 'Сохранить изменения' : 'Создать таймер'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
