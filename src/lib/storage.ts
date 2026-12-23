import { ARCANEWORLD_EVENT_TEMPLATES, EVENT_TEMPLATES } from '../constants';
import type {
  AppDataState,
  AppSettings,
  Character,
  EventTemplate,
  TimerItem,
  WeeklySchedule,
} from '../types';
import { createId } from './format';
import type { ExportedCustomAudio } from './customAudioDb';
import { getNextWeeklyOccurrenceMs, normalizeWeeklySlots } from './schedule';

const STORAGE_KEY = 'aden_chronometer_v1';
export const CURRENT_DATA_VERSION = 1;

export const DEFAULT_SETTINGS: AppSettings = {
  globalVolume: 75,
  globalMuted: false,
  defaultSound: 'chime',
  defaultLeadMinutes: [60, 15, 5],
  queueCharacterSounds: true,
  browserNotifications: false,
  quietHoursEnabled: false,
  quietHoursStart: '01:00',
  quietHoursEnd: '08:00',
  repeatExpiredAlert: false,
  alertRepeatSec: 60,
  serverTimezone: 'utc+3',
  displayTimezone: 'local',
};

export function createStarterData(): AppDataState {
  const now = Date.now();
  const min = 60 * 1000;
  const hour = 60 * min;
  const day = 24 * hour;

  const valkyrie: Character = {
    id: 'char_valkyrie',
    name: 'Валькирия',
    server: 'Cadmus',
    charClass: 'Рыцарь Феникса',
    level: 85,
    colorHex: '#D4A14A',
    crest: 'warrior',
    soundPreset: 'horn',
    volume: 85,
    muted: false,
    premiumAccount: { active: true, expiresAtMs: now + 12 * day + 6 * hour },
    kingRune: { active: true, expiresAtMs: now + 18 * hour + 30 * min },
    notes: 'Основа, танк для осад и эпиков',
    createdAtMs: now - 3 * day,
  };

  const lumen: Character = {
    id: 'char_lumen',
    name: 'Люмен',
    server: 'Cadmus',
    charClass: 'Архимаг',
    level: 84,
    colorHex: '#5B8DEF',
    crest: 'mage',
    soundPreset: 'crystal',
    volume: 75,
    muted: false,
    premiumAccount: { active: true, expiresAtMs: now + 2 * day + 4 * hour },
    kingRune: { active: true, expiresAtMs: now + 45 * min },
    notes: 'Окно баффа и фарма инстансов',
    createdAtMs: now - 2 * day,
  };

  const eiri: Character = {
    id: 'char_eiri',
    name: 'Эйри',
    server: 'Elcardia',
    charClass: 'Снайпер',
    level: 82,
    colorHex: '#38B28B',
    crest: 'archer',
    soundPreset: 'harp',
    volume: 70,
    muted: false,
    premiumAccount: { active: false, expiresAtMs: null },
    kingRune: { active: false, expiresAtMs: null },
    notes: 'Твин для сборов и ежедневных заданий',
    createdAtMs: now - day,
  };

  const awIds = [
    'aw-epic-zone-open',
    'aw-boss-orfen-ramona',
    'aw-boss-chaos-aq',
    'aw-boss-baium',
    'aw-pvp-ctp',
    'aw-pvp-clash',
    'aw-pvp-throne',
    'aw-fort-capture-eu',
    'aw-catacombs',
    'aw-lilith-anakim',
    'aw-snowball-alpaca',
  ];

  const awTimers: TimerItem[] = ARCANEWORLD_EVENT_TEMPLATES.filter((t) =>
    awIds.includes(t.id),
  ).map((tpl) => {
    const nextMs =
      getNextWeeklyOccurrenceMs(
        tpl.weeklySchedule,
        now,
        DEFAULT_SETTINGS.serverTimezone,
      ) ?? now + tpl.defaultDurationSec * 1000;
    return {
      id: `tmr_${tpl.id}`,
      title: tpl.title,
      category: tpl.category,
      scope: 'global',
      characterIds: [],
      targetTimeMs: nextMs,
      durationSec: Math.max(60, Math.round((nextMs - now) / 1000)),
      repeatMode: tpl.repeatMode,
      repeatIntervalSec: tpl.repeatIntervalSec,
      weeklySchedule: tpl.weeklySchedule
        ? {
            slots: [...tpl.weeklySchedule.slots],
            timezoneMode: 'server',
            sourceTimezone: tpl.weeklySchedule.sourceTimezone ?? 'utc+3',
          }
        : undefined,
      leadAlertMinutes: [...tpl.leadAlertMinutes],
      soundPreset: tpl.recommendedSound,
      alertEnabled: true,
      status: 'active',
      pausedRemainingSec: 0,
      notes: tpl.description,
      createdAtMs: now - hour,
    };
  });

  const timers: TimerItem[] = [
    {
      id: 'tmr_agathion',
      title: 'Браслет Агатиона (временный)',
      category: 'item',
      scope: 'single',
      characterIds: [valkyrie.id],
      targetTimeMs: now + 4 * min + 35 * 1000,
      durationSec: 2 * 3600,
      repeatMode: 'none',
      repeatIntervalSec: 0,
      leadAlertMinutes: [15, 5, 1],
      soundPreset: 'alarm',
      alertEnabled: true,
      status: 'active',
      pausedRemainingSec: 0,
      notes: 'Успеть продлить или снять перед сменой локации',
      createdAtMs: now - 115 * min,
    },
    {
      id: 'tmr_rune7d',
      title: 'Руна Опыта / SP (7 дн.)',
      category: 'item',
      scope: 'multi',
      characterIds: [lumen.id, eiri.id],
      targetTimeMs: now + 2 * day + 14 * hour,
      durationSec: 7 * 86400,
      repeatMode: 'none',
      repeatIntervalSec: 0,
      leadAlertMinutes: [1440, 180, 60],
      soundPreset: 'inherit',
      alertEnabled: true,
      status: 'active',
      pausedRemainingSec: 0,
      notes: 'Проверить остаток на обоих персонажах',
      createdAtMs: now - 4 * day,
    },
    ...awTimers,
  ];

  return {
    version: CURRENT_DATA_VERSION,
    characters: [valkyrie, lumen, eiri],
    timers,
    templates: cloneDefaultTemplates(),
    settings: { ...DEFAULT_SETTINGS },
    alertLogs: [],
    firedAlerts: {},
  };
}

