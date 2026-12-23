import type {
  BuiltInSoundId,
  CrestKey,
  EventTemplate,
  RepeatMode,
  ServerBonusDefinition,
  ServerChronicle,
  TimerCategory,
} from './types';

export const CHRONICLE_LABELS: Record<ServerChronicle, string> = {
  main: 'Lineage 2 Main',
  essence: 'Lineage 2 Essence',
};

export const CHRONICLE_SHORT_LABELS: Record<ServerChronicle, string> = {
  main: 'Main',
  essence: 'Essence',
};

export const DEFAULT_KING_RUNE_BONUS: ServerBonusDefinition = {
  id: 'king_rune',
  label: 'Руны королей',
  colorHex: '#5B8DEF',
  quickDays: 30,
  quickMode: 'set',
  inputMode: 'duration',
};

export const CATEGORY_LABELS: Record<TimerCategory, string> = {
  event: 'Событие',
  item: 'Предмет',
  boss: 'Рейд-босс',
  instance: 'Инстанс',
  buff: 'Бафф / Эликсир',
  daily: 'Ежедневное',
};

export const CATEGORY_PLURAL_LABELS: Record<TimerCategory, string> = {
  event: 'События',
  item: 'Предметы',
  boss: 'Рейд-боссы',
  instance: 'Инстансы',
  buff: 'Баффы',
  daily: 'Ежедневные',
};

export const REPEAT_LABELS: Record<RepeatMode, string> = {
  none: 'Один раз',
  weekly_schedule: 'По дням недели',
  hourly: 'Каждый час',
  daily: 'Ежедневно',
  weekly: 'Еженедельно',
  custom: 'Свой интервал',
};

export interface SoundPresetMeta {
  id: BuiltInSoundId;
  label: string;
  description: string;
  durationHint: string;
}

export const BUILT_IN_SOUNDS: SoundPresetMeta[] = [
  {
    id: 'bell',
    label: 'Колокол Адена',
    description: 'Глубокий бронзовый удар с долгим затуханием',
    durationHint: '1.8 с',
  },
  {
    id: 'horn',
    label: 'Горн осады',
    description: 'Низкий двухосцилляторный призыв к сбору отряда',
    durationHint: '1.9 с',
  },
  {
    id: 'crystal',
    label: 'Кристалл',
    description: 'Светлое переливчатое трезвучие для баффов и рун',
    durationHint: '1.3 с',
  },
  {
    id: 'chime',
    label: 'Перезвон',
    description: 'Мягкий тройной сигнал для обычных напоминаний',
    durationHint: '1.0 с',
  },
  {
    id: 'pulse',
    label: 'Импульс',
    description: 'Чёткие ритмичные сигналы, заметные поверх игры',
    durationHint: '0.9 с',
  },
  {
    id: 'alarm',
    label: 'Тревога',
    description: 'Срочный двойной сигнал для истекающих предметов',
    durationHint: '1.2 с',
  },
  {
    id: 'harp',
    label: 'Арфа',
    description: 'Спокойный восходящий перебор для фонового контроля',
    durationHint: '1.4 с',
  },
  {
    id: 'gong',
    label: 'Гонг',
    description: 'Мощный резонансный удар для рейд-боссов',
    durationHint: '2.2 с',
  },
];

export const LEAD_TIME_OPTIONS: { minutes: number; label: string }[] = [
  { minutes: 1, label: '1 мин' },
  { minutes: 5, label: '5 мин' },
  { minutes: 15, label: '15 мин' },
  { minutes: 30, label: '30 мин' },
  { minutes: 60, label: '1 ч' },
  { minutes: 180, label: '3 ч' },
  { minutes: 1440, label: '24 ч' },
];

export const DURATION_PRESETS: { label: string; seconds: number }[] = [
  { label: '15 мин', seconds: 900 },
  { label: '30 мин', seconds: 1800 },
  { label: '1 ч', seconds: 3600 },
  { label: '2 ч', seconds: 7200 },
  { label: '6 ч', seconds: 21600 },
  { label: '12 ч', seconds: 43200 },
  { label: '24 ч', seconds: 86400 },
  { label: '3 дн', seconds: 259200 },
  { label: '7 дн', seconds: 604800 },
  { label: '30 дн', seconds: 2592000 },
];

