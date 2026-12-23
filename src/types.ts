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

export interface WeeklySchedule {
  slots: WeeklySlot[];
  timezoneMode: 'server' | 'local';
  sourceTimezone?: string; // Anchored TZ key (e.g. 'utc+3', 'utc+2', 'local') so global dropdown changes never shift existing timers
}

export type TimerStatus = 'active' | 'paused' | 'completed';

export type CrestKey = 'warrior' | 'mage' | 'archer' | 'monogram';

export interface CharacterBoostStatus {
  active: boolean;
  expiresAtMs: number | null;
}

export interface Character {
  id: string;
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
  kingRune?: CharacterBoostStatus;
  notes: string;
  createdAtMs: number;
}

export interface TimerItem {
  id: string;
  title: string;
  category: TimerCategory;
  scope: TimerScope;
  characterIds: string[];
  targetTimeMs: number;
  durationSec: number;
  repeatMode: RepeatMode;
  repeatIntervalSec: number;
  weeklySchedule?: WeeklySchedule;
  leadAlertMinutes: number[];
  soundPreset: TimerSoundSetting;
  alertEnabled: boolean;
  status: TimerStatus;
  pausedRemainingSec: number;
  notes: string;
  createdAtMs: number;
}

export interface AlertLogEntry {
  id: string;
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

export interface AppSettings {
  globalVolume: number; // 0..100
  globalMuted: boolean;
  defaultSound: BuiltInSoundId;
  defaultLeadMinutes: number[];
  queueCharacterSounds: boolean;
  browserNotifications: boolean;
  quietHoursEnabled: boolean;
  quietHoursStart: string; // HH:MM
  quietHoursEnd: string; // HH:MM
  repeatExpiredAlert: boolean;
  alertRepeatSec: number;
  serverTimezone: string; // Default server TZ when creating new events (e.g. 'utc+3')
  displayTimezone: string; // User's own chosen display TZ ('local' | 'utc+2' | 'utc+3' | etc.)
}

export interface AppDataState {
  version: number;
  characters: Character[];
  timers: TimerItem[];
  templates: EventTemplate[];
  settings: AppSettings;
  alertLogs: AlertLogEntry[];
  firedAlerts: Record<string, number>;
}

export type ActiveView =
  | 'overview'
  | 'calendar'
  | 'timers'
  | 'characters'
  | 'sounds'
  | 'templates'
  | 'data';

export interface EventTemplate {
  id: string;
  title: string;
  category: TimerCategory;
  defaultDurationSec: number;
  repeatMode: RepeatMode;
  repeatIntervalSec: number;
  weeklySchedule?: WeeklySchedule;
  leadAlertMinutes: number[];
  recommendedSound: BuiltInSoundId;
  description: string;
  hidden?: boolean;
}
