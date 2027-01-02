import {
  ARCANEWORLD_EVENT_TEMPLATES,
  DEFAULT_KING_RUNE_BONUS,
  EVENT_TEMPLATES,
} from '../constants';
import type {
  AlertLogEntry,
  AppDataState,
  AppSettings,
  Character,
  CharacterBoostStatus,
  CharacterCombatType,
  CharacterConsumableEntry,
  CharacterGroup,
  CharacterTrackerSnapshot,
  CharacterTrackerState,
  ConsumableTrackingMode,
  EventTemplate,
  FarmReportConfig,
  FarmSessionMode,
  FarmSessionRecord,
  NormalizedRect,
  ServerBonusDefinition,
  ServerChronicle,
  ServerProfile,
  TimerItem,
  TrackerCaptureConfig,
  TrackerCaptureZones,
  TrackerScanField,
  WeeklySchedule,
} from '../types';
import { createId } from './format';
import type { ExportedCustomAudio } from './customAudioDb';
import {
  cloneWeeklySchedule,
  getNextTopOfHourMs,
  getNextWeeklyOccurrenceMs,
  normalizeWeeklySlots,
} from './schedule';

const STORAGE_KEY = 'aden_chronometer_v1';
const DEVICE_TRACKER_STORAGE_KEY = 'aden_device_tracker_chars_v1';
export const CURRENT_DATA_VERSION = 5;
export const DEFAULT_LOGIN_URL = 'https://arcaneworld.net/login';

export function loadDeviceTrackerCharIds(deviceId: string): string[] {
  if (typeof window === 'undefined' || !deviceId) return [];
  try {
    const raw = window.localStorage.getItem(DEVICE_TRACKER_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const list = parsed?.[deviceId];
    if (!Array.isArray(list)) return [];
    return Array.from(
      new Set(list.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)),
    );
  } catch {
    return [];
  }
}