export const CHARACTER_COLORS: string[] = [
  '#D4A14A', // antique gold
  '#5B8DEF', // sapphire
  '#38B28B', // jade emerald
  '#E06C75', // muted crimson
  '#A78BFA', // amethyst
  '#38BDF8', // ice cyan
  '#F59E0B', // amber
  '#94A3B8', // steel slate
];

export const CREST_OPTIONS: { key: CrestKey; label: string; imageSrc?: string }[] = [
  {
    key: 'warrior',
    label: 'Меч и щит',
    imageSrc: '/src/assets/images/char_warrior_crest_1797965621089.jpg',
  },
  {
    key: 'mage',
    label: 'Посох',
    imageSrc: '/src/assets/images/char_mage_crest_1797965620445.jpg',
  },
  {
    key: 'archer',
    label: 'Лук',
    imageSrc: '/src/assets/images/char_archer_crest_1797965621358.jpg',
  },
  {
    key: 'monogram',
    label: 'Монограмма',
  },
];

export const HERO_BANNER_SRC = '/src/assets/images/hero_chronometer_bg_1797965621282.jpg';

export const L2_CLASSES_MAIN: string[] = [
  'Рыцарь Феникса Сигеля (Sigel Phoenix Knight)',
  'Рыцарь Ада Сигеля (Sigel Hell Knight)',
  'Храмовник Евы Сигеля (Sigel Eva’s Templar)',
  'Храмовник Шилен Сигеля (Sigel Shillien Templar)',
  'Рыцарь Смерти Сигеля (Sigel Death Knight)',
  'Дуэлист Тира (Tyrr Duelist)',
  'Полководец Тира (Tyrr Dreadnought)',
  'Титан Тира (Tyrr Titan)',
  'Аватар Тира (Tyrr Grand Khavatari)',
  'Мастер Тира (Tyrr Maestro)',
  'Каратель Тира (Tyrr Doombringer)',
  'Авантюрист Одала (Othell Adventurer)',
  'Странник Ветра Одала (Othell Wind Rider)',
  'Призрачный Охотник Одала (Othell Ghost Hunter)',
  'Кладоискатель Одала (Othell Fortune Seeker)',
  'Снайпер Эура (Yul Sagittarius)',
  'Страж Лунного Света Эура (Yul Moonlight Sentinel)',
  'Страж Теней Эура (Yul Ghost Sentinel)',
  'Диверсант Эура (Yul Trickster)',
  'Архимаг Фео (Feoh Archmage)',
  'Пожиратель Душ Фео (Feoh Soultaker)',
  'Магистр Магии Фео (Feoh Mystic Muse)',
  'Повелитель Бури Фео (Feoh Storm Screamer)',
  'Инквизитор Фео (Feoh Soul Hound)',
  'Апостол Иса (Iss Hierophant)',
  'Виртуоз Иса (Iss Sword Muse)',
  'Призрачный Танцор Иса (Iss Spectral Dancer)',
  'Деспот Иса (Iss Dominator)',
  'Глас Судьбы Иса (Iss Doomcryer)',
  'Чернокнижник Веньо (Wynn Arcana Lord)',
  'Мастер Стихий Веньо (Wynn Elemental Master)',
  'Владыка Теней Веньо (Wynn Spectral Master)',
  'Кардинал Альгиза (Aeore Cardinal)',
  'Жрец Евы Альгиза (Aeore Eva’s Saint)',
  'Жрец Шилен Альгиза (Aeore Shillien Saint)',
  'Громовержец Сайхи (Sayha’s Seer)',
  'Заступник Сайхи (Eviscerator)',
  'Мастер Иллюзий Эртэи (Ertias)',
  'Блеск (Shine Maker)',
];

