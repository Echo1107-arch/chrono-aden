import { useRef, useState } from 'react';
import { Bell, Monitor, Play, Trash2, Upload, Volume2, VolumeX } from 'lucide-react';
import { BUILT_IN_SOUNDS, LEAD_TIME_OPTIONS } from '../constants';
import { formatFileSize } from '../lib/format';
import { playSound, playSoundSequence, unlockAudio } from '../lib/soundEngine';
import type {
  AppSettings,
  BuiltInSoundId,
  Character,
  CustomAudioMeta,
  OverlayCorner,
} from '../types';

interface SoundsViewProps {
  settings: AppSettings;
  characters: Character[];
  customSounds: CustomAudioMeta[];
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onUploadCustomSound: (file: File) => Promise<void>;
  onDeleteCustomSound: (id: string) => Promise<void>;
  onRequestBrowserNotifications: () => void;
  onTestOverlayNotification: () => void;
}

export function SoundsView({
  settings,
  characters,
  customSounds,
  onUpdateSettings,
  onUploadCustomSound,
  onDeleteCustomSound,
  onRequestBrowserNotifications,
  onTestOverlayNotification,
}: SoundsViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState('');
  const [uploading, setUploading] = useState(false);

  const toggleDefaultLead = (minutes: number) => {
    const next = settings.defaultLeadMinutes.includes(minutes)
      ? settings.defaultLeadMinutes.filter((m) => m !== minutes)
      : [...settings.defaultLeadMinutes, minutes].sort((a, b) => b - a);
    onUpdateSettings({ defaultLeadMinutes: next });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError('');
    setUploading(true);
    try {
      await onUploadCustomSound(file);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Ошибка загрузки файла.');
    } finally {
      setUploading(false);
    }
  };

  const handleTestQueue = async () => {
    await unlockAudio();
    const activeChars = characters.filter((c) => !c.muted);
    if (activeChars.length === 0) {
      void playSound(settings.defaultSound, settings.globalVolume);
      return;
    }
    await playSoundSequence(
      activeChars.map((c) => ({
        sound: c.soundPreset,
        volumePercent: Math.round((c.volume / 100) * settings.globalVolume),
      })),
      settings.defaultSound,
    );
  };

  const notificationPermission =
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';

  return (
    <div className="space-y-8">
      {/* Global Audio Controls */}
      <section className="bg-[#131820] border border-[#232C3A] rounded-lg p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-display font-semibold text-[#F1F5F9]">
              Общие параметры уведомлений
            </h3>
            <p className="text-xs text-[#8C98AB] mt-0.5">
              Все звуки синтезируются локально через Web Audio API — без внешних ссылок.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleTestQueue}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#E6E9EF] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5 text-[#D4A14A]" />
              <span>Тест очереди персонажей</span>
            </button>
            <button
              type="button"
              onClick={() => onUpdateSettings({ globalMuted: !settings.globalMuted })}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                settings.globalMuted
                  ? 'bg-[#2B171A] border-[#5B252B] text-[#FCA5A5]'
                  : 'bg-[#172420] border-[#25453A] text-[#6EE7B7]'
              }`}
              title="Отключает только звук всех событий — всплывающие уведомления и оверлей продолжают работать"
            >
              {settings.globalMuted ? (
                <>
                  <VolumeX className="w-3.5 h-3.5" />
                  <span>Звук выключен (уведомления работают)</span>
                </>
              ) : (
                <>
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>Звук активен</span>
                </>
              )}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-3 border-t border-[#1E2633]">
          <div className="space-y-4">
            <div className="flex items-center gap-4">
              <span className="text-xs font-medium text-[#CBD5E1] w-32 shrink-0">
                Общая громкость
              </span>
              <input
                type="range"
                min={0}
                max={100}
                value={settings.globalVolume}
                onChange={(e) => onUpdateSettings({ globalVolume: Number(e.target.value) })}
                className="flex-1 accent-[#D4A14A]"
              />
              <span className="text-xs font-mono tabular-nums text-[#F1F5F9] w-10 text-right">
                {settings.globalVolume}%
              </span>
            </div>

            <div className="flex items-center justify-between gap-4">
              <span className="text-xs font-medium text-[#CBD5E1]">Звук по умолчанию</span>
              <select
                value={settings.defaultSound}
                onChange={(e) =>
                  onUpdateSettings({ defaultSound: e.target.value as BuiltInSoundId })
                }
                className="px-3 py-1.5 text-xs bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
              >
                {BUILT_IN_SOUNDS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>

            <label className="flex items-start gap-2.5 text-xs text-[#CBD5E1] cursor-pointer">
              <input
                type="checkbox"
                checked={settings.queueCharacterSounds}
                onChange={(e) => onUpdateSettings({ queueCharacterSounds: e.target.checked })}
                className="mt-0.5 accent-[#D4A14A]"
              />
              <span>
                Очередь звуков для нескольких персонажей: если таймер назначен нескольким активным персонажам с режимом «Как у персонажа», проигрывать их сигналы по очереди.
              </span>
            </label>
          </div>

          <div className="space-y-4">
            <label className="flex items-start gap-2.5 text-xs text-[#CBD5E1] cursor-pointer">
              <input
                type="checkbox"
                checked={settings.repeatExpiredAlert}
                onChange={(e) => onUpdateSettings({ repeatExpiredAlert: e.target.checked })}
                className="mt-0.5 accent-[#D4A14A]"
              />
              <span>
                Повторять звуковой сигнал после истечения срока, пока таймер не сброшен или не поставлен на паузу.
              </span>
            </label>

            {settings.repeatExpiredAlert && (
              <div className="flex items-center gap-3 pl-6">
                <span className="text-xs text-[#8C98AB]">Интервал повтора (сек):</span>
                <input
                  type="number"
                  min={15}
                  max={3600}
                  value={settings.alertRepeatSec}
                  onChange={(e) =>
                    onUpdateSettings({
                      alertRepeatSec: Math.max(15, Number(e.target.value) || 60),
                    })
                  }
                  className="w-24 px-2.5 py-1 text-xs font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded text-[#F1F5F9]"
                />
              </div>
            )}

            <div className="space-y-2">
              <label className="flex items-center gap-2.5 text-xs text-[#CBD5E1] cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.quietHoursEnabled}
                  onChange={(e) => onUpdateSettings({ quietHoursEnabled: e.target.checked })}
                  className="accent-[#D4A14A]"
                />
                <span>Тихие часы (не воспроизводить звук)</span>
              </label>
              {settings.quietHoursEnabled && (
                <div className="flex items-center gap-2 pl-6">
                  <input
                    type="time"
                    value={settings.quietHoursStart}
                    onChange={(e) => onUpdateSettings({ quietHoursStart: e.target.value })}
                    className="px-2.5 py-1 text-xs font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded text-[#F1F5F9]"
                  />
                  <span className="text-xs text-[#8C98AB]">—</span>
                  <input
                    type="time"
                    value={settings.quietHoursEnd}
                    onChange={(e) => onUpdateSettings({ quietHoursEnd: e.target.value })}
                    className="px-2.5 py-1 text-xs font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded text-[#F1F5F9]"
                  />
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="text-xs text-[#9BA6B8]">
                <span className="text-[#CBD5E1] font-medium">Уведомления браузера</span>
                <span className="ml-2">
                  {notificationPermission === 'granted'
                    ? '· Разрешены'
                    : notificationPermission === 'denied'
                      ? '· Заблокированы'
                      : notificationPermission === 'unsupported'
                        ? '· Не поддерживаются'
                        : '· Не включены'}
                </span>
              </div>
              {notificationPermission !== 'unsupported' && (
                <button
                  type="button"
                  onClick={onRequestBrowserNotifications}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#E6E9EF] rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <Bell className="w-3.5 h-3.5" />
                  <span>{settings.browserNotifications ? 'Отключить' : 'Включить'}</span>
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="pt-4 border-t border-[#1E2633] space-y-2">
          <p className="text-xs font-medium text-[#CBD5E1]">
            Напоминания по умолчанию для новых таймеров
          </p>
          <div className="flex flex-wrap gap-1.5">
            {LEAD_TIME_OPTIONS.map((opt) => {
              const active = settings.defaultLeadMinutes.includes(opt.minutes);
              return (
                <button
                  key={opt.minutes}
                  type="button"
                  onClick={() => toggleDefaultLead(opt.minutes)}
                  className={`px-3 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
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
        </div>
      </section>

      {/* In-game Overlay Notifications (above L2 window) */}
      <section className="bg-[#131820] border border-[#232C3A] rounded-lg p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <h3 className="text-base font-display font-semibold text-[#F1F5F9] flex items-center gap-2">
              <Monitor className="w-4 h-4 text-[#D4A14A]" />
              <span>Уведомления поверх окна игры (L2)</span>
            </h3>
            <p className="text-xs text-[#8C98AB] mt-1 leading-relaxed">
              В настольной версии для ПК всплывающая плашка появляется на несколько секунд поверх окна игры, не перехватывает фокус клавиатуры и пропускает клики насквозь. Лучше всего работает в оконном режиме или «без рамки».
            </p>
          </div>
          <button
            type="button"
            onClick={onTestOverlayNotification}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#E6E9EF] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5 text-[#D4A14A]" />
            <span>Тест поверх игры</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-[#1E2633]">
          <label className="flex items-start gap-2.5 text-xs text-[#CBD5E1] cursor-pointer md:pt-2">
            <input
              type="checkbox"
              checked={settings.overlayNotifications}
              onChange={(e) => onUpdateSettings({ overlayNotifications: e.target.checked })}
              className="mt-0.5 accent-[#D4A14A]"
            />
            <span>
              Показывать всплывающие уведомления поверх игры при срабатывании таймеров и сроков ПА/бонусов
            </span>
          </label>

          <label className="block space-y-1.5">
            <span className="flex items-center justify-between text-xs font-medium text-[#CBD5E1]">
              <span>Длительность показа</span>
              <span className="font-mono tabular-nums text-[#E6B862]">
                {settings.overlayDurationSec} сек
              </span>
            </span>
            <input
              type="range"
              min={3}
              max={15}
              step={1}
              value={settings.overlayDurationSec}
              onChange={(e) =>
                onUpdateSettings({ overlayDurationSec: Number(e.target.value) })
              }
              className="w-full accent-[#D4A14A]"
            />
            <span className="flex justify-between text-[10px] font-mono text-[#6F7E94]">
              <span>3 с</span>
              <span>15 с</span>
            </span>
          </label>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-[#CBD5E1]">Угол экрана</span>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: 'top-left', label: 'Верх · лево' },
                  { id: 'top-right', label: 'Верх · право' },
                  { id: 'bottom-left', label: 'Низ · лево' },
                  { id: 'bottom-right', label: 'Низ · право' },
                ] as { id: OverlayCorner; label: string }[]
              ).map((opt) => {
                const active = settings.overlayCorner === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdateSettings({ overlayCorner: opt.id })}
                    className={`px-2 py-1.5 text-[11px] font-medium rounded border transition-colors ${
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
          </div>
        </div>
      </section>

      {/* Built-in Sound Library */}
      <section className="space-y-3">
        <h3 className="text-base font-display font-semibold text-[#F1F5F9]">
          Встроенные звуковые сигналы
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {BUILT_IN_SOUNDS.map((sound) => {
            const isDefault = settings.defaultSound === sound.id;
            return (
              <div
                key={sound.id}
                className={`bg-[#131820] border rounded-lg p-4 flex flex-col justify-between gap-3 ${
                  isDefault ? 'border-[#D4A14A]/60' : 'border-[#232C3A]'
                }`}
              >
                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <h4 className="text-sm font-semibold text-[#F1F5F9]">{sound.label}</h4>
                    <span className="text-[11px] font-mono tabular-nums text-[#6F7E94]">
                      {sound.durationHint}
                    </span>
                  </div>
                  <p className="text-xs text-[#8C98AB] mt-1 leading-relaxed">
                    {sound.description}
                  </p>
                </div>
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#1E2633]">
                  <button
                    type="button"
                    onClick={() => void playSound(sound.id, settings.globalVolume)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#D4A14A] hover:text-[#E6B862] transition-colors"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Прослушать</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ defaultSound: sound.id })}
                    className={`text-xs transition-colors ${
                      isDefault
                        ? 'text-[#E6B862] font-medium'
                        : 'text-[#8C98AB] hover:text-[#F1F5F9]'
                    }`}
                  >
                    {isDefault ? 'По умолчанию' : 'Сделать основным'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Custom Local Audio Files (IndexedDB) */}
      <section className="bg-[#131820] border border-[#232C3A] rounded-lg p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-display font-semibold text-[#F1F5F9]">
              Свои аудиофайлы (локальное хранилище)
            </h3>
            <p className="text-xs text-[#8C98AB] mt-0.5">
              Загрузите MP3, WAV или OGG до 8 МБ. Файлы сохраняются прямо в IndexedDB вашего браузера и никуда не отправляются.
            </p>
          </div>
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-4 h-4" />
              <span>{uploading ? 'Сохранение...' : 'Добавить файл'}</span>
            </button>
          </div>
        </div>

        {uploadError && (
          <div className="px-3.5 py-2 text-xs text-[#FCA5A5] bg-[#2B171A] border border-[#5B252B] rounded-md">
            {uploadError}
          </div>
        )}

        {customSounds.length === 0 ? (
          <p className="text-xs text-[#7E8B9E] py-2">
            Пользовательские звуки ещё не загружены. После добавления их можно назначать любым персонажам и таймерам.
          </p>
        ) : (
          <div className="divide-y divide-[#1E2633] border-t border-[#1E2633]">
            {customSounds.map((item) => (
              <div key={item.id} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#F1F5F9] truncate">{item.name}</p>
                  <p className="text-xs text-[#7E8B9E] font-mono tabular-nums">
                    {formatFileSize(item.sizeBytes)}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void playSound(`custom:${item.id}`, settings.globalVolume)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#E6E9EF] rounded transition-colors"
                  >
                    <Play className="w-3.5 h-3.5 text-[#D4A14A]" />
                    <span>Тест</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDeleteCustomSound(item.id)}
                    className="p-1.5 text-[#8C98AB] hover:text-[#F87171] hover:bg-[#2A171B] rounded transition-colors"
                    title="Удалить аудиофайл"
                    aria-label="Удалить аудиофайл"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Configurable Boost Highlight Thresholds */}
      <section className="bg-[#131820] border border-[#232C3A] rounded-lg p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h3 className="text-base font-display font-semibold text-[#F1F5F9]">
              Пороги подсветки ПА и бонусов
            </h3>
            <p className="text-xs text-[#8C98AB] mt-0.5">
              Когда до окончания премиума или дополнительного бонуса остаётся меньше указанного времени, он подсвечивается в «Обзоре» и на карточках персонажей.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5 shrink-0">
            {[
              { label: '3 дн. / 24 ч / 1 ч', w: 72, u: 24, c: 1 },
              { label: '7 дн. / 2 дн. / 6 ч', w: 168, u: 48, c: 6 },
              { label: '24 ч / 6 ч / 1 ч', w: 24, u: 6, c: 1 },
            ].map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() =>
                  onUpdateSettings({
                    boostWarningHours: p.w,
                    boostUrgentHours: p.u,
                    boostCriticalHours: p.c,
                  })
                }
                className="px-2.5 py-1 text-[11px] font-mono tabular-nums bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#CBD5E1] rounded transition-colors"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <label className="block bg-[#0C0F14] border border-[#5C4918] rounded-md p-3.5 space-y-1.5">
            <span className="flex items-center justify-between text-xs font-medium text-[#FBBF24]">
              <span>Жёлтый (предупреждение)</span>
              <span className="font-mono tabular-nums">
                {settings.boostWarningHours >= 24 && settings.boostWarningHours % 24 === 0
                  ? `${settings.boostWarningHours / 24} дн.`
                  : `${settings.boostWarningHours} ч`}
              </span>
            </span>
            <input
              type="number"
              min={1}
              max={720}
              step={1}
              value={settings.boostWarningHours}
              onChange={(e) => {
                const next = Math.max(1, Math.min(720, Number(e.target.value) || 72));
                onUpdateSettings({
                  boostWarningHours: next,
                  boostUrgentHours: Math.min(settings.boostUrgentHours, next),
                  boostCriticalHours: Math.min(settings.boostCriticalHours, next),
                });
              }}
              className="w-full px-3 py-1.5 text-sm font-mono tabular-nums bg-[#131820] border border-[#283344] rounded text-[#F1F5F9] focus:outline-none focus:border-[#FBBF24]"
            />
            <span className="block text-[10px] text-[#7E8B9E]">Часов до окончания</span>
          </label>

          <label className="block bg-[#0C0F14] border border-[#6B3A1B] rounded-md p-3.5 space-y-1.5">
            <span className="flex items-center justify-between text-xs font-medium text-[#FB923C]">
              <span>Оранжевый (скоро)</span>
              <span className="font-mono tabular-nums">
                {settings.boostUrgentHours >= 24 && settings.boostUrgentHours % 24 === 0
                  ? `${settings.boostUrgentHours / 24} дн.`
                  : `${settings.boostUrgentHours} ч`}
              </span>
            </span>
            <input
              type="number"
              min={1}
              max={720}
              step={1}
              value={settings.boostUrgentHours}
              onChange={(e) => {
                const next = Math.max(1, Math.min(720, Number(e.target.value) || 24));
                onUpdateSettings({
                  boostUrgentHours: next,
                  boostWarningHours: Math.max(settings.boostWarningHours, next),
                  boostCriticalHours: Math.min(settings.boostCriticalHours, next),
                });
              }}
              className="w-full px-3 py-1.5 text-sm font-mono tabular-nums bg-[#131820] border border-[#283344] rounded text-[#F1F5F9] focus:outline-none focus:border-[#FB923C]"
            />
            <span className="block text-[10px] text-[#7E8B9E]">Часов до окончания</span>
          </label>

          <label className="block bg-[#0C0F14] border border-[#5B252B] rounded-md p-3.5 space-y-1.5">
            <span className="flex items-center justify-between text-xs font-medium text-[#F87171]">
              <span>Красный (критично)</span>
              <span className="font-mono tabular-nums">
                {settings.boostCriticalHours} ч
              </span>
            </span>
            <input
              type="number"
              min={0.5}
              max={168}
              step={0.5}
              value={settings.boostCriticalHours}
              onChange={(e) => {
                const next = Math.max(0.5, Math.min(168, Number(e.target.value) || 1));
                onUpdateSettings({
                  boostCriticalHours: next,
                  boostUrgentHours: Math.max(settings.boostUrgentHours, next),
                  boostWarningHours: Math.max(settings.boostWarningHours, next),
                });
              }}
              className="w-full px-3 py-1.5 text-sm font-mono tabular-nums bg-[#131820] border border-[#283344] rounded text-[#F1F5F9] focus:outline-none focus:border-[#F87171]"
            />
            <span className="block text-[10px] text-[#7E8B9E]">Часов до окончания</span>
          </label>
        </div>
      </section>
    </div>
  );
}
