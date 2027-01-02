export type BuiltInSoundId =
  | 'bell'
  | 'horn'
  | 'crystal'
  | 'chime'
  | 'pulse'
  | 'alarm'
  | 'harp'
  | 'gong';

export type TimerSoundSetting = 'inherit' | BuiltInSoundId | `custom:${string}`;
export type CharacterSoundSetting = BuiltInSoundId | `custom:${string}`;

export type TimerCategory =
  | 'event'
  | 'item'
  | 'boss'
  | 'instance'
  | 'buff'
  | 'daily';

export type TimerScope = 'single' | 'multi' | 'global';

export type RepeatMode =
  | 'none'
  | 'hourly'
  | 'daily'
  | 'weekly'
  | 'weekly_schedule'
  | 'custom';

export interface WeeklySlot {
  weekday: number; // 0 = Sun, 1 = Mon, ..., 6 = Sat
  time: string; // HH:MM (24h)
}

export interface ScheduleSkipRange {
  startDate: string; // YYYY-MM-DD (inclusive, in schedule's effective timezone)
  endDate: string; // YYYY-MM-DD (inclusive, in schedule's effective timezone)
  reason?: string;
}

export interface WeeklySchedule {
  slots: WeeklySlot[];
  timezoneMode: 'server' | 'local';
  sourceTimezone?: string; // Anchored TZ key (e.g. 'utc+3', 'utc+2', 'local') so global dropdown changes never shift existing timers
  intervalWeeks?: number; // e.g. 2 for biweekly events such as Осады
  anchorDate?: string; // YYYY-MM-DD date inside an active week (e.g. '2026-12-28')
  skipRanges?: ScheduleSkipRange[]; // Temporary date-range cancellations (inclusive)
}

export type TimerStatus = 'active' | 'paused' | 'completed';

export type CrestKey = 'warrior' | 'mage' | 'archer' | 'monogram';

export interface CharacterBoostStatus {
  active: boolean;
  expiresAtMs: number | null;
}

export type ServerChronicle = 'main' | 'essence';

export interface ServerBonusDefinition {
  id: string;
  label: string;
  colorHex: string;
  quickDays: number; // e.g. 30
  quickMode: 'add' | 'set'; // add to active expiry or replace from now
  inputMode: 'date' | 'duration'; // datetime-local or days/hours/minutes
}

export interface ServerProfile {
  id: string;
  name: string;
  region?: string;
  chronicle?: ServerChronicle;
  bonusDefinitions?: ServerBonusDefinition[];
  colorHex: string;
  defaultLoginUrl: string;
  defaultTimezone: string;
  websiteUrl?: string;
  notes?: string;
  hiddenTemplateIds?: string[];
  createdAtMs: number;
}

export type CharacterCombatType = 'physical' | 'magic' | 'hybrid';

export type ConsumableTrackingMode = 'auto' | 'slot_ocr' | 'inventory' | 'timer' | 'manual';

export interface CharacterConsumableEntry {
  id: string;
  name: string;
  count: number;
  lowThreshold?: number;
  trackingMode?: ConsumableTrackingMode;
  linkedTimerId?: string;
  consumePerCycle?: number;
  trackCooldown?: boolean;
  lastSyncedAtMs?: number;
  lastSyncedSource?: 'slot_ocr' | 'inventory' | 'timer';
}

export interface CharacterTrackerSnapshot {
  id: string;
  recordedAtMs: number;
  level: number;
  expPercent: number;
  expRaw?: number | null;
  adena: number;
  coins: number;
  soulshots?: number | null;
  spiritshots?: number | null;
  note?: string;
}

export type TrackerScanField =
  | 'level'
  | 'expPercent'
  | 'expRaw'
  | 'adena'
  | 'coins'
  | 'soulshots'
  | 'spiritshots';

export interface TrackerCaptureZones {
  level?: NormalizedRect | null;
  expPercent?: NormalizedRect | null;
  expRaw?: NormalizedRect | null;
  adena?: NormalizedRect | null;
  coins?: NormalizedRect | null;
  soulshots?: NormalizedRect | null;
  spiritshots?: NormalizedRect | null;
}

export interface TrackerCaptureConfig {
  sourceName?: string;
  intervalSec: number; // 2..300
  enabled?: boolean;
  zones: TrackerCaptureZones;
  consumableZones?: Record<string, NormalizedRect | null>;
  inventoryRect?: NormalizedRect | null;
  syncInventoryOnPoll?: boolean;
}

export interface CharacterTrackerState {
  combatType?: CharacterCombatType;
  expPercent: number; // 0..100
  expRaw?: number | null;
  adena: number;
  coins: number; // Einhasad coins (Main) or L-coins (Essence)
  soulshots: number; // for physical / hybrid
  soulshotsLowThreshold?: number;
  spiritshots: number; // for magic / hybrid
  spiritshotsLowThreshold?: number;
  consumables: CharacterConsumableEntry[];
  history: CharacterTrackerSnapshot[];
  captureConfig?: TrackerCaptureConfig;
  updatedAtMs: number;
}