export const L2_CLASSES_ESSENCE: string[] = [
  'Рыцарь Феникса (Phoenix Knight)',
  'Рыцарь Ада (Hell Knight)',
  'Храмовник Евы (Eva’s Templar)',
  'Храмовник Шилен (Shillien Templar)',
  'Рыцарь Смерти (Death Knight)',
  'Дуэлист (Duelist)',
  'Полководец (Dreadnought)',
  'Титан (Titan)',
  'Аватар (Grand Khavatari)',
  'Мастер (Maestro)',
  'Авантюрист (Adventurer)',
  'Странник Ветра (Wind Rider)',
  'Призрачный Охотник (Ghost Hunter)',
  'Кладоискатель (Fortune Seeker)',
  'Ассасин (Assassin)',
  'Снайпер (Sagittarius)',
  'Страж Лунного Света (Moonlight Sentinel)',
  'Страж Теней (Ghost Sentinel)',
  'Диверсант (Trickster)',
  'Сильф (Sylph)',
  'Авангард (Vanguard)',
  'Архимаг (Archmage)',
  'Пожиратель Душ (Soultaker)',
  'Магистр Магии (Mystic Muse)',
  'Повелитель Бури (Storm Screamer)',
  'Каратель (Doombringer)',
  'Инквизитор (Soul Hound)',
  'Чернокнижник (Arcana Lord)',
  'Мастер Стихий (Elemental Master)',
  'Владыка Теней (Spectral Master)',
  'Апостол (Hierophant)',
  'Виртуоз (Sword Muse)',
  'Призрачный Танцор (Spectral Dancer)',
  'Деспот (Dominator)',
  'Глас Судьбы (Doomcryer)',
  'Кардинал (Cardinal)',
  'Жрец Евы (Eva’s Saint)',
  'Жрец Шилен (Shillien Saint)',
  'Громовержец Сайхи (Storm Blaster)',
  'Высший Эльф — Хранитель (Divine Templar)',
  'Высший Эльф — Мастер Стихий (Elemental Weaver)',
  'Самурай (Samurai)',
  'Роза Вайн (Rose Vain)',
];

export const L2_CLASSES: string[] = L2_CLASSES_MAIN;

export function getClassesForChronicle(chronicle?: ServerChronicle): string[] {
  return chronicle === 'essence' ? L2_CLASSES_ESSENCE : L2_CLASSES_MAIN;
}

/**
 * Verbatim schedules sourced from:
 * - https://arcaneworld.biz/news/417 (Epic Bosses, GMT+3)
 * - https://arcaneworld.net/news/420 (Cross-Server PvP Events, GMT+3)
 * - https://arcaneworld.biz/news/413 (GoD Updates: Catacombs, Lilith vs. Anakim, Fort Capture EU/BR, GMT+3)
 * - https://arcaneworld.net/news/416 (Snowball Showdown New Year Event 2026–2027, GMT+3)
 */
