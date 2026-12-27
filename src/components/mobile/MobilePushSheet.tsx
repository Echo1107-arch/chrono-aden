import { useEffect, useState } from 'react';
import {
  Bell,
  BellOff,
  CheckCircle2,
  HelpCircle,
  Monitor,
  Send,
  Volume2,
  X,
} from 'lucide-react';
import {
  getPushEnvironmentInfo,
  type PushEnvironmentInfo,
  refreshPushEnvironmentInfo,
  requestPushPermission,
  sendPushNotification,
} from '../../lib/pushNotifications';
import { APP_CLOUD_VERSION } from '../../lib/cloudSync';
import { getLocalTimezoneLabel, SERVER_TIMEZONES } from '../../lib/schedule';
import { PWAInstallButton } from '../PWAInstallButton';

interface MobilePushSheetProps {
  open: boolean;
  browserNotificationsEnabled: boolean;
  cloudPushEnabled: boolean;
  globalMuted: boolean;
  displayTimezone: string;
  onClose: () => void;
  onSetBrowserNotifications: (enabled: boolean) => void;
  onSetCloudPushEnabled: (enabled: boolean) => void;
  onToggleMute: () => void;
  onChangeTimezone: (tz: string) => void;
  onSwitchToDesktopView: () => void;
  onOpenHelp: () => void;
}