export interface Character {
  id: string;
  serverId?: string;
  name: string;
  server: string;
  charClass: string;
  level: number;
  colorHex: string;
  crest: CrestKey;
  soundPreset: CharacterSoundSetting;
  volume: number; // 0..100
  muted: boolean;
  premiumAccount?: CharacterBoostStatus;
  kingRune?: CharacterBoostStatus; // Legacy alias synced with customBoosts['king_rune']
  customBoosts?: Record<string, CharacterBoostStatus>;
  tracker?: CharacterTrackerState;
  notes: string;
  createdAtMs: number;
}

export interface TimerItem {
  id: string;
  serverId?: string;
  title: string;
  category: TimerCategory;
  scope: TimerScope;
  characterIds: string[];
  targetTimeMs: number;
  durationSec: number;
  repeatMode: RepeatMode;
  repeatIntervalSec: number;
  alignToTopOfHour?: boolean;
  weeklySchedule?: WeeklySchedule;
  leadAlertMinutes: number[];
  soundPreset: TimerSoundSetting;
  alertEnabled: boolean; // Popup / overlay / push notifications enabled
  soundEnabled?: boolean; // Audio chime enabled (default true; can be false while keeping popup notifications)
  status: TimerStatus;
  pausedRemainingSec: number;
  notes: string;
  createdAtMs: number;
}

export interface AlertLogEntry {
  id: string;
  serverId?: string;
  timerId: string;
  timerTitle: string;
  characterNames: string;
  alertType: 'lead' | 'expired';
  leadMinutes: number;
  soundLabel: string;
  triggeredAtMs: number;
}

export interface CustomAudioMeta {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  createdAtMs: number;
}

export type OverlayCorner = 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';
export type UiTheme = 'l2' | 'default';

export interface AppSettings {
  uiTheme?: UiTheme; // 'l2' (default) = Lineage 2 client UI style, 'default' = classic flat dark slate
  globalVolume: number; // 0..100
  globalMuted: boolean;
  defaultSound: BuiltInSoundId;
  defaultLeadMinutes: number[];
  queueCharacterSounds: boolean;
  browserNotifications: boolean;
  overlayNotifications: boolean;
  overlayDurationSec: number; // 3..15
  overlayCorner: OverlayCorner;
  quietHoursEnabled: boolean;
  quietHoursStart: string; // HH:MM
  quietHoursEnd: string; // HH:MM
  repeatExpiredAlert: boolean;
  alertRepeatSec: number;
  serverTimezone: string; // Default server TZ when creating new events (e.g. 'utc+3')
  displayTimezone: string; // User's own chosen display TZ ('local' | 'utc+2' | 'utc+3' | etc.)
  boostWarningHours: number; // Yellow highlight threshold in hours (default 72)
  boostUrgentHours: number; // Orange highlight threshold in hours (default 24)
  boostCriticalHours: number; // Red highlight threshold in hours (default 1)
}

export interface NormalizedRect {
  x: number; // 0..1
  y: number; // 0..1
  w: number; // 0..1
  h: number; // 0..1
}

export type FarmSessionMode = 'start-finish' | 'after-reset' | 'live';

export interface FarmItemEntry {
  name: string;
  count: number;
  iconDataUrl?: string;
}

export interface FarmReportSnapshot {
  capturedAtMs: number;
  exp: number | null;
  adena: number | null;
  trophiesCount: number | null;
  playTimeMinutes: number | null;
  items: FarmItemEntry[];
}

export interface FarmSessionRecord {
  id: string;
  serverId: string;
  mode: FarmSessionMode;
  startedAtMs: number;
  endedAtMs: number;
  durationSec: number;
  exp: number;
  adena: number;
  trophiesCount: number | null;
  items: FarmItemEntry[];
  notes?: string;
}

export interface FarmReportConfig {
  sourceName: string;
  reportRect: NormalizedRect | null;
  itemsRect: NormalizedRect | null;
  mode: FarmSessionMode;
  liveIntervalSec: 5 | 10 | 30 | 60;
  defaultDurationMin: number;
  unlimitedDuration?: boolean;
}

export interface CharacterGroup {
  id: string;
  serverId: string;
  name: string;
  colorHex: string;
  characterIds: string[];
  createdAtMs: number;
}

export interface AppDataState {
  version: number;
  servers: ServerProfile[];
  activeServerId: string;
  characters: Character[];
  characterGroups?: CharacterGroup[];
  deviceTrackerCharIds?: Record<string, string[]>;
  timers: TimerItem[];
  templates: EventTemplate[];
  settings: AppSettings;
  alertLogs: AlertLogEntry[];
  firedAlerts: Record<string, number>;
  farmConfig?: FarmReportConfig;
  farmSessions?: FarmSessionRecord[];
}

export type ActiveView =
  | 'overview'
  | 'calendar'
  | 'timers'
  | 'tracker'
  | 'cloud'
  | 'characters'
  | 'servers'
  | 'sounds'
  | 'templates'
  | 'farm'
  | 'data';

export interface EventTemplate {
  id: string;
  serverId?: string; // undefined = shared across all servers
  title: string;
  category: TimerCategory;
  defaultDurationSec: number;
  repeatMode: RepeatMode;
  repeatIntervalSec: number;
  alignToTopOfHour?: boolean;
  weeklySchedule?: WeeklySchedule;
  leadAlertMinutes: number[];
  recommendedSound: BuiltInSoundId;
  description: string;
  hidden?: boolean;
}