export const ARCANEWORLD_EVENT_TEMPLATES: EventTemplate[] = [
  // === news/417: Epic Bosses (Mon/Wed evening + Tue/Thu night, GMT+3) ===
  {
    id: 'aw-epic-zone-open',
    title: 'Эпик-зона: открытие (кросс-сервер)',
    category: 'boss',
    defaultDurationSec: 24 * 3600,
    repeatMode: 'weekly_schedule',
    repeatIntervalSec: 0,
    weeklySchedule: {
      slots: [
        { weekday: 1, time: '21:45' },
        { weekday: 2, time: '01:45' },
        { weekday: 3, time: '21:45' },
        { weekday: 4, time: '01:45' },
      ],
      timezoneMode: 'server',
      sourceTimezone: 'utc+3',
    },
    leadAlertMinutes: [15, 5],
    recommendedSound: 'horn',
    description: 'ArcaneWorld GoD (news/417): вход в кросс-серверную зону эпик-боссов открывается за 15 мин до старта. Время GMT+3.',
  },
  {
    id: 'aw-epic-start',
    title: 'Эпик-боссы: старт события',
    category: 'boss',
    defaultDurationSec: 24 * 3600,
    repeatMode: 'weekly_schedule',
    repeatIntervalSec: 0,
    weeklySchedule: {
      slots: [
        { weekday: 1, time: '22:00' },
        { weekday: 2, time: '02:00' },
        { weekday: 3, time: '22:00' },
        { weekday: 4, time: '02:00' },
      ],
      timezoneMode: 'server',
      sourceTimezone: 'utc+3',
    },
    leadAlertMinutes: [15, 5, 1],
    recommendedSound: 'gong',
    description: 'ArcaneWorld GoD (news/417): начало события эпических боссов (Пн/Ср 22:00, Вт/Чт 02:00 GMT+3).',
  },
  {
    id: 'aw-boss-taklacan',
    title: 'Taklacan (эпик)',
    category: 'boss',
    defaultDurationSec: 24 * 3600,
    repeatMode: 'weekly_schedule',
    repeatIntervalSec: 0,
    weeklySchedule: {
      slots: [
        { weekday: 1, time: '22:10' },
        { weekday: 2, time: '02:10' },
        { weekday: 3, time: '22:10' },
        { weekday: 4, time: '02:10' },
      ],
      timezoneMode: 'server',
      sourceTimezone: 'utc+3',
    },
    leadAlertMinutes: [5, 1],
    recommendedSound: 'gong',
    description: 'ArcaneWorld GoD (news/417): Пн/Ср 22:10, Вт/Чт 02:10 (GMT+3).',
  },
  {
    id: 'aw-boss-orfen-ramona',
    title: 'Orfen, Ramona (эпики)',
    category: 'boss',
    defaultDurationSec: 24 * 3600,
    repeatMode: 'weekly_schedule',
    repeatIntervalSec: 0,
    weeklySchedule: {
      slots: [
        { weekday: 1, time: '22:20' },
        { weekday: 2, time: '02:20' },
        { weekday: 3, time: '22:20' },
        { weekday: 4, time: '02:20' },
      ],
      timezoneMode: 'server',
      sourceTimezone: 'utc+3',
    },
    leadAlertMinutes: [5, 1],
    recommendedSound: 'gong',
    description: 'ArcaneWorld GoD (news/417): Пн/Ср 22:20, Вт/Чт 02:20 (GMT+3).',
  },
  {
    id: 'aw-boss-guillotine',
    title: 'Guillotine (эпик)',
    category: 'boss',
    defaultDurationSec: 24 * 3600,
    repeatMode: 'weekly_schedule',
    repeatIntervalSec: 0,
    weeklySchedule: {
      slots: [
        { weekday: 1, time: '22:30' },
        { weekday: 2, time: '02:30' },
        { weekday: 3, time: '22:30' },
        { weekday: 4, time: '02:30' },
      ],
      timezoneMode: 'server',
      sourceTimezone: 'utc+3',
    },
    leadAlertMinutes: [5, 1],
    recommendedSound: 'gong',
    description: 'ArcaneWorld GoD (news/417): Пн/Ср 22:30, Вт/Чт 02:30 (GMT+3).',
  },
  {
    id: 'aw-boss-chaos-aq',
    title: 'Chaos Golem #17, #18 и Queen Ant',
    category: 'boss',
    defaultDurationSec: 24 * 3600,
    repeatMode: 'weekly_schedule',
    repeatIntervalSec: 0,
    weeklySchedule: {
      slots: [
        { weekday: 1, time: '22:40' },
        { weekday: 2, time: '02:40' },
        { weekday: 3, time: '22:40' },
        { weekday: 4, time: '02:40' },
      ],
      timezoneMode: 'server',
      sourceTimezone: 'utc+3',
    },
    leadAlertMinutes: [5, 1],
    recommendedSound: 'bell',
    description: 'ArcaneWorld GoD (news/417): Пн/Ср 22:40, Вт/Чт 02:40 (GMT+3).',
  },
  {
    id: 'aw-boss-harnak',
    title: "Enhanced Harnak's Wraith",
    category: 'boss',
    defaultDurationSec: 24 * 3600,
    repeatMode: 'weekly_schedule',
    repeatIntervalSec: 0,
    weeklySchedule: {
      slots: [
        { weekday: 1, time: '22:45' },
        { weekday: 2, time: '02:45' },
        { weekday: 3, time: '22:45' },
        { weekday: 4, time: '02:45' },
      ],
      timezoneMode: 'server',
      sourceTimezone: 'utc+3',
    },
    leadAlertMinutes: [5, 1],
    recommendedSound: 'gong',
    description: 'ArcaneWorld GoD (news/417): Пн/Ср 22:45, Вт/Чт 02:45 (GMT+3).',
  },
  {
    id: 'aw-boss-dartanion-spicula',
    title: 'Mutant Dartanion, Spicula Zero, Garden Warrior Captain',
    category: 'boss',
    defaultDurationSec: 24 * 3600,
    repeatMode: 'weekly_schedule',
    repeatIntervalSec: 0,
    weeklySchedule: {
      slots: [
        { weekday: 1, time: '22:50' },
        { weekday: 2, time: '02:50' },
        { weekday: 3, time: '22:50' },
        { weekday: 4, time: '02:50' },
      ],
      timezoneMode: 'server',
      sourceTimezone: 'utc+3',
    },
    leadAlertMinutes: [5, 1],
    recommendedSound: 'gong',
    description: 'ArcaneWorld GoD (news/417): Пн/Ср 22:50, Вт/Чт 02:50 (GMT+3).',
  },
  {
    id: 'aw-boss-baium',
    title: 'Baium (эпик)',
    category: 'boss',
    defaultDurationSec: 24 * 3600,
    repeatMode: 'weekly_schedule',
    repeatIntervalSec: 0,
    weeklySchedule: {
      slots: [
        { weekday: 1, time: '23:00' },
        { weekday: 2, time: '03:00' },
        { weekday: 3, time: '23:00' },
        { weekday: 4, time: '03:00' },
      ],
      timezoneMode: 'server',
      sourceTimezone: 'utc+3',
    },
    leadAlertMinutes: [15, 5, 1],
    recommendedSound: 'gong',
    description: 'ArcaneWorld GoD (news/417): Пн/Ср 23:00, Вт/Чт 03:00 (GMT+3). Деспаун остальных боссов в 23:10 / 03:10, конец в 23:25 / 03:25.',
  },
  {
    id: 'aw-boss-despawn',
    title: 'Эпик-боссы: деспаун оставшихся',
    category: 'boss',
    defaultDurationSec: 24 * 3600,
    repeatMode: 'weekly_schedule',
    repeatIntervalSec: 0,
    weeklySchedule: {
      slots: [
        { weekday: 1, time: '23:10' },
        { weekday: 2, time: '03:10' },
        { weekday: 3, time: '23:10' },
        { weekday: 4, time: '03:10' },
      ],
      timezoneMode: 'server',
      sourceTimezone: 'utc+3',
    },
    leadAlertMinutes: [5],
    recommendedSound: 'alarm',
    description: 'ArcaneWorld GoD (news/417): исчезновение оставшихся боссов. Завершение события в 23:25 / 03:25 (GMT+3).',
  },

  // === news/420: Cross-Server PvP Events (Tue/Thu evening + Wed/Fri night, GMT+3) ===
  {
    id: 'aw-pvp-zone-open',
    title: 'Кросс-сервер PvP: вход в зону',
    category: 'event',
    defaultDurationSec: 24 * 3600,
    repeatMode: 'weekly_schedule',
    repeatIntervalSec: 0,
    weeklySchedule: {
      slots: [
        { weekday: 2, time: '22:00' },
        { weekday: 3, time: '02:20' },
        { weekday: 4, time: '22:00' },
        { weekday: 5, time: '02:20' },
      ],
      timezoneMode: 'server',
      sourceTimezone: 'utc+3',
    },
    leadAlertMinutes: [15, 5],
    recommendedSound: 'horn',
    description: 'ArcaneWorld GoD (news/420): открытие кросс-серверной PvP-зоны (Вт/Чт 22:00, Ср/Пт 02:20 GMT+3).',
  },
  {
    id: 'aw-pvp-ctp',
    title: 'Capture The Point (регистрация)',
    category: 'event',
    defaultDurationSec: 24 * 3600,
    repeatMode: 'weekly_schedule',
    repeatIntervalSec: 0,
    weeklySchedule: {
      slots: [
        { weekday: 2, time: '22:05' },
        { weekday: 3, time: '02:25' },
        { weekday: 4, time: '22:05' },
        { weekday: 5, time: '02:25' },
      ],
      timezoneMode: 'server',
      sourceTimezone: 'utc+3',
    },
    leadAlertMinutes: [5, 1],
    recommendedSound: 'pulse',
    description: 'ArcaneWorld GoD (news/420): регистрация 22:05 / 02:25, бой начинается в 22:10 / 02:30 (GMT+3).',
  },
  {
    id: 'aw-pvp-clash',
    title: 'Clash of Four (регистрация)',
    category: 'event',
    defaultDurationSec: 24 * 3600,
    repeatMode: 'weekly_schedule',
    repeatIntervalSec: 0,
    weeklySchedule: {
      slots: [
        { weekday: 2, time: '22:30' },
        { weekday: 3, time: '02:50' },
        { weekday: 4, time: '22:30' },
        { weekday: 5, time: '02:50' },
      ],
      timezoneMode: 'server',
      sourceTimezone: 'utc+3',
    },
    leadAlertMinutes: [5, 1],
    recommendedSound: 'pulse',
    description: 'ArcaneWorld GoD (news/420): регистрация 22:30 / 02:50, бой начинается в 22:35 / 02:55 (GMT+3).',
  },
  {
    id: 'aw-pvp-throne',
    title: 'Throne Battle (регистрация)',
    category: 'event',
    defaultDurationSec: 24 * 3600,
    repeatMode: 'weekly_schedule',
    repeatIntervalSec: 0,
    weeklySchedule: {
      slots: [
        { weekday: 2, time: '22:55' },
        { weekday: 3, time: '03:15' },
        { weekday: 4, time: '22:55' },
        { weekday: 5, time: '03:15' },
      ],
      timezoneMode: 'server',
      sourceTimezone: 'utc+3',
    },
    leadAlertMinutes: [5, 1],
    recommendedSound: 'horn',
    description: 'ArcaneWorld GoD (news/420): регистрация 22:55 / 03:15, бой начинается в 23:00 / 03:20 (GMT+3).',
  },

  // === news/413: ArcaneWorld GoD Updates (GMT+3) ===
  {
    id: 'aw-fort-capture-eu',
    title: 'Fort Capture PvP (GoD Europe)',
    category: 'event',
    defaultDurationSec: 24 * 3600,
    repeatMode: 'weekly_schedule',
    repeatIntervalSec: 0,
    weeklySchedule: {
      slots: [
        { weekday: 1, time: '16:00' },
        { weekday: 2, time: '16:00' },
        { weekday: 3, time: '16:00' },
        { weekday: 4, time: '16:00' },
      ],
      timezoneMode: 'server',
      sourceTimezone: 'utc+3',
    },
    leadAlertMinutes: [15, 5],
    recommendedSound: 'horn',
    description: 'ArcaneWorld GoD (news/413): Пн–Чт в 16:00 (GMT+3) для GoD Europe (вместо полевых боссов в 16:00).',
  },
  {
    id: 'aw-fort-capture-br',
    title: 'Fort Capture PvP (GoD Brazil)',
    category: 'event',
    defaultDurationSec: 24 * 3600,
    repeatMode: 'weekly_schedule',
    repeatIntervalSec: 0,
    weeklySchedule: {
      slots: [
        { weekday: 1, time: '23:00' },
        { weekday: 2, time: '23:00' },
        { weekday: 3, time: '23:00' },
        { weekday: 4, time: '23:00' },
      ],
      timezoneMode: 'server',
      sourceTimezone: 'utc+3',
    },
    leadAlertMinutes: [15, 5],
    recommendedSound: 'horn',
    description: 'ArcaneWorld GoD (news/413): Пн–Чт в 23:00 (GMT+3) для GoD Brazil (вместо полевых боссов в 00:00).',
  },
  {
    id: 'aw-catacombs',
    title: 'Катакомбы (вход 19:00–19:45)',
    category: 'instance',
    defaultDurationSec: 24 * 3600,
    repeatMode: 'weekly_schedule',
    repeatIntervalSec: 0,
    weeklySchedule: {
      slots: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, time: '19:00' })),
      timezoneMode: 'server',
      sourceTimezone: 'utc+3',
    },
    leadAlertMinutes: [15, 5],
    recommendedSound: 'bell',
    description: 'ArcaneWorld GoD (news/413): окно доступа в Катакомбы 19:00–19:45 (GMT+3).',
  },
  {
    id: 'aw-lilith-anakim',
    title: 'Lilith vs. Anakim (регистрация)',
    category: 'event',
    defaultDurationSec: 24 * 3600,
    repeatMode: 'weekly_schedule',
    repeatIntervalSec: 0,
    weeklySchedule: {
      slots: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, time: '19:45' })),
      timezoneMode: 'server',
      sourceTimezone: 'utc+3',
    },
    leadAlertMinutes: [15, 5, 1],
    recommendedSound: 'chime',
    description: 'ArcaneWorld GoD (news/413): начало регистрации на ивент Lilith vs. Anakim в 19:45 (GMT+3).',
  },

  // === news/416: Snowball Showdown (New Year Event 2026–2027, Dec 21 – Jan 18) ===
  {
    id: 'aw-snowball-alpaca',
    title: 'Snowball Showdown: Снежная Альпака',
    category: 'event',
    defaultDurationSec: 3600,
    repeatMode: 'hourly',
    repeatIntervalSec: 3600,
    leadAlertMinutes: [10, 5, 1],
    recommendedSound: 'crystal',
    description:
      'ArcaneWorld (news/416, 21.12.2026–18.01.2027): Снежная Альпака появляется каждый час (уходит через 30 мин). Бить только снежками, мин. урон 0.1%, 1 пак наград на аккаунт в день. Уровни: Main 128+, Essence EU 120+, GoD EU/BR 87+.',
  },
  {
    id: 'aw-snowball-reset',
    title: 'Snowball Showdown: сброс лимитов',
    category: 'daily',
    defaultDurationSec: 24 * 3600,
    repeatMode: 'weekly_schedule',
    repeatIntervalSec: 0,
    weeklySchedule: {
      slots: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, time: '06:30' })),
      timezoneMode: 'server',
      sourceTimezone: 'utc+3',
    },
    leadAlertMinutes: [30, 5],
    recommendedSound: 'chime',
    description:
      'ArcaneWorld (news/416, 21.12.2026–18.01.2027): ежедневный сброс в 06:30 (GMT+3) — лимит 100 шт. каждого ивент-предмета (снежинка, уголь, ветки, морковь, шарф) и 1 награда со Снежной Альпаки на аккаунт.',
  },
  {
    id: 'aw-cc-bosses',
    title: 'ЦЦ боссы',
    category: 'boss',
    defaultDurationSec: 24 * 3600,
    repeatMode: 'weekly_schedule',
    repeatIntervalSec: 0,
    weeklySchedule: {
      slots: [
        { weekday: 1, time: '20:10' },
        { weekday: 2, time: '00:00' },
        { weekday: 2, time: '20:10' },
        { weekday: 3, time: '00:00' },
        { weekday: 3, time: '20:10' },
        { weekday: 4, time: '00:00' },
        { weekday: 4, time: '20:10' },
        { weekday: 5, time: '00:00' },
      ],
      timezoneMode: 'server',
      sourceTimezone: 'utc+3',
    },
    leadAlertMinutes: [15, 5, 1],
    recommendedSound: 'gong',
    description: 'ЦЦ боссы: Пн–Чт в 20:10 и 24:00 (00:00 Вт–Пт) GMT+3.',
  },
];