export function saveDeviceTrackerCharIds(deviceId: string, charIds: string[]): void {
  if (typeof window === 'undefined' || !deviceId) return;
  try {
    const raw = window.localStorage.getItem(DEVICE_TRACKER_STORAGE_KEY);
    const prev =
      raw && typeof JSON.parse(raw) === 'object' && JSON.parse(raw) !== null
        ? (JSON.parse(raw) as Record<string, string[]>)
        : {};
    const next = {
      ...prev,
      [deviceId]: Array.from(
        new Set(charIds.filter((id) => typeof id === 'string' && id.trim().length > 0)),
      ),
    };
    window.localStorage.setItem(DEVICE_TRACKER_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

export const DEFAULT_SETTINGS: AppSettings = {
  uiTheme: 'l2',
  globalVolume: 75,
  globalMuted: false,
  defaultSound: 'chime',
  defaultLeadMinutes: [60, 15, 5],
  queueCharacterSounds: true,
  browserNotifications: false,
  overlayNotifications: true,
  overlayDurationSec: 6,
  overlayCorner: 'top-right',
  quietHoursEnabled: false,
  quietHoursStart: '01:00',
  quietHoursEnd: '08:00',
  repeatExpiredAlert: false,
  alertRepeatSec: 60,
  serverTimezone: 'utc+3',
  displayTimezone: 'local',
  boostWarningHours: 72,
  boostUrgentHours: 24,
  boostCriticalHours: 1,
};

export const DEMO_TIMER_IDS = [
  'aw-flag-capture',
  'aw-catacombs',
  'aw-lilith-anakim',
  'aw-field-bosses',
  'aw-epic-bosses',
  'aw-pvp-capture-point',
  'aw-pvp-battle-four',
  'aw-pvp-throne-battle',
  'aw-maintenance-restart',
  'aw-olympiad',
  'aw-siege',
  'aw-fafurion',
  'aw-valakas',
  'aw-snowball-alpaca',
] as const;

export const DEMO_VISIBLE_TEMPLATE_IDS = [...DEMO_TIMER_IDS] as const;

export function createStarterData(): AppDataState {
  const now = Date.now();
  const min = 60 * 1000;
  const hour = 60 * min;
  const day = 24 * hour;

  const visibleIdSet = new Set<string>(DEMO_VISIBLE_TEMPLATE_IDS);
  const hiddenTemplateIds = EVENT_TEMPLATES.filter((t) => !visibleIdSet.has(t.id)).map(
    (t) => t.id,
  );

  const srvMain: ServerProfile = {
    id: 'srv_arcaneworld_eu',
    name: 'ArcaneWorld GoD EU',
    region: 'GoD Europe',
    chronicle: 'main',
    bonusDefinitions: [{ ...DEFAULT_KING_RUNE_BONUS }],
    colorHex: '#D4A14A',
    defaultLoginUrl: DEFAULT_LOGIN_URL,
    defaultTimezone: 'utc+3',
    websiteUrl: 'https://arcaneworld.net',
    notes: 'Основной сервер с ивентами по GMT+3',
    hiddenTemplateIds,
    createdAtMs: now - 3 * day,
  };

  const valkyrie: Character = {
    id: 'char_valkyrie',
    serverId: srvMain.id,
    name: 'Валькирия',
    server: srvMain.name,
    charClass: 'Рыцарь Феникса Сигеля (Sigel Phoenix Knight)',
    level: 85,
    colorHex: '#D4A14A',
    crest: 'warrior',
    soundPreset: 'horn',
    volume: 85,
    muted: false,
    premiumAccount: { active: true, expiresAtMs: now + 12 * day + 6 * hour },
    kingRune: { active: true, expiresAtMs: now + 18 * hour + 30 * min },
    customBoosts: {
      king_rune: { active: true, expiresAtMs: now + 18 * hour + 30 * min },
    },
    tracker: {
      combatType: 'physical',
      expPercent: 64.25,
      expRaw: null,
      adena: 1_240_500_000,
      coins: 420,
      soulshots: 48_500,
      soulshotsLowThreshold: 10_000,
      spiritshots: 0,
      consumables: [
        { id: 'cns_valk_hp', name: 'Зелье HP', count: 320, lowThreshold: 50 },
        { id: 'cns_valk_buff', name: 'Коктейль', count: 14, lowThreshold: 5 },
        { id: 'cns_valk_ore', name: 'Руда души', count: 1200, lowThreshold: 200 },
      ],
      history: [
        {
          id: 'snap_valk_1',
          recordedAtMs: now - 4 * hour,
          level: 85,
          expPercent: 58.1,
          expRaw: null,
          adena: 1_185_000_000,
          coins: 420,
          soulshots: 61_000,
          spiritshots: null,
          note: 'Старт фарма',
        },
      ],
      updatedAtMs: now - 30 * min,
    },
    notes: 'Основа, танк для осад и эпиков',
    createdAtMs: now - 3 * day,
  };

  const lumen: Character = {
    id: 'char_lumen',
    serverId: srvMain.id,
    name: 'Люмен',
    server: srvMain.name,
    charClass: 'Архимаг Фео (Feoh Archmage)',
    level: 84,
    colorHex: '#5B8DEF',
    crest: 'mage',
    soundPreset: 'crystal',
    volume: 75,
    muted: false,
    premiumAccount: { active: true, expiresAtMs: now + 2 * day + 4 * hour },
    kingRune: { active: true, expiresAtMs: now + 45 * min },
    customBoosts: {
      king_rune: { active: true, expiresAtMs: now + 45 * min },
    },
    tracker: {
      combatType: 'magic',
      expPercent: 31.8,
      expRaw: null,
      adena: 385_200_000,
      coins: 150,
      soulshots: 0,
      spiritshots: 8_200,
      spiritshotsLowThreshold: 15_000,
      consumables: [
        { id: 'cns_lum_ore', name: 'Руда духа', count: 950, lowThreshold: 200 },
        { id: 'cns_lum_res', name: 'Свиток воскрешения', count: 12, lowThreshold: 5 },
      ],
      history: [
        {
          id: 'snap_lum_1',
          recordedAtMs: now - 6 * hour,
          level: 84,
          expPercent: 24.5,
          expRaw: null,
          adena: 340_000_000,
          coins: 150,
          soulshots: null,
          spiritshots: 19_500,
          note: 'До инстансов',
        },
      ],
      updatedAtMs: now - 15 * min,
    },
    notes: 'Окно баффа и фарма инстансов',
    createdAtMs: now - 2 * day,
  };

  const timerIdSet = new Set<string>(DEMO_TIMER_IDS);
  const awOrder = new Map<string, number>(
    DEMO_TIMER_IDS.map((id, idx) => [id, idx]),
  );

  const timers: TimerItem[] = ARCANEWORLD_EVENT_TEMPLATES.filter((t) =>
    timerIdSet.has(t.id),
  )
    .sort((a, b) => (awOrder.get(a.id) ?? 99) - (awOrder.get(b.id) ?? 99))
    .map((tpl) => {
      const isTopOfHour = Boolean(tpl.alignToTopOfHour && tpl.repeatMode === 'hourly');
      const nextMs =
        getNextWeeklyOccurrenceMs(
          tpl.weeklySchedule,
          now,
          srvMain.defaultTimezone,
        ) ?? (isTopOfHour ? getNextTopOfHourMs(now) : now + tpl.defaultDurationSec * 1000);
      return {
        id: `tmr_${tpl.id}`,
        serverId: srvMain.id,
        title: tpl.title,
        category: tpl.category,
        scope: 'global',
        characterIds: [],
        targetTimeMs: nextMs,
        durationSec: Math.max(60, Math.round((nextMs - now) / 1000)),
        repeatMode: tpl.repeatMode,
        repeatIntervalSec: tpl.repeatIntervalSec,
        ...(isTopOfHour ? { alignToTopOfHour: true } : {}),
        weeklySchedule: cloneWeeklySchedule(tpl.weeklySchedule, 'utc+3'),
        leadAlertMinutes: [...tpl.leadAlertMinutes],
        soundPreset: tpl.recommendedSound,
        alertEnabled: true,
        status: 'active',
        pausedRemainingSec: 0,
        notes: tpl.description,
        createdAtMs: now - hour,
      };
    });

  return {
    version: CURRENT_DATA_VERSION,
    servers: [srvMain],
    activeServerId: srvMain.id,
    characters: [valkyrie, lumen],
    characterGroups: [],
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
    weeklySchedule: cloneWeeklySchedule(tpl.weeklySchedule),
  }));
}

export function createEmptyData(): AppDataState {
  const defaultServer: ServerProfile = {
    id: 'srv_arcaneworld_eu',
    name: 'ArcaneWorld GoD EU',
    region: 'GoD Europe',
    chronicle: 'main',
    bonusDefinitions: [{ ...DEFAULT_KING_RUNE_BONUS }],
    colorHex: '#D4A14A',
    defaultLoginUrl: DEFAULT_LOGIN_URL,
    defaultTimezone: 'utc+3',
    websiteUrl: 'https://arcaneworld.net',
    hiddenTemplateIds: [],
    createdAtMs: Date.now(),
  };
  return {
    version: CURRENT_DATA_VERSION,
    servers: [defaultServer],
    activeServerId: defaultServer.id,
    characters: [],
    characterGroups: [],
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

export const EVENT_GROUP_LABEL_RE =
  /(?:(?:межсерверные|внутрисерверные)\s+(?:pvp[\s-]*)?ивенты|эпические\s+драконы[\s-]+боссы)\s*[:\-–—]?\s*/gi;

export function stripEventGroupLabel(text: string): string {
  const cleaned = text.replace(EVENT_GROUP_LABEL_RE, '').replace(/\s{2,}/g, ' ').trim();
  return cleaned || text.trim();
}

const LEAD_3_1_EVENT_IDS = new Set([
  'aw-flag-capture',
  'aw-pvp-battle-four',
  'aw-pvp-throne-battle',
]);
const LEAD_3_1_TITLE_RE = /^(?:захват\s+флага|битва\s+четыр[её]х|битва\s+за\s+трон)$/i;

function isThreeOneLeadEvent(id: string | undefined, cleanTitle: string): boolean {
  if (typeof id === 'string') {
    const baseId = id.startsWith('tmr_') ? id.slice(4) : id;
    if (LEAD_3_1_EVENT_IDS.has(baseId)) return true;
  }
  return LEAD_3_1_TITLE_RE.test(cleanTitle);
}

const ISO_DATE_CHECK_RE = /^\d{4}-\d{2}-\d{2}$/;

function sanitizeScheduleExtras(rawSchedule: WeeklySchedule | undefined): Pick<
  WeeklySchedule,
  'intervalWeeks' | 'anchorDate' | 'skipRanges'
> {
  if (!rawSchedule) return {};
  const intervalWeeks =
    typeof rawSchedule.intervalWeeks === 'number' &&
    Number.isFinite(rawSchedule.intervalWeeks) &&
    rawSchedule.intervalWeeks > 1
      ? Math.min(52, Math.round(rawSchedule.intervalWeeks))
      : undefined;
  const anchorDate =
    typeof rawSchedule.anchorDate === 'string' && ISO_DATE_CHECK_RE.test(rawSchedule.anchorDate)
      ? rawSchedule.anchorDate
      : undefined;
  const skipRanges = Array.isArray(rawSchedule.skipRanges)
    ? rawSchedule.skipRanges
        .filter(
          (r) =>
            r &&
            typeof r === 'object' &&
            typeof r.startDate === 'string' &&
            ISO_DATE_CHECK_RE.test(r.startDate) &&
            typeof r.endDate === 'string' &&
            ISO_DATE_CHECK_RE.test(r.endDate) &&
            r.endDate >= r.startDate,
        )
        .slice(0, 20)
        .map((r) => ({
          startDate: r.startDate,
          endDate: r.endDate,
          ...(typeof r.reason === 'string' && r.reason.trim()
            ? { reason: stripEventGroupLabel(r.reason).slice(0, 120) }
            : {}),
        }))
    : undefined;
  return {
    ...(intervalWeeks ? { intervalWeeks } : {}),
    ...(anchorDate ? { anchorDate } : {}),
    ...(skipRanges && skipRanges.length > 0 ? { skipRanges } : {}),
  };
}

function sanitizeState(raw: Partial<AppDataState>): AppDataState {
  const shouldMigrateLeadAlertsV3 = typeof raw.version !== 'number' || raw.version < 3;
  const shouldMigrateScheduleV4 = typeof raw.version !== 'number' || raw.version < 4;
  const shouldMigrateSiegeV5 = typeof raw.version !== 'number' || raw.version < 5;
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
    overlayNotifications:
      typeof raw.settings?.overlayNotifications === 'boolean'
        ? raw.settings.overlayNotifications
        : DEFAULT_SETTINGS.overlayNotifications,
    overlayDurationSec:
      typeof raw.settings?.overlayDurationSec === 'number' &&
      Number.isFinite(raw.settings.overlayDurationSec)
        ? Math.max(3, Math.min(15, Math.round(raw.settings.overlayDurationSec)))
        : DEFAULT_SETTINGS.overlayDurationSec,
    overlayCorner:
      raw.settings?.overlayCorner === 'top-left' ||
      raw.settings?.overlayCorner === 'bottom-right' ||
      raw.settings?.overlayCorner === 'bottom-left' ||
      raw.settings?.overlayCorner === 'top-right'
        ? raw.settings.overlayCorner
        : DEFAULT_SETTINGS.overlayCorner,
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
    boostWarningHours:
      typeof raw.settings?.boostWarningHours === 'number' && raw.settings.boostWarningHours > 0
        ? Math.min(720, raw.settings.boostWarningHours)
        : DEFAULT_SETTINGS.boostWarningHours,
    boostUrgentHours:
      typeof raw.settings?.boostUrgentHours === 'number' && raw.settings.boostUrgentHours > 0
        ? Math.min(720, raw.settings.boostUrgentHours)
        : DEFAULT_SETTINGS.boostUrgentHours,
    boostCriticalHours:
      typeof raw.settings?.boostCriticalHours === 'number' && raw.settings.boostCriticalHours > 0
        ? Math.min(168, raw.settings.boostCriticalHours)
        : DEFAULT_SETTINGS.boostCriticalHours,
    uiTheme:
      raw.settings?.uiTheme === 'default' || raw.settings?.uiTheme === 'l2'
        ? raw.settings.uiTheme
        : DEFAULT_SETTINGS.uiTheme,
  };

  const sanitizeBonusDefs = (rawDefs: unknown): ServerBonusDefinition[] => {
    if (rawDefs === undefined) return [{ ...DEFAULT_KING_RUNE_BONUS }];
    if (!Array.isArray(rawDefs)) return [];
    return rawDefs
      .filter((b): b is ServerBonusDefinition =>
        Boolean(b && typeof b === 'object' && typeof b.label === 'string' && b.label.trim()),
      )
      .slice(0, 8)
      .map((b) => ({
        id: typeof b.id === 'string' && b.id.trim() ? b.id.trim().slice(0, 40) : createId('bns'),
        label: b.label.trim().slice(0, 36),
        colorHex:
          typeof b.colorHex === 'string' && /^#[0-9A-Fa-f]{6}$/.test(b.colorHex)
            ? b.colorHex
            : '#5B8DEF',
        quickDays:
          typeof b.quickDays === 'number' && Number.isFinite(b.quickDays)
            ? Math.max(1, Math.min(365, Math.round(b.quickDays)))
            : 30,
        quickMode: b.quickMode === 'add' ? 'add' : 'set',
        inputMode: b.inputMode === 'date' ? 'date' : 'duration',
      }));
  };

  const rawServers = Array.isArray(raw.servers) ? raw.servers : [];
  let servers: ServerProfile[] = rawServers
    .filter((s): s is ServerProfile => Boolean(s && typeof s.name === 'string' && s.name.trim()))
    .map((s) => {
      const chronicle: ServerChronicle = s.chronicle === 'essence' ? 'essence' : 'main';
      return {
        id: typeof s.id === 'string' && s.id.trim() ? s.id.trim() : createId('srv'),
        name: s.name.trim().slice(0, 40),
        region: typeof s.region === 'string' ? s.region.trim().slice(0, 40) : '',
        chronicle,
        bonusDefinitions: sanitizeBonusDefs(s.bonusDefinitions),
        colorHex:
          typeof s.colorHex === 'string' && /^#[0-9A-Fa-f]{6}$/.test(s.colorHex)
            ? s.colorHex
            : '#D4A14A',
        defaultLoginUrl:
          typeof s.defaultLoginUrl === 'string' && s.defaultLoginUrl.trim()
            ? s.defaultLoginUrl.trim().slice(0, 300)
            : DEFAULT_LOGIN_URL,
        defaultTimezone:
          typeof s.defaultTimezone === 'string' && s.defaultTimezone.trim()
            ? s.defaultTimezone.trim()
            : settings.serverTimezone,
        websiteUrl:
          typeof s.websiteUrl === 'string' && s.websiteUrl.trim()
            ? s.websiteUrl.trim().slice(0, 300)
            : undefined,
        notes: typeof s.notes === 'string' ? s.notes.slice(0, 300) : '',
        hiddenTemplateIds: Array.isArray(s.hiddenTemplateIds)
          ? s.hiddenTemplateIds.filter((id): id is string => typeof id === 'string')
          : [],
        createdAtMs: typeof s.createdAtMs === 'number' ? s.createdAtMs : Date.now(),
      };
    });

  if (servers.length === 0) {
    // Seamless migration for legacy v1 data without server profiles:
    // keep all existing characters & timers linked together inside one default server
    const firstLegacyServerName = Array.isArray(raw.characters)
      ? raw.characters.find((c) => c && typeof c.server === 'string' && c.server.trim())?.server?.trim()
      : undefined;
    servers = [
      {
        id: 'srv_default',
        name: (firstLegacyServerName || 'Основной сервер').slice(0, 40),
        region: '',
        chronicle: 'main',
        bonusDefinitions: [{ ...DEFAULT_KING_RUNE_BONUS }],
        colorHex: '#D4A14A',
        defaultLoginUrl: DEFAULT_LOGIN_URL,
        defaultTimezone: settings.serverTimezone,
        hiddenTemplateIds: [],
        createdAtMs: Date.now(),
      },
    ];
  }

  const serverMap = new Map(servers.map((s) => [s.id, s]));
  const fallbackServerId = servers[0].id;
  const activeServerId =
    typeof raw.activeServerId === 'string' && serverMap.has(raw.activeServerId)
      ? raw.activeServerId
      : fallbackServerId;

  const sanitizeCombatType = (val: unknown): CharacterCombatType | undefined =>
    val === 'physical' || val === 'magic' || val === 'hybrid' ? val : undefined;

  const sanitizeRect = (val: unknown): NormalizedRect | null => {
    if (!val || typeof val !== 'object') return null;
    const r = val as Record<string, unknown>;
    const x = typeof r.x === 'number' && Number.isFinite(r.x) ? Math.max(0, Math.min(1, r.x)) : -1;
    const y = typeof r.y === 'number' && Number.isFinite(r.y) ? Math.max(0, Math.min(1, r.y)) : -1;
    const w = typeof r.w === 'number' && Number.isFinite(r.w) ? Math.max(0, Math.min(1 - Math.max(0, x), r.w)) : 0;
    const h = typeof r.h === 'number' && Number.isFinite(r.h) ? Math.max(0, Math.min(1 - Math.max(0, y), r.h)) : 0;
    if (x < 0 || y < 0 || w < 0.008 || h < 0.008) return null;
    return { x, y, w, h };
  };

  const TRACKER_SCAN_FIELDS: TrackerScanField[] = [
    'level',
    'expPercent',
    'expRaw',
    'adena',
    'coins',
    'soulshots',
    'spiritshots',
  ];

  const sanitizeCaptureConfig = (rawCfg: unknown): TrackerCaptureConfig | undefined => {
    if (!rawCfg || typeof rawCfg !== 'object') return undefined;
    const cfg = rawCfg as Record<string, unknown>;
    const rawInterval = typeof cfg.intervalSec === 'number' && Number.isFinite(cfg.intervalSec)
      ? Math.round(cfg.intervalSec)
      : 5;
    const intervalSec = Math.max(2, Math.min(300, rawInterval));
    const sourceName =
      typeof cfg.sourceName === 'string' && cfg.sourceName.trim()
        ? cfg.sourceName.trim().slice(0, 120)
        : undefined;
    const zones: TrackerCaptureZones = {};
    if (cfg.zones && typeof cfg.zones === 'object') {
      const zObj = cfg.zones as Record<string, unknown>;
      for (const field of TRACKER_SCAN_FIELDS) {
        const rect = sanitizeRect(zObj[field]);
        if (rect) zones[field] = rect;
      }
    }
    const consumableZones: Record<string, NormalizedRect | null> = {};
    if (cfg.consumableZones && typeof cfg.consumableZones === 'object') {
      const czObj = cfg.consumableZones as Record<string, unknown>;
      for (const [key, val] of Object.entries(czObj)) {
        if (!key || key.length > 60) continue;
        const rect = sanitizeRect(val);
        if (rect) consumableZones[key] = rect;
      }
    }
    const inventoryRect = sanitizeRect(cfg.inventoryRect);
    const syncInventoryOnPoll = cfg.syncInventoryOnPoll === true;
    return {
      ...(sourceName ? { sourceName } : {}),
      intervalSec,
      enabled: false,
      zones,
      ...(Object.keys(consumableZones).length > 0 ? { consumableZones } : {}),
      ...(inventoryRect ? { inventoryRect } : {}),
      ...(syncInventoryOnPoll ? { syncInventoryOnPoll: true } : {}),
    };
  };

  const sanitizeTracker = (rawTracker: unknown): CharacterTrackerState | undefined => {
    if (!rawTracker || typeof rawTracker !== 'object') return undefined;
    const t = rawTracker as Record<string, unknown>;
    const nonNegInt = (v: unknown, max = 1_000_000_000_000_000): number =>
      typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.round(v))) : 0;
    const optNonNegInt = (v: unknown): number | undefined =>
      typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined;
    const expPct =
      typeof t.expPercent === 'number' && Number.isFinite(t.expPercent)
        ? Math.max(0, Math.min(100, Number(t.expPercent.toFixed(4))))
        : 0;
    const expRaw =
      typeof t.expRaw === 'number' && Number.isFinite(t.expRaw) && t.expRaw >= 0
        ? Math.round(t.expRaw)
        : null;
    const consumables: CharacterConsumableEntry[] = Array.isArray(t.consumables)
      ? t.consumables
          .filter((item): item is Record<string, unknown> =>
            Boolean(item && typeof item === 'object' && typeof (item as Record<string, unknown>).name === 'string'),
          )
          .map((item) => {
            const name = String(item.name).trim().slice(0, 60);
            const lowThreshold = optNonNegInt(item.lowThreshold);
            const trackingMode: ConsumableTrackingMode | undefined =
              item.trackingMode === 'auto' ||
              item.trackingMode === 'slot_ocr' ||
              item.trackingMode === 'inventory' ||
              item.trackingMode === 'timer' ||
              item.trackingMode === 'manual'
                ? item.trackingMode
                : undefined;
            const linkedTimerId =
              typeof item.linkedTimerId === 'string' && item.linkedTimerId.trim()
                ? item.linkedTimerId.trim().slice(0, 80)
                : undefined;
            const consumePerCycle =
              typeof item.consumePerCycle === 'number' &&
              Number.isFinite(item.consumePerCycle) &&
              item.consumePerCycle >= 1
                ? Math.max(1, Math.min(9999, Math.round(item.consumePerCycle)))
                : undefined;
            const lastSyncedAtMs =
              typeof item.lastSyncedAtMs === 'number' && Number.isFinite(item.lastSyncedAtMs)
                ? item.lastSyncedAtMs
                : undefined;
            const lastSyncedSource: CharacterConsumableEntry['lastSyncedSource'] =
              item.lastSyncedSource === 'slot_ocr' ||
              item.lastSyncedSource === 'inventory' ||
              item.lastSyncedSource === 'timer'
                ? item.lastSyncedSource
                : undefined;
            return {
              id: typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 60) : createId('cns'),
              name,
              count: nonNegInt(item.count),
              ...(typeof lowThreshold === 'number' ? { lowThreshold } : {}),
              ...(trackingMode ? { trackingMode } : {}),
              ...(linkedTimerId ? { linkedTimerId, ...(typeof consumePerCycle === 'number' ? { consumePerCycle } : {}) } : typeof consumePerCycle === 'number' ? { consumePerCycle } : {}),
              ...(item.trackCooldown === true ? { trackCooldown: true } : {}),
              ...(typeof lastSyncedAtMs === 'number' ? { lastSyncedAtMs } : {}),
              ...(lastSyncedSource ? { lastSyncedSource } : {}),
            };
          })
          .filter((item) => item.name.length > 0)
          .slice(0, 80)
      : [];
    const history: CharacterTrackerSnapshot[] = Array.isArray(t.history)
      ? t.history
          .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
          .slice(0, 50)
          .map((s) => ({
            id: typeof s.id === 'string' && s.id.trim() ? s.id.trim().slice(0, 60) : createId('snap'),
            recordedAtMs:
              typeof s.recordedAtMs === 'number' && Number.isFinite(s.recordedAtMs)
                ? s.recordedAtMs
                : Date.now(),
            level:
              typeof s.level === 'number' && Number.isFinite(s.level)
                ? Math.max(1, Math.min(140, Math.round(s.level)))
                : 80,
            expPercent:
              typeof s.expPercent === 'number' && Number.isFinite(s.expPercent)
                ? Math.max(0, Math.min(100, Number(s.expPercent.toFixed(4))))
                : 0,
            expRaw:
              typeof s.expRaw === 'number' && Number.isFinite(s.expRaw) && s.expRaw >= 0
                ? Math.round(s.expRaw)
                : null,
            adena: nonNegInt(s.adena),
            coins: nonNegInt(s.coins),
            soulshots:
              typeof s.soulshots === 'number' && Number.isFinite(s.soulshots)
                ? Math.max(0, Math.round(s.soulshots))
                : null,
            spiritshots:
              typeof s.spiritshots === 'number' && Number.isFinite(s.spiritshots)
                ? Math.max(0, Math.round(s.spiritshots))
                : null,
            ...(typeof s.note === 'string' && s.note.trim() ? { note: s.note.trim().slice(0, 140) } : {}),
          }))
      : [];
    const combatType = sanitizeCombatType(t.combatType);
    const soulshotsLowThreshold = optNonNegInt(t.soulshotsLowThreshold);
    const spiritshotsLowThreshold = optNonNegInt(t.spiritshotsLowThreshold);
    const captureConfig = sanitizeCaptureConfig(t.captureConfig);
    return {
      ...(combatType ? { combatType } : {}),
      expPercent: expPct,
      expRaw,
      adena: nonNegInt(t.adena),
      coins: nonNegInt(t.coins),
      soulshots: nonNegInt(t.soulshots),
      ...(typeof soulshotsLowThreshold === 'number' ? { soulshotsLowThreshold } : {}),
      spiritshots: nonNegInt(t.spiritshots),
      ...(typeof spiritshotsLowThreshold === 'number' ? { spiritshotsLowThreshold } : {}),
      consumables,
      history,
      ...(captureConfig ? { captureConfig } : {}),
      updatedAtMs:
        typeof t.updatedAtMs === 'number' && Number.isFinite(t.updatedAtMs)
          ? t.updatedAtMs
          : Date.now(),
    };
  };

  const characters: Character[] = Array.isArray(raw.characters)
    ? raw.characters
        .filter((c): c is Character => Boolean(c && typeof c.name === 'string'))
        .map((c) => {
          const resolvedServerId =
            typeof c.serverId === 'string' && serverMap.has(c.serverId)
              ? c.serverId
              : fallbackServerId;
          const srv = serverMap.get(resolvedServerId);
          const sanitizedKingRune: CharacterBoostStatus =
            c.kingRune && typeof c.kingRune === 'object'
              ? {
                  active: Boolean(c.kingRune.active),
                  expiresAtMs:
                    typeof c.kingRune.expiresAtMs === 'number' &&
                    Number.isFinite(c.kingRune.expiresAtMs)
                      ? c.kingRune.expiresAtMs
                      : null,
                }
              : { active: false, expiresAtMs: null };
          const customBoosts: Record<string, CharacterBoostStatus> = {};
          if (c.customBoosts && typeof c.customBoosts === 'object') {
            for (const [key, val] of Object.entries(c.customBoosts)) {
              if (!key || !val || typeof val !== 'object') continue;
              customBoosts[key] = {
                active: Boolean(val.active),
                expiresAtMs:
                  typeof val.expiresAtMs === 'number' && Number.isFinite(val.expiresAtMs)
                    ? val.expiresAtMs
                    : null,
              };
            }
          }
          if (!customBoosts.king_rune && sanitizedKingRune.active) {
            customBoosts.king_rune = { ...sanitizedKingRune };
          }
          const tracker = sanitizeTracker(c.tracker);
          return {
            id: typeof c.id === 'string' && c.id ? c.id : createId('char'),
            serverId: resolvedServerId,
            name: c.name.trim().slice(0, 40),
            server:
              typeof c.server === 'string' && c.server.trim()
                ? c.server.trim().slice(0, 40)
                : (srv?.name ?? ''),
            charClass: typeof c.charClass === 'string' ? c.charClass.trim().slice(0, 80) : '',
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
            kingRune: sanitizedKingRune,
            customBoosts,
            ...(tracker ? { tracker } : {}),
            notes: typeof c.notes === 'string' ? c.notes.slice(0, 300) : '',
            createdAtMs: typeof c.createdAtMs === 'number' ? c.createdAtMs : Date.now(),
          };
        })
    : [];

  const validCharIds = new Set(characters.map((c) => c.id));
  const charServerById = new Map(characters.map((c) => [c.id, c.serverId]));

  const characterGroups: CharacterGroup[] = Array.isArray(raw.characterGroups)
    ? raw.characterGroups
        .filter((g): g is CharacterGroup =>
          Boolean(g && typeof g === 'object' && typeof g.name === 'string' && g.name.trim()),
        )
        .slice(0, 60)
        .map((g) => {
          const resolvedSrvId =
            typeof g.serverId === 'string' && serverMap.has(g.serverId)
              ? g.serverId
              : fallbackServerId;
          const seenMemberIds = new Set<string>();
          const memberIds = Array.isArray(g.characterIds)
            ? g.characterIds.filter((id): id is string => {
                if (typeof id !== 'string' || !validCharIds.has(id) || seenMemberIds.has(id)) {
                  return false;
                }
                if (charServerById.get(id) !== resolvedSrvId) return false;
                seenMemberIds.add(id);
                return true;
              })
            : [];
          return {
            id: typeof g.id === 'string' && g.id.trim() ? g.id.trim().slice(0, 60) : createId('grp'),
            serverId: resolvedSrvId,
            name: g.name.trim().slice(0, 40),
            colorHex:
              typeof g.colorHex === 'string' && /^#[0-9A-Fa-f]{6}$/.test(g.colorHex)
                ? g.colorHex
                : '#D4A14A',
            characterIds: memberIds,
            createdAtMs: typeof g.createdAtMs === 'number' ? g.createdAtMs : Date.now(),
          };
        })
    : [];

  const awById = new Map(ARCANEWORLD_EVENT_TEMPLATES.map((t) => [t.id, t]));
  const awByCleanTitle = new Map(
    ARCANEWORLD_EVENT_TEMPLATES.map((t) => [stripEventGroupLabel(t.title).toLowerCase(), t]),
  );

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
                  (t.notes.includes('ArcaneWorld') || t.notes.includes('GMT+3') || t.notes.includes('UTC+03:00')));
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
                ...sanitizeScheduleExtras(t.weeklySchedule),
              };
            }
          }

          const cleanTimerTitle = stripEventGroupLabel(t.title).slice(0, 80);
          const baseTimerId = typeof t.id === 'string' && t.id.startsWith('tmr_') ? t.id.slice(4) : t.id;
          const matchedAwTpl =
            (typeof baseTimerId === 'string' ? awById.get(baseTimerId) : undefined) ??
            awByCleanTitle.get(cleanTimerTitle.toLowerCase());

          let timerNotes = typeof t.notes === 'string' ? stripEventGroupLabel(t.notes).slice(0, 300) : '';
          if ((shouldMigrateScheduleV4 || shouldMigrateSiegeV5) && matchedAwTpl?.weeklySchedule) {
            if (matchedAwTpl.id === 'aw-siege') {
              weeklySchedule = cloneWeeklySchedule(matchedAwTpl.weeklySchedule, 'utc+3');
              timerNotes = matchedAwTpl.description;
            } else if (shouldMigrateScheduleV4 && weeklySchedule && matchedAwTpl.weeklySchedule.skipRanges?.length) {
              const existingKeys = new Set(
                (weeklySchedule.skipRanges ?? []).map((r) => `${r.startDate}_${r.endDate}`),
              );
              const mergedSkips = [...(weeklySchedule.skipRanges ?? [])];
              for (const sr of matchedAwTpl.weeklySchedule.skipRanges) {
                const key = `${sr.startDate}_${sr.endDate}`;
                if (!existingKeys.has(key)) {
                  mergedSkips.push({ ...sr });
                  existingKeys.add(key);
                }
              }
              weeklySchedule = { ...weeklySchedule, skipRanges: mergedSkips };
              timerNotes = matchedAwTpl.description;
            }
          }

          const weeklyRepeat =
            (t.repeatMode === 'weekly_schedule' ||
              ((shouldMigrateScheduleV4 || shouldMigrateSiegeV5) && matchedAwTpl?.id === 'aw-siege')) &&
            weeklySchedule;
          const isAlpacaTimer =
            (typeof t.id === 'string' && t.id.includes('aw-snowball-alpaca')) ||
            /снежн\S*\s+альпак/i.test(t.title);
          const alignToTopOfHour =
            t.repeatMode === 'hourly' && (Boolean(t.alignToTopOfHour) || isAlpacaTimer);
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
              : alignToTopOfHour && t.status !== 'paused'
                ? getNextTopOfHourMs(Date.now())
                : baseTarget;

          const resolvedTimerServerId =
            typeof t.serverId === 'string' && serverMap.has(t.serverId)
              ? t.serverId
              : fallbackServerId;
          return {
            id: typeof t.id === 'string' && t.id ? t.id : createId('tmr'),
            serverId: resolvedTimerServerId,
            title: cleanTimerTitle,
            category: t.category || 'event',
            scope: t.scope === 'single' || t.scope === 'multi' || t.scope === 'global' ? t.scope : 'global',
            characterIds: Array.isArray(t.characterIds)
              ? t.characterIds.filter((id) => typeof id === 'string' && validCharIds.has(id))
              : [],
            targetTimeMs: recalculatedTarget,
            durationSec:
              alignToTopOfHour && t.status !== 'paused'
                ? Math.max(60, Math.round((recalculatedTarget - Date.now()) / 1000))
                : typeof t.durationSec === 'number'
                  ? Math.max(0, t.durationSec)
                  : 3600,
            repeatMode: weeklyRepeat ? 'weekly_schedule' : t.repeatMode || 'none',
            repeatIntervalSec: typeof t.repeatIntervalSec === 'number' ? Math.max(0, t.repeatIntervalSec) : 0,
            ...(alignToTopOfHour ? { alignToTopOfHour: true } : {}),
            weeklySchedule,
            leadAlertMinutes:
              shouldMigrateLeadAlertsV3 && isThreeOneLeadEvent(t.id, cleanTimerTitle)
                ? [3, 1]
                : Array.isArray(t.leadAlertMinutes)
                  ? t.leadAlertMinutes.filter((m) => typeof m === 'number' && m > 0).slice(0, 10)
                  : [],
            soundPreset: typeof t.soundPreset === 'string' ? t.soundPreset : 'inherit',
            alertEnabled: typeof t.alertEnabled === 'boolean' ? t.alertEnabled : true,
            soundEnabled: typeof t.soundEnabled === 'boolean' ? t.soundEnabled : true,
            status: t.status === 'paused' || t.status === 'completed' ? t.status : 'active',
            pausedRemainingSec: typeof t.pausedRemainingSec === 'number' ? Math.max(0, t.pausedRemainingSec) : 0,
            notes: timerNotes,
            createdAtMs: typeof t.createdAtMs === 'number' ? t.createdAtMs : Date.now(),
          };
        })
    : [];

  // Auto-add Фафурион timer once during v4 migration for existing ArcaneWorld servers
  if (shouldMigrateScheduleV4) {
    const fafurionTpl = awById.get('aw-fafurion');
    if (fafurionTpl?.weeklySchedule) {
      const now = Date.now();
      for (const srv of servers) {
        const srvTimers = timers.filter((tm) => tm.serverId === srv.id);
        const hasAwEvents = srvTimers.some(
          (tm) =>
            tm.id.startsWith('tmr_aw-') ||
            /^(?:осады|валакас|захват\s+флага|катакомбы)$/i.test(tm.title),
        );
        const hasFafurion = srvTimers.some(
          (tm) => tm.id === 'tmr_aw-fafurion' || /фафурион/i.test(tm.title),
        );
        if (hasAwEvents && !hasFafurion) {
          const cloned = cloneWeeklySchedule(fafurionTpl.weeklySchedule, 'utc+3');
          const nextMs = getNextWeeklyOccurrenceMs(cloned, now, 'utc+3') ?? now + 86400 * 1000;
          timers.push({
            id: `tmr_aw-fafurion_${srv.id}`,
            serverId: srv.id,
            title: fafurionTpl.title,
            category: fafurionTpl.category,
            scope: 'global',
            characterIds: [],
            targetTimeMs: nextMs,
            durationSec: Math.max(60, Math.round((nextMs - now) / 1000)),
            repeatMode: 'weekly_schedule',
            repeatIntervalSec: 0,
            weeklySchedule: cloned,
            leadAlertMinutes: [...fafurionTpl.leadAlertMinutes],
            soundPreset: fafurionTpl.recommendedSound,
            alertEnabled: true,
            status: 'active',
            pausedRemainingSec: 0,
            notes: fafurionTpl.description,
            createdAtMs: now,
          });
        }
      }
    }
  }

  // Auto-add Осады timer once during v5 migration if missing on existing ArcaneWorld servers
  if (shouldMigrateSiegeV5) {
    const siegeTpl = awById.get('aw-siege');
    if (siegeTpl?.weeklySchedule) {
      const now = Date.now();
      for (const srv of servers) {
        const srvTimers = timers.filter((tm) => tm.serverId === srv.id);
        const hasAwEvents = srvTimers.some(
          (tm) =>
            tm.id.startsWith('tmr_aw-') ||
            /^(?:валакас|захват\s+флага|катакомбы|фафурион|олимпиада)$/i.test(tm.title),
        );
        const hasSiege = srvTimers.some(
          (tm) => tm.id.includes('aw-siege') || /^осад/i.test(tm.title),
        );
        if (hasAwEvents && !hasSiege) {
          const cloned = cloneWeeklySchedule(siegeTpl.weeklySchedule, 'utc+3');
          const nextMs = getNextWeeklyOccurrenceMs(cloned, now, 'utc+3') ?? now + 86400 * 1000;
          timers.push({
            id: `tmr_aw-siege_${srv.id}`,
            serverId: srv.id,
            title: siegeTpl.title,
            category: siegeTpl.category,
            scope: 'global',
            characterIds: [],
            targetTimeMs: nextMs,
            durationSec: Math.max(60, Math.round((nextMs - now) / 1000)),
            repeatMode: 'weekly_schedule',
            repeatIntervalSec: 0,
            weeklySchedule: cloned,
            leadAlertMinutes: [...siegeTpl.leadAlertMinutes],
            soundPreset: siegeTpl.recommendedSound,
            alertEnabled: true,
            status: 'active',
            pausedRemainingSec: 0,
            notes: siegeTpl.description,
            createdAtMs: now,
          });
        }
      }
    }
  }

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
                  (tpl.description.includes('ArcaneWorld') || tpl.description.includes('GMT+3') || tpl.description.includes('UTC+03:00')));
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
                ...sanitizeScheduleExtras(tpl.weeklySchedule),
              };
            }
          }
          const cleanTplTitle = stripEventGroupLabel(tpl.title).slice(0, 80);
          const matchedAwTpl =
            (typeof tpl.id === 'string' ? awById.get(tpl.id) : undefined) ??
            awByCleanTitle.get(cleanTplTitle.toLowerCase());
          let tplDesc =
            typeof tpl.description === 'string'
              ? stripEventGroupLabel(tpl.description).slice(0, 300)
              : '';

          if ((shouldMigrateScheduleV4 || shouldMigrateSiegeV5) && matchedAwTpl?.weeklySchedule) {
            if (matchedAwTpl.id === 'aw-siege') {
              weeklySchedule = cloneWeeklySchedule(matchedAwTpl.weeklySchedule, 'utc+3');
              tplDesc = matchedAwTpl.description;
            } else if (shouldMigrateScheduleV4 && weeklySchedule && matchedAwTpl.weeklySchedule.skipRanges?.length) {
              const existingKeys = new Set(
                (weeklySchedule.skipRanges ?? []).map((r) => `${r.startDate}_${r.endDate}`),
              );
              const mergedSkips = [...(weeklySchedule.skipRanges ?? [])];
              for (const sr of matchedAwTpl.weeklySchedule.skipRanges) {
                const key = `${sr.startDate}_${sr.endDate}`;
                if (!existingKeys.has(key)) {
                  mergedSkips.push({ ...sr });
                  existingKeys.add(key);
                }
              }
              weeklySchedule = { ...weeklySchedule, skipRanges: mergedSkips };
              tplDesc = matchedAwTpl.description;
            }
          }

          return {
            id: typeof tpl.id === 'string' && tpl.id ? tpl.id : createId('tpl'),
            ...(typeof tpl.serverId === 'string' && serverMap.has(tpl.serverId)
              ? { serverId: tpl.serverId }
              : {}),
            title: cleanTplTitle,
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
            ...(!weeklySchedule &&
            tpl.repeatMode === 'hourly' &&
            (Boolean(tpl.alignToTopOfHour) ||
              tpl.id === 'aw-snowball-alpaca' ||
              /снежн\S*\s+альпак/i.test(tpl.title))
              ? { alignToTopOfHour: true }
              : {}),
            weeklySchedule,
            leadAlertMinutes:
              shouldMigrateLeadAlertsV3 && isThreeOneLeadEvent(tpl.id, cleanTplTitle)
                ? [3, 1]
                : Array.isArray(tpl.leadAlertMinutes)
                  ? tpl.leadAlertMinutes
                      .filter((m) => typeof m === 'number' && m > 0)
                      .slice(0, 10)
                  : [15, 5],
            recommendedSound:
              typeof tpl.recommendedSound === 'string'
                ? tpl.recommendedSound
                : 'chime',
            description: tplDesc,
            ...(tpl.hidden === true ? { hidden: true } : {}),
          };
        })
    : cloneDefaultTemplates();

  // Ensure aw-fafurion template exists after v4 migration
  if (shouldMigrateScheduleV4 && !templates.some((tpl) => tpl.id === 'aw-fafurion')) {
    const fafurionTpl = awById.get('aw-fafurion');
    if (fafurionTpl) {
      const valakasIdx = templates.findIndex((tpl) => tpl.id === 'aw-valakas');
      const clonedTpl: EventTemplate = {
        ...fafurionTpl,
        leadAlertMinutes: [...fafurionTpl.leadAlertMinutes],
        weeklySchedule: cloneWeeklySchedule(fafurionTpl.weeklySchedule, 'utc+3'),
      };
      if (valakasIdx >= 0) {
        templates.splice(valakasIdx, 0, clonedTpl);
      } else {
        templates.push(clonedTpl);
      }
    }
  }

  const alertLogs: AlertLogEntry[] = Array.isArray(raw.alertLogs)
    ? raw.alertLogs.slice(0, 100).map((log) => ({
        ...log,
        serverId:
          typeof log.serverId === 'string' && serverMap.has(log.serverId)
            ? log.serverId
            : fallbackServerId,
      }))
    : [];

  const validMode = (m: unknown): FarmSessionMode =>
    m === 'after-reset' || m === 'live' ? m : 'start-finish';

  const validLiveInterval = (v: unknown): 5 | 10 | 30 | 60 =>
    v === 5 || v === 30 || v === 60 ? v : 10;

  const farmConfig: FarmReportConfig | undefined =
    raw.farmConfig && typeof raw.farmConfig === 'object'
      ? {
          sourceName:
            typeof raw.farmConfig.sourceName === 'string'
              ? raw.farmConfig.sourceName.slice(0, 120)
              : '',
          reportRect: sanitizeRect(raw.farmConfig.reportRect),
          itemsRect: sanitizeRect(raw.farmConfig.itemsRect),
          mode: 'live',
          liveIntervalSec: validLiveInterval(raw.farmConfig.liveIntervalSec),
          defaultDurationMin:
            typeof raw.farmConfig.defaultDurationMin === 'number' &&
            Number.isFinite(raw.farmConfig.defaultDurationMin)
              ? Math.max(1, Math.min(720, Math.round(raw.farmConfig.defaultDurationMin)))
              : 10,
          unlimitedDuration: Boolean(raw.farmConfig.unlimitedDuration),
        }
      : undefined;

  const farmSessions: FarmSessionRecord[] | undefined = Array.isArray(raw.farmSessions)
    ? raw.farmSessions
        .filter((s): s is FarmSessionRecord => Boolean(s && typeof s === 'object' && typeof s.id === 'string'))
        .slice(0, 200)
        .map((s) => ({
          id: s.id,
          serverId:
            typeof s.serverId === 'string' && serverMap.has(s.serverId)
              ? s.serverId
              : fallbackServerId,
          mode: validMode(s.mode),
          startedAtMs: typeof s.startedAtMs === 'number' ? s.startedAtMs : Date.now(),
          endedAtMs: typeof s.endedAtMs === 'number' ? s.endedAtMs : Date.now(),
          durationSec:
            typeof s.durationSec === 'number' && Number.isFinite(s.durationSec)
              ? Math.max(1, Math.round(s.durationSec))
              : 60,
          exp: typeof s.exp === 'number' && Number.isFinite(s.exp) ? Math.max(0, Math.round(s.exp)) : 0,
          adena: typeof s.adena === 'number' && Number.isFinite(s.adena) ? Math.max(0, Math.round(s.adena)) : 0,
          trophiesCount:
            typeof s.trophiesCount === 'number' && Number.isFinite(s.trophiesCount)
              ? Math.max(0, Math.round(s.trophiesCount))
              : null,
          items: Array.isArray(s.items)
            ? s.items
                .filter((it) => it && typeof it.name === 'string' && it.name.trim())
                .map((it) => ({
                  name: it.name.trim().slice(0, 80),
                  count: typeof it.count === 'number' && Number.isFinite(it.count) ? Math.max(0, Math.round(it.count)) : 0,
                  ...(typeof it.iconDataUrl === 'string' &&
                  it.iconDataUrl.length <= 16000 &&
                  /^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(it.iconDataUrl)
                    ? { iconDataUrl: it.iconDataUrl }
                    : {}),
                }))
            : [],
          ...(typeof s.notes === 'string' && s.notes.trim() ? { notes: s.notes.slice(0, 300) } : {}),
        }))
    : undefined;

  const deviceTrackerCharIds: Record<string, string[]> = {};
  if (raw.deviceTrackerCharIds && typeof raw.deviceTrackerCharIds === 'object') {
    for (const [devId, ids] of Object.entries(raw.deviceTrackerCharIds)) {
      if (typeof devId !== 'string' || !devId.trim() || !Array.isArray(ids)) continue;
      deviceTrackerCharIds[devId] = Array.from(
        new Set(
          ids.filter(
            (id): id is string => typeof id === 'string' && validCharIds.has(id),
          ),
        ),
      );
    }
  }

  return {
    version: CURRENT_DATA_VERSION,
    servers,
    activeServerId,
    characters,
    characterGroups,
    deviceTrackerCharIds,
    timers,
    templates,
    settings,
    alertLogs,
    firedAlerts:
      raw.firedAlerts && typeof raw.firedAlerts === 'object' ? raw.firedAlerts : {},
    ...(farmConfig ? { farmConfig } : {}),
    ...(farmSessions ? { farmSessions } : {}),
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

export function parseRawStateJson(rawText: string): AppDataState | null {
  try {
    const parsed = JSON.parse(rawText) as Partial<AppDataState>;
    if (!parsed || typeof parsed !== 'object') return null;
    return sanitizeState(parsed);
  } catch {
    return null;
  }
}

export function mergeBackupData(current: AppDataState, incoming: AppDataState): AppDataState {
  const srvById = new Map(current.servers.map((s) => [s.id, s]));
  for (const s of incoming.servers) {
    srvById.set(s.id, s);
  }
  const charById = new Map(current.characters.map((c) => [c.id, c]));
  for (const ch of incoming.characters) {
    charById.set(ch.id, ch);
  }
  const groupById = new Map((current.characterGroups ?? []).map((g) => [g.id, g]));
  for (const g of incoming.characterGroups ?? []) {
    groupById.set(g.id, g);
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
    servers: Array.from(srvById.values()),
    characters: Array.from(charById.values()),
    characterGroups: Array.from(groupById.values()),
    timers: Array.from(timerById.values()),
    templates: Array.from(tplById.values()),
    alertLogs: [...current.alertLogs, ...incoming.alertLogs]
      .sort((a, b) => b.triggeredAtMs - a.triggeredAtMs)
      .slice(0, 100),
  };
}

export interface ImportCharactersOptions {
  targetServerId: string;
  sourceServerId?: string;
}

export function mergeCharactersFromBackup(
  current: AppDataState,
  incoming: AppDataState,
  options: ImportCharactersOptions,
): { nextState: AppDataState; importedCount: number; updatedCount: number } {
  const targetServer =
    current.servers.find((s) => s.id === options.targetServerId) ??
    current.servers.find((s) => s.id === current.activeServerId) ??
    current.servers[0];
  if (!targetServer) {
    return { nextState: current, importedCount: 0, updatedCount: 0 };
  }

  const filterSourceId =
    options.sourceServerId && options.sourceServerId !== 'all'
      ? options.sourceServerId
      : null;

  const candidates = incoming.characters.filter((ch) =>
    filterSourceId ? ch.serverId === filterSourceId : true,
  );

  const charById = new Map(current.characters.map((c) => [c.id, c]));
  let importedCount = 0;
  let updatedCount = 0;

  for (const ch of candidates) {
    const remapped: Character = {
      ...ch,
      serverId: targetServer.id,
      server: targetServer.name,
      premiumAccount: ch.premiumAccount
        ? { active: Boolean(ch.premiumAccount.active), expiresAtMs: ch.premiumAccount.expiresAtMs ?? null }
        : { active: false, expiresAtMs: null },
      kingRune: ch.kingRune
        ? { active: Boolean(ch.kingRune.active), expiresAtMs: ch.kingRune.expiresAtMs ?? null }
        : { active: false, expiresAtMs: null },
      customBoosts: Object.fromEntries(
        Object.entries(ch.customBoosts ?? {}).map(([k, v]) => [k, { ...v }]),
      ),
      ...(ch.tracker
        ? {
            tracker: {
              ...ch.tracker,
              consumables: ch.tracker.consumables.map((item) => ({ ...item })),
              history: ch.tracker.history.map((snap) => ({ ...snap })),
              ...(ch.tracker.captureConfig
                ? {
                    captureConfig: {
                      ...ch.tracker.captureConfig,
                      enabled: false,
                      zones: Object.fromEntries(
                        Object.entries(ch.tracker.captureConfig.zones ?? {}).map(([k, v]) => [
                          k,
                          v ? { ...v } : null,
                        ]),
                      ) as TrackerCaptureZones,
                      ...(ch.tracker.captureConfig.consumableZones
                        ? {
                            consumableZones: Object.fromEntries(
                              Object.entries(ch.tracker.captureConfig.consumableZones).map(
                                ([k, v]) => [k, v ? { ...v } : null],
                              ),
                            ),
                          }
                        : {}),
                      ...(ch.tracker.captureConfig.inventoryRect
                        ? { inventoryRect: { ...ch.tracker.captureConfig.inventoryRect } }
                        : {}),
                    },
                  }
                : {}),
            },
          }
        : {}),
    };
    if (charById.has(ch.id)) {
      updatedCount += 1;
    } else {
      importedCount += 1;
    }
    charById.set(ch.id, remapped);
  }

  const targetBonusDefs = targetServer.bonusDefinitions ?? [];
  const existingBonusIds = new Set(targetBonusDefs.map((b) => b.id));
  const usedBoostKeys = new Set<string>();
  for (const ch of candidates) {
    if (ch.kingRune?.active) usedBoostKeys.add('king_rune');
    for (const key of Object.keys(ch.customBoosts ?? {})) {
      usedBoostKeys.add(key);
    }
  }
  const sourceServers = filterSourceId
    ? incoming.servers.filter((s) => s.id === filterSourceId)
    : incoming.servers;
  const extraBonuses: ServerBonusDefinition[] = [];
  for (const srcSrv of sourceServers) {
    for (const def of srcSrv.bonusDefinitions ?? []) {
      if (usedBoostKeys.has(def.id) && !existingBonusIds.has(def.id)) {
        existingBonusIds.add(def.id);
        extraBonuses.push({ ...def });
      }
    }
  }

  const nextServers =
    extraBonuses.length > 0
      ? current.servers.map((s) =>
          s.id === targetServer.id
            ? {
                ...s,
                bonusDefinitions: [...targetBonusDefs, ...extraBonuses].slice(0, 8),
              }
            : s,
        )
      : current.servers;

  return {
    nextState: {
      ...current,
      servers: nextServers,
      characters: Array.from(charById.values()),
    },
    importedCount,
    updatedCount,
  };
}