export function cloneDefaultTemplates(): EventTemplate[] {
  return EVENT_TEMPLATES.map((tpl) => ({
    ...tpl,
    leadAlertMinutes: [...tpl.leadAlertMinutes],
    weeklySchedule: tpl.weeklySchedule
      ? {
          slots: tpl.weeklySchedule.slots.map((s) => ({ ...s })),
          timezoneMode: tpl.weeklySchedule.timezoneMode,
          ...(tpl.weeklySchedule.sourceTimezone
            ? { sourceTimezone: tpl.weeklySchedule.sourceTimezone }
            : {}),
        }
      : undefined,
  }));
}

export function createEmptyData(): AppDataState {
  return {
    version: CURRENT_DATA_VERSION,
    characters: [],
    timers: [],
    templates: cloneDefaultTemplates(),
    settings: { ...DEFAULT_SETTINGS },
    alertLogs: [],
    firedAlerts: {},
  };
}

export function loadLocalData(): AppDataState {
  if (typeof window === 'undefined') return createStarterData();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const starter = createStarterData();
      saveLocalData(starter);
      return starter;
    }
    const parsed = JSON.parse(raw) as Partial<AppDataState>;
    if (!parsed || typeof parsed !== 'object') {
      return createStarterData();
    }
    return sanitizeState(parsed);
  } catch {
    return createStarterData();
  }
}

export function isDesktopApp(): boolean {
  return typeof window !== 'undefined' && Boolean(window.adenDesktop?.isDesktop);
}

export async function loadDesktopDataIfAvailable(): Promise<AppDataState | null> {
  if (!isDesktopApp() || !window.adenDesktop) return null;
  try {
    const raw = await window.adenDesktop.loadState();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AppDataState>;
    if (!parsed || typeof parsed !== 'object') return null;
    return sanitizeState(parsed);
  } catch {
    return null;
  }
}