export const ITEM_EXPIRATION_TEMPLATES: EventTemplate[] = [
  {
    id: 'tpl-item-premium',
    title: 'Премиум-аккаунт (30 дн.)',
    category: 'item',
    defaultDurationSec: 30 * 86400,
    repeatMode: 'none',
    repeatIntervalSec: 0,
    leadAlertMinutes: [1440, 180, 60],
    recommendedSound: 'alarm',
    description: 'Срок действия подписки или руны бонуса дропа/опыта.',
  },
  {
    id: 'tpl-item-rune-7d',
    title: 'Руна Опыта / SP (7 дн.)',
    category: 'item',
    defaultDurationSec: 7 * 86400,
    repeatMode: 'none',
    repeatIntervalSec: 0,
    leadAlertMinutes: [1440, 60, 15],
    recommendedSound: 'alarm',
    description: 'Уведомит заранее, чтобы успеть продлить руну до фарма.',
  },
  {
    id: 'tpl-item-agathion',
    title: 'Временный браслет / талисман (24 ч)',
    category: 'item',
    defaultDurationSec: 86400,
    repeatMode: 'none',
    repeatIntervalSec: 0,
    leadAlertMinutes: [60, 15, 5],
    recommendedSound: 'crystal',
    description: 'Отслеживание срока экипированного временного предмета.',
  },
  {
    id: 'tpl-buff-scroll',
    title: 'Свиток / Эликсир / Коктейль (1 ч)',
    category: 'buff',
    defaultDurationSec: 3600,
    repeatMode: 'hourly',
    repeatIntervalSec: 3600,
    leadAlertMinutes: [5, 1],
    recommendedSound: 'crystal',
    description: 'Автоповторяющийся таймер для обновления расходников во время кача.',
  },
  {
    id: 'tpl-daily-reset',
    title: 'Ежедневный сброс заданий',
    category: 'daily',
    defaultDurationSec: 24 * 3600,
    repeatMode: 'weekly_schedule',
    repeatIntervalSec: 0,
    weeklySchedule: {
      slots: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, time: '06:30' })),
      timezoneMode: 'server',
      sourceTimezone: 'utc+3',
    },
    leadAlertMinutes: [30, 5],
    recommendedSound: 'chime',
    description: 'Ежедневно в 06:30 (GMT+3) — закрыть дейлики и лимиты до сброса.',
  },
];

export const EVENT_TEMPLATES: EventTemplate[] = [
  ...ARCANEWORLD_EVENT_TEMPLATES,
  ...ITEM_EXPIRATION_TEMPLATES,
];