export function MobilePushSheet({
  open,
  browserNotificationsEnabled,
  cloudPushEnabled,
  globalMuted,
  displayTimezone,
  onClose,
  onSetBrowserNotifications,
  onSetCloudPushEnabled,
  onToggleMute,
  onChangeTimezone,
  onSwitchToDesktopView,
  onOpenHelp,
}: MobilePushSheetProps) {
  const [pushInfo, setPushInfo] = useState<PushEnvironmentInfo>(() =>
    getPushEnvironmentInfo(),
  );
  const [testStatus, setTestStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setPushInfo(getPushEnvironmentInfo());
      setTestStatus(null);
      let active = true;
      void refreshPushEnvironmentInfo().then((info) => {
        if (active) setPushInfo(info);
      });
      return () => {
        active = false;
      };
    }
  }, [open]);

  if (!open) return null;

  const isGranted = pushInfo.permission === 'granted';
  const isDenied = pushInfo.permission === 'denied';
  const pushActive = isGranted && browserNotificationsEnabled;

  const handleEnablePush = async () => {
    setBusy(true);
    setTestStatus(null);
    try {
      const perm = await requestPushPermission();
      const refreshed = await refreshPushEnvironmentInfo();
      setPushInfo(refreshed);
      if (perm === 'granted') {
        onSetBrowserNotifications(true);
        const sent = await sendPushNotification({
          title: 'Push-уведомления включены',
          body: 'Вы будете получать оповещения о событиях, таймерах и зарядах с ПК.',
          tag: 'aden-push-enabled',
        });
        setTestStatus(
          sent
            ? 'Уведомления успешно активированы!'
            : 'Разрешение получено — уведомления активны.',
        );
      } else if (perm === 'denied') {
        onSetBrowserNotifications(false);
        setTestStatus(
          refreshed.isNativeApp
            ? 'Доступ запрещён системой. Откройте настройки Android → Приложения → Хронометр Адена → Уведомления.'
            : 'Доступ заблокирован браузером. Разрешите уведомления в настройках сайта.',
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSendTest = async () => {
    setBusy(true);
    setTestStatus(null);
    try {
      const ok = await sendPushNotification({
        title: 'Хронометр Адена — тест Push',
        body: 'Если вы видите это уведомление, Push на телефоне работает корректно.',
        tag: `aden-test-${Date.now()}`,
      });
      setTestStatus(
        ok
          ? 'Тестовое уведомление отправлено.'
          : pushInfo.isNativeApp
            ? 'Не удалось показать уведомление. Проверьте разрешение в настройках Android.'
            : 'Не удалось показать уведомление. Проверьте разрешение браузера.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Push-уведомления и настройки"
    >
      <div className="w-full sm:max-w-md max-h-[88vh] bg-[#12161E] border-t sm:border border-[#2A3446] rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden pb-[env(safe-area-inset-bottom)]">
        {/* Mobile grab handle */}
        <div className="pt-2.5 pb-1 flex justify-center sm:hidden">
          <div className="w-10 h-1 rounded-full bg-[#334155]" />
        </div>

        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#222B3A] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Bell className="w-4 h-4 text-[#D4A14A]" />
            <h2 className="text-base font-display font-semibold text-[#F1F5F9]">
              Push-уведомления и меню
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-[#8C98AB] active:bg-[#1D2533]"
            aria-label="Закрыть"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Push status block */}
          <div className="bg-[#161C27] border border-[#242F40] rounded-2xl p-4 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-0.5">
                <p className="text-sm font-semibold text-[#F1F5F9]">
                  {pushActive
                    ? 'Push-уведомления активны'
                    : isDenied
                      ? pushInfo.isNativeApp
                        ? 'Уведомления отключены в Android'
                        : 'Push заблокированы в браузере'
                      : pushInfo.needsIOSInstall
                        ? 'Для Push на iPhone установите PWA'
                        : 'Push-уведомления выключены'}
                </p>
                <p className="text-xs text-[#9BA6B8] leading-relaxed">
                  {pushInfo.needsIOSInstall
                    ? 'В iOS Safari нажмите «Поделиться» → «На экран «Домой»», затем откройте приложение с экрана и включите Push.'
                    : isDenied
                      ? pushInfo.isNativeApp
                        ? 'Откройте настройки телефона → Приложения → Хронометр Адена → Уведомления и включите доступ.'
                        : 'Откройте настройки браузера для этого сайта и разрешите отправку уведомлений.'
                      : pushInfo.isNativeApp
                        ? 'Системные уведомления Android срабатывают на таймеры даже при заблокированном экране, а также на заряды с ПК.'
                        : 'Системные уведомления телефона срабатывают на таймеры, события и нехватку зарядов с ПК.'}
                </p>
              </div>
              {pushActive ? (
                <CheckCircle2 className="w-5 h-5 text-[#4ADE80] shrink-0 mt-0.5" />
              ) : (
                <BellOff className="w-5 h-5 text-[#7E8B9E] shrink-0 mt-0.5" />
              )}
            </div>

            {!pushInfo.needsIOSInstall && !isDenied && (
              <div className="flex items-center gap-2">
                {!pushActive ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleEnablePush()}
                    className="flex-1 min-h-[44px] px-4 text-xs font-semibold text-[#111317] bg-[#D4A14A] active:bg-[#E2B361] disabled:opacity-60 rounded-xl inline-flex items-center justify-center gap-2"
                  >
                    <Bell className="w-4 h-4" />
                    <span>Включить Push-уведомления</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSendTest()}
                      className="flex-1 min-h-[44px] px-3.5 text-xs font-semibold text-[#111317] bg-[#D4A14A] active:bg-[#E2B361] disabled:opacity-60 rounded-xl inline-flex items-center justify-center gap-1.5"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Проверить Push</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onSetBrowserNotifications(false)}
                      className="min-h-[44px] px-3.5 text-xs font-medium bg-[#1C2432] border border-[#2A3547] text-[#CBD5E1] rounded-xl"
                    >
                      Выключить
                    </button>
                  </>
                )}
              </div>
            )}

            {testStatus && (
              <p className="text-xs text-[#6EE7B7] leading-relaxed">{testStatus}</p>
            )}
          </div>

          {/* Notification category switches */}
          <div className="space-y-2">
            <label className="min-h-[48px] px-3.5 py-2.5 bg-[#161C27] border border-[#222B3A] rounded-xl flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <p className="text-xs font-medium text-[#F1F5F9]">
                  Алерты зарядов с ПК (Облако)
                </p>
                <p className="text-[11px] text-[#8C98AB]">
                  Push, если в трекере на ПК закончились соски
                </p>
              </div>
              <input
                type="checkbox"
                checked={cloudPushEnabled}
                onChange={(e) => onSetCloudPushEnabled(e.target.checked)}
                className="accent-[#D4A14A] w-5 h-5 shrink-0"
              />
            </label>

            <label className="min-h-[48px] px-3.5 py-2.5 bg-[#161C27] border border-[#222B3A] rounded-xl flex items-center justify-between gap-3 cursor-pointer">
              <div className="flex items-center gap-2.5">
                <Volume2 className="w-4 h-4 text-[#D4A14A] shrink-0" />
                <div>
                  <p className="text-xs font-medium text-[#F1F5F9]">Звук оповещений</p>
                  <p className="text-[11px] text-[#8C98AB]">
                    Воспроизводить аудиосигналы в приложении
                  </p>
                </div>
              </div>
              <input
                type="checkbox"
                checked={!globalMuted}
                onChange={onToggleMute}
                className="accent-[#D4A14A] w-5 h-5 shrink-0"
              />
            </label>
          </div>

          {/* Timezone selector */}
          <div className="space-y-1.5">
            <label className="text-xs text-[#8C98AB]">Часовой пояс отображения</label>
            <select
              value={displayTimezone}
              onChange={(e) => onChangeTimezone(e.target.value)}
              className="w-full min-h-[44px] px-3 text-xs bg-[#0C0F14] border border-[#283344] rounded-xl text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
            >
              {SERVER_TIMEZONES.map((tz) => (
                <option key={tz.value} value={tz.value}>
                  {tz.value === 'local'
                    ? `Локальное (${getLocalTimezoneLabel()})`
                    : tz.label}
                </option>
              ))}
            </select>
          </div>

          {/* Install PWA on phone (web only) */}
          {!pushInfo.isNativeApp && (
            <div className="pt-1">
              <PWAInstallButton variant="card" />
            </div>
          )}

          {/* Utility links */}
          <div
            className={`grid gap-2 pt-2 border-t border-[#222B3A] ${
              pushInfo.isNativeApp ? 'grid-cols-1' : 'grid-cols-2'
            }`}
          >
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenHelp();
              }}
              className="min-h-[44px] px-3 text-xs font-medium bg-[#161C27] border border-[#242F40] text-[#CBD5E1] rounded-xl inline-flex items-center justify-center gap-1.5"
            >
              <HelpCircle className="w-4 h-4 text-[#D4A14A]" />
              <span>Помощь</span>
            </button>
            {!pushInfo.isNativeApp && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onSwitchToDesktopView();
                }}
                className="min-h-[44px] px-3 text-xs font-medium bg-[#161C27] border border-[#242F40] text-[#CBD5E1] rounded-xl inline-flex items-center justify-center gap-1.5"
              >
                <Monitor className="w-4 h-4 text-[#9BA6B8]" />
                <span>Полная версия</span>
              </button>
            )}
          </div>

          {pushInfo.isNativeApp && (
            <p className="text-center text-[11px] font-mono text-[#697588]">
              Android-приложение · v{APP_CLOUD_VERSION}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