export function saveLocalData(state: AppDataState, syncDesktop = true): void {
  if (typeof window === 'undefined') return;
  try {
    // Keep firedAlerts map compact (last 400 keys)
    const entries = Object.entries(state.firedAlerts);
    const trimmedFired =
      entries.length > 400
        ? Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, 400))
        : state.firedAlerts;

    const toStore: AppDataState = {
      ...state,
      alertLogs: state.alertLogs.slice(0, 100),
      firedAlerts: trimmedFired,
    };
    const serialized = JSON.stringify(toStore);
    window.localStorage.setItem(STORAGE_KEY, serialized);
    if (syncDesktop && window.adenDesktop?.isDesktop) {
      void window.adenDesktop.saveState(serialized);
    }
  } catch {
    // Ignore storage quota errors gracefully
  }
}

function sanitizeState(raw: Partial<AppDataState>): AppDataState {
  const settings: AppSettings = {
    globalVolume:
      typeof raw.settings?.globalVolume === 'number'
        ? Math.max(0, Math.min(100, raw.settings.globalVolume))
        : DEFAULT_SETTINGS.globalVolume,
    globalMuted: Boolean(raw.settings?.globalMuted),
    defaultSound: raw.settings?.defaultSound || DEFAULT_SETTINGS.defaultSound,
    defaultLeadMinutes: Array.isArray(raw.settings?.defaultLeadMinutes)
      ? raw.settings.defaultLeadMinutes.filter((n) => typeof n === 'number' && n > 0).slice(0, 8)
      : [...DEFAULT_SETTINGS.defaultLeadMinutes],
    queueCharacterSounds:
      typeof raw.settings?.queueCharacterSounds === 'boolean'
        ? raw.settings.queueCharacterSounds
        : DEFAULT_SETTINGS.queueCharacterSounds,
    browserNotifications: Boolean(raw.settings?.browserNotifications),
    quietHoursEnabled: Boolean(raw.settings?.quietHoursEnabled),
    quietHoursStart:
      typeof raw.settings?.quietHoursStart === 'string'
        ? raw.settings.quietHoursStart
        : DEFAULT_SETTINGS.quietHoursStart,
    quietHoursEnd:
      typeof raw.settings?.quietHoursEnd === 'string'
        ? raw.settings.quietHoursEnd
        : DEFAULT_SETTINGS.quietHoursEnd,
    repeatExpiredAlert: Boolean(raw.settings?.repeatExpiredAlert),
    alertRepeatSec:
      typeof raw.settings?.alertRepeatSec === 'number'
        ? Math.max(15, Math.min(3600, raw.settings.alertRepeatSec))
        : DEFAULT_SETTINGS.alertRepeatSec,
    serverTimezone:
      typeof raw.settings?.serverTimezone === 'string' && raw.settings.serverTimezone
        ? raw.settings.serverTimezone
        : DEFAULT_SETTINGS.serverTimezone,
    displayTimezone:
      typeof raw.settings?.displayTimezone === 'string' && raw.settings.displayTimezone
        ? raw.settings.displayTimezone
        : DEFAULT_SETTINGS.displayTimezone,
  };

  const characters: Character[] = Array.isArray(raw.characters)
    ? raw.characters
        .filter((c): c is Character => Boolean(c && typeof c.name === 'string'))
        .map((c) => ({
          id: typeof c.id === 'string' && c.id ? c.id : createId('char'),
          name: c.name.trim().slice(0, 40),
          server: typeof c.server === 'string' ? c.server.trim().slice(0, 40) : '',
          charClass: typeof c.charClass === 'string' ? c.charClass.trim().slice(0, 40) : '',
          level: typeof c.level === 'number' ? Math.max(1, Math.min(140, Math.round(c.level))) : 80,
          colorHex:
            typeof c.colorHex === 'string' && /^#[0-9A-Fa-f]{6}$/.test(c.colorHex)
              ? c.colorHex
              : '#D4A14A',
          crest: c.crest === 'warrior' || c.crest === 'mage' || c.crest === 'archer' ? c.crest : 'monogram',
          soundPreset: typeof c.soundPreset === 'string' ? c.soundPreset : 'chime',
          volume: typeof c.volume === 'number' ? Math.max(0, Math.min(100, c.volume)) : 80,
          muted: Boolean(c.muted),
          premiumAccount:
            c.premiumAccount && typeof c.premiumAccount === 'object'
              ? {
                  active: Boolean(c.premiumAccount.active),
                  expiresAtMs:
                    typeof c.premiumAccount.expiresAtMs === 'number' &&
                    Number.isFinite(c.premiumAccount.expiresAtMs)
                      ? c.premiumAccount.expiresAtMs
                      : null,
                }
              : { active: false, expiresAtMs: null },
          kingRune:
            c.kingRune && typeof c.kingRune === 'object'
              ? {
                  active: Boolean(c.kingRune.active),
                  expiresAtMs:
                    typeof c.kingRune.expiresAtMs === 'number' &&
                    Number.isFinite(c.kingRune.expiresAtMs)
                      ? c.kingRune.expiresAtMs
                      : null,
                }
              : { active: false, expiresAtMs: null },
          notes: typeof c.notes === 'string' ? c.notes.slice(0, 300) : '',
          createdAtMs: typeof c.createdAtMs === 'number' ? c.createdAtMs : Date.now(),
        }))
    : [];

  const validCharIds = new Set(characters.map((c) => c.id));

  const timers: TimerItem[] = Array.isArray(raw.timers)
    ? raw.timers
        .filter((t): t is TimerItem => Boolean(t && typeof t.title === 'string'))
        .map((t) => {
          let weeklySchedule: WeeklySchedule | undefined;
          if (t.weeklySchedule && Array.isArray(t.weeklySchedule.slots)) {
            const cleaned = normalizeWeeklySlots(t.weeklySchedule.slots);
            if (cleaned.length > 0) {
              const tzMode = t.weeklySchedule.timezoneMode === 'local' ? 'local' : 'server';
              const isArcaneOrDaily =
                (typeof t.id === 'string' &&
                  (t.id.startsWith('tmr_aw-') || t.id.startsWith('aw-'))) ||
                (typeof t.notes === 'string' &&
                  (t.notes.includes('ArcaneWorld') || t.notes.includes('GMT+3')));
              const sourceTz =
                tzMode === 'local'
                  ? 'local'
                  : typeof t.weeklySchedule.sourceTimezone === 'string' &&
                      t.weeklySchedule.sourceTimezone
                    ? t.weeklySchedule.sourceTimezone
                    : isArcaneOrDaily
                      ? 'utc+3'
                      : settings.serverTimezone;
              weeklySchedule = {
                slots: cleaned,
                timezoneMode: tzMode,
                sourceTimezone: sourceTz,
              };
            }
          }
          const weeklyRepeat = t.repeatMode === 'weekly_schedule' && weeklySchedule;
          const baseTarget =
            typeof t.targetTimeMs === 'number'
              ? t.targetTimeMs
              : Date.now() + 3600 * 1000;
          const recalculatedTarget =
            weeklyRepeat && t.status !== 'paused'
              ? (getNextWeeklyOccurrenceMs(
                  weeklySchedule,
                  Date.now(),
                  settings.serverTimezone,
                ) ?? baseTarget)
              : baseTarget;

          return {
            id: typeof t.id === 'string' && t.id ? t.id : createId('tmr'),
            title: t.title.trim().slice(0, 80),
            category: t.category || 'event',
            scope: t.scope === 'single' || t.scope === 'multi' || t.scope === 'global' ? t.scope : 'global',
            characterIds: Array.isArray(t.characterIds)
              ? t.characterIds.filter((id) => typeof id === 'string' && validCharIds.has(id))
              : [],
            targetTimeMs: recalculatedTarget,
            durationSec: typeof t.durationSec === 'number' ? Math.max(0, t.durationSec) : 3600,
            repeatMode: t.repeatMode || 'none',
            repeatIntervalSec: typeof t.repeatIntervalSec === 'number' ? Math.max(0, t.repeatIntervalSec) : 0,
            weeklySchedule,
            leadAlertMinutes: Array.isArray(t.leadAlertMinutes)
              ? t.leadAlertMinutes.filter((m) => typeof m === 'number' && m > 0).slice(0, 10)
              : [],
            soundPreset: typeof t.soundPreset === 'string' ? t.soundPreset : 'inherit',
            alertEnabled: typeof t.alertEnabled === 'boolean' ? t.alertEnabled : true,
            status: t.status === 'paused' || t.status === 'completed' ? t.status : 'active',
            pausedRemainingSec: typeof t.pausedRemainingSec === 'number' ? Math.max(0, t.pausedRemainingSec) : 0,
            notes: typeof t.notes === 'string' ? t.notes.slice(0, 300) : '',
            createdAtMs: typeof t.createdAtMs === 'number' ? t.createdAtMs : Date.now(),
          };
        })
    : [];

  const templates: EventTemplate[] = Array.isArray(raw.templates)
    ? raw.templates
        .filter((tpl): tpl is EventTemplate =>
          Boolean(tpl && typeof tpl.title === 'string'),
        )
        .map((tpl) => {
          let weeklySchedule: WeeklySchedule | undefined;
          if (tpl.weeklySchedule && Array.isArray(tpl.weeklySchedule.slots)) {
            const cleaned = normalizeWeeklySlots(tpl.weeklySchedule.slots);
            if (cleaned.length > 0) {
              const tzMode = tpl.weeklySchedule.timezoneMode === 'local' ? 'local' : 'server';
              const isArcaneOrDaily =
                (typeof tpl.id === 'string' &&
                  (tpl.id.startsWith('aw-') || tpl.id === 'tpl-daily-reset')) ||
                (typeof tpl.description === 'string' &&
                  (tpl.description.includes('ArcaneWorld') || tpl.description.includes('GMT+3')));
              const sourceTz =
                tzMode === 'local'
                  ? 'local'
                  : typeof tpl.weeklySchedule.sourceTimezone === 'string' &&
                      tpl.weeklySchedule.sourceTimezone
                    ? tpl.weeklySchedule.sourceTimezone
                    : isArcaneOrDaily
                      ? 'utc+3'
                      : settings.serverTimezone;
              weeklySchedule = {
                slots: cleaned,
                timezoneMode: tzMode,
                sourceTimezone: sourceTz,
              };
            }
          }
          return {
            id: typeof tpl.id === 'string' && tpl.id ? tpl.id : createId('tpl'),
            title: tpl.title.trim().slice(0, 80),
            category: tpl.category || 'event',
            defaultDurationSec:
              typeof tpl.defaultDurationSec === 'number'
                ? Math.max(60, tpl.defaultDurationSec)
                : 3600,
            repeatMode: weeklySchedule
              ? 'weekly_schedule'
              : tpl.repeatMode || 'none',
            repeatIntervalSec:
              typeof tpl.repeatIntervalSec === 'number'
                ? Math.max(0, tpl.repeatIntervalSec)
                : 0,
            weeklySchedule,
            leadAlertMinutes: Array.isArray(tpl.leadAlertMinutes)
              ? tpl.leadAlertMinutes
                  .filter((m) => typeof m === 'number' && m > 0)
                  .slice(0, 10)
              : [15, 5],
            recommendedSound:
              typeof tpl.recommendedSound === 'string'
                ? tpl.recommendedSound
                : 'chime',
            description:
              typeof tpl.description === 'string'
                ? tpl.description.slice(0, 300)
                : '',
            ...(tpl.hidden === true ? { hidden: true } : {}),
          };
        })
    : cloneDefaultTemplates();

  return {
    version: CURRENT_DATA_VERSION,
    characters,
    timers,
    templates,
    settings,
    alertLogs: Array.isArray(raw.alertLogs) ? raw.alertLogs.slice(0, 100) : [],
    firedAlerts:
      raw.firedAlerts && typeof raw.firedAlerts === 'object' ? raw.firedAlerts : {},
  };
}

export interface ParsedBackupBundle {
  state: AppDataState;
  customAudioFiles: ExportedCustomAudio[];
  backupVersion: number;
  exportedAt?: string;
}

export function exportBackupJson(state: AppDataState): void {
  exportFullBackupJson(state, []);
}

export function exportFullBackupJson(
  state: AppDataState,
  customAudioFiles: ExportedCustomAudio[],
): { bytes: number; audioCount: number } {
  const payload = JSON.stringify(
    {
      app: 'aden_chronometer',
      backupVersion: 2,
      exportedAt: new Date().toISOString(),
      ...state,
      customAudioFiles,
    },
    null,
    2,
  );
  const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const dateStr = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `aden-chronometer-backup-${dateStr}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return { bytes: blob.size, audioCount: customAudioFiles.length };
}

function sanitizeExportedAudio(rawList: unknown): ExportedCustomAudio[] {
  if (!Array.isArray(rawList)) return [];
  const maxBase64Chars = 14 * 1024 * 1024;
  return rawList
    .filter((item): item is Record<string, unknown> =>
      Boolean(
        item &&
          typeof item === 'object' &&
          typeof (item as Record<string, unknown>).id === 'string' &&
          typeof (item as Record<string, unknown>).dataBase64 === 'string',
      ),
    )
    .map((item) => ({
      id: (item.id as string).slice(0, 80),
      name:
        typeof item.name === 'string'
          ? item.name.slice(0, 60)
          : 'Свой сигнал',
      mimeType:
        typeof item.mimeType === 'string' && item.mimeType.startsWith('audio/')
          ? item.mimeType
          : 'audio/mpeg',
      sizeBytes:
        typeof item.sizeBytes === 'number' && item.sizeBytes > 0
          ? item.sizeBytes
          : 0,
      createdAtMs:
        typeof item.createdAtMs === 'number' ? item.createdAtMs : Date.now(),
      dataBase64: item.dataBase64 as string,
    }))
    .filter((item) => item.id.length > 0 && item.dataBase64.length > 0 && item.dataBase64.length <= maxBase64Chars)
    .slice(0, 50);
}

export function parseFullBackupJson(rawText: string): ParsedBackupBundle {
  const parsed = JSON.parse(rawText) as Partial<AppDataState> & {
    backupVersion?: number;
    exportedAt?: string;
    customAudioFiles?: unknown;
  };
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Некорректный формат файла резервной копии.');
  }
  if (
    !Array.isArray(parsed.characters) &&
    !Array.isArray(parsed.timers) &&
    !Array.isArray(parsed.templates) &&
    !Array.isArray(parsed.customAudioFiles)
  ) {
    throw new Error('В файле не найдены списки персонажей, таймеров, шаблонов или звуков.');
  }
  return {
    state: sanitizeState(parsed),
    customAudioFiles: sanitizeExportedAudio(parsed.customAudioFiles),
    backupVersion: typeof parsed.backupVersion === 'number' ? parsed.backupVersion : 1,
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : undefined,
  };
}

export function parseBackupJson(rawText: string): AppDataState {
  return parseFullBackupJson(rawText).state;
}

export function mergeBackupData(current: AppDataState, incoming: AppDataState): AppDataState {
  const charById = new Map(current.characters.map((c) => [c.id, c]));
  for (const ch of incoming.characters) {
    charById.set(ch.id, ch);
  }
  const timerById = new Map(current.timers.map((t) => [t.id, t]));
  for (const t of incoming.timers) {
    timerById.set(t.id, t);
  }
  const tplById = new Map(current.templates.map((tpl) => [tpl.id, tpl]));
  for (const tpl of incoming.templates) {
    tplById.set(tpl.id, tpl);
  }
  return {
    ...current,
    characters: Array.from(charById.values()),
    timers: Array.from(timerById.values()),
    templates: Array.from(tplById.values()),
    alertLogs: [...current.alertLogs, ...incoming.alertLogs]
      .sort((a, b) => b.triggeredAtMs - a.triggeredAtMs)
      .slice(0, 100),
  };
}
