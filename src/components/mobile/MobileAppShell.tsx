import { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  CalendarClock,
  Clock,
  Cloud,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { CloudTrackerSyncApi } from '../../hooks/useCloudTrackerSync';
import type { SyncedTrackerReportRecord } from '../../lib/cloudSync';
import type { BoostThresholds } from '../../lib/format';
import {
  getPushEnvironmentInfo,
  type PushEnvironmentInfo,
  refreshPushEnvironmentInfo,
} from '../../lib/pushNotifications';
import {
  applyPwaUpdateNow,
  checkMobileUpdate,
  createInitialMobileUpdateState,
  getInstalledMobileVersion,
  type MobileUpdateChannel,
  type MobileUpdateState,
  openMobileApkDownload,
  saveMobileUpdateChannel,
} from '../../lib/mobileUpdater';
import type {
  ActiveView,
  Character,
  CharacterGroup,
  ServerProfile,
  TimerItem,
  UiTheme,
} from '../../types';
import { CloudErrorBoundary } from '../CloudErrorBoundary';
import { MobileCharactersTab } from './MobileCharactersTab';
import { MobileCloudMonitorTab } from './MobileCloudMonitorTab';
import { MobileEventsTab } from './MobileEventsTab';
import { MobilePushSheet } from './MobilePushSheet';
import { MobileTimersTab } from './MobileTimersTab';

export type MobileTabId = 'events' | 'timers' | 'characters' | 'cloud';

interface MobileAppShellProps {
  nowMs: number;
  isOnline: boolean;
  servers: ServerProfile[];
  activeServer: ServerProfile;
  timers: TimerItem[];
  characters: Character[];
  allCharacters: Character[];
  groups: CharacterGroup[];
  allGroups: CharacterGroup[];
  displayTimezone: string;
  globalMuted: boolean;
  browserNotificationsEnabled: boolean;
  cloudPushEnabled: boolean;
  boostThresholds: BoostThresholds;
  cloud: CloudTrackerSyncApi;
  onSelectServer: (serverId: string) => void;
  onToggleMute: () => void;
  onSetBrowserNotifications: (enabled: boolean) => void;
  onSetCloudPushEnabled: (enabled: boolean) => void;
  onChangeTimezone: (tz: string) => void;
  uiTheme?: UiTheme;
  onChangeUiTheme?: (theme: UiTheme) => void;
  onNewTimer: () => void;
  onEditTimer: (timer: TimerItem) => void;
  onResetTimer: (timerId: string) => void;
  onTogglePause: (timerId: string) => void;
  onDeleteTimer: (timerId: string) => void;
  onAddCharacter: () => void;
  onEditCharacter: (char: Character) => void;
  onCreateGroup: () => void;
  onEditGroup: (group: CharacterGroup) => void;
  onImportCloudReport: (report: SyncedTrackerReportRecord) => void;
  onNotify: (title: string, subtitle: string, kind?: 'info' | 'lead' | 'expired') => void;
  onSwitchToDesktopView: () => void;
  onOpenHelpForView: (view: ActiveView) => void;
}

const MOBILE_TAB_TITLES: Record<MobileTabId, string> = {
  events: 'Ближайшие события',
  timers: 'Таймеры',
  characters: 'Персонажи',
  cloud: 'Облако и мониторинг',
};

const MOBILE_TAB_TO_HELP_VIEW: Record<MobileTabId, ActiveView> = {
  events: 'overview',
  timers: 'timers',
  characters: 'characters',
  cloud: 'cloud',
};

export function MobileAppShell({
  nowMs,
  isOnline,
  servers,
  activeServer,
  timers,
  characters,
  allCharacters,
  groups,
  allGroups,
  displayTimezone,
  globalMuted,
  browserNotificationsEnabled,
  cloudPushEnabled,
  boostThresholds,
  cloud,
  onSelectServer,
  onToggleMute,
  onSetBrowserNotifications,
  onSetCloudPushEnabled,
  onChangeTimezone,
  uiTheme = 'l2',
  onChangeUiTheme,
  onNewTimer,
  onEditTimer,
  onResetTimer,
  onTogglePause,
  onDeleteTimer,
  onAddCharacter,
  onEditCharacter,
  onCreateGroup,
  onEditGroup,
  onImportCloudReport,
  onNotify,
  onSwitchToDesktopView,
  onOpenHelpForView,
}: MobileAppShellProps) {
  const [tab, setTab] = useState<MobileTabId>('events');
  const [pushSheetOpen, setPushSheetOpen] = useState(false);
  const [pushInfo, setPushInfo] = useState<PushEnvironmentInfo>(() =>
    getPushEnvironmentInfo(),
  );
  const [updateState, setUpdateState] = useState<MobileUpdateState>(() =>
    createInitialMobileUpdateState(),
  );

  useEffect(() => {
    let active = true;
    void getInstalledMobileVersion().then((ver) => {
      if (active) {
        setUpdateState((prev) => ({ ...prev, currentVersion: ver }));
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!isOnline) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void checkMobileUpdate(updateState.channel, { silent: true }).then((next) => {
        if (active && next.status !== 'idle') {
          setUpdateState(next);
        }
      });
    }, 4000);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
    // Silent startup check only once when online
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline]);

  const handleCheckUpdates = async (channelOverride?: MobileUpdateChannel) => {
    const channel = channelOverride ?? updateState.channel;
    setUpdateState((prev) => ({
      ...prev,
      channel,
      status: 'checking',
      error: null,
    }));
    const next = await checkMobileUpdate(channel, { silent: false });
    setUpdateState(next);
  };

  const handleChangeUpdateChannel = async (channel: MobileUpdateChannel) => {
    saveMobileUpdateChannel(channel);
    await handleCheckUpdates(channel);
  };

  const handleApplyMobileUpdate = async () => {
    if (updateState.isNativeApp) {
      openMobileApkDownload(updateState.apkUrl ?? updateState.releaseUrl);
      onNotify(
        'Загрузка обновления APK',
        'После скачивания откройте файл APK в уведомлениях Android для установки поверх текущей версии.',
        'info',
      );
      return;
    }
    setUpdateState((prev) => ({ ...prev, status: 'updating', error: null }));
    await applyPwaUpdateNow();
  };

  useEffect(() => {
    let active = true;
    setPushInfo(getPushEnvironmentInfo());
    void refreshPushEnvironmentInfo().then((info) => {
      if (active) setPushInfo(info);
    });
    return () => {
      active = false;
    };
  }, [pushSheetOpen, browserNotificationsEnabled]);

  const pushActive = browserNotificationsEnabled && pushInfo.permission === 'granted';
  const cloudPushActive = pushActive && cloudPushEnabled;

  const expiredCount = useMemo(
    () => timers.filter((t) => t.status === 'active' && t.targetTimeMs <= nowMs).length,
    [timers, nowMs],
  );

  const cloudAlertCount = useMemo(() => {
    let count = 0;
    for (const rep of cloud.reports) {
      const needsSoul = rep.combatType === 'physical' || rep.combatType === 'hybrid';
      const needsSpirit = rep.combatType === 'magic' || rep.combatType === 'hybrid';
      if ((needsSoul && !rep.soulshotsPresent) || (needsSpirit && !rep.spiritshotsPresent)) {
        count += 1;
      }
    }
    return count;
  }, [cloud.reports]);

  return (
    <div className="w-full min-h-screen flex flex-col bg-[#0C0F14] text-[#E6E9EF]">
      {/* Compact Sticky Mobile Top App Bar (56px) */}
      <header className="sticky top-0 z-30 h-14 px-4 bg-[#0C0F14]/92 backdrop-blur-md border-b border-[#202836] flex items-center justify-between gap-2 pt-[env(safe-area-inset-top)]">
        <div className="min-w-0 flex items-center gap-2">
          <h1 className="text-base font-display font-semibold text-[#F1F5F9] truncate">
            {MOBILE_TAB_TITLES[tab]}
          </h1>
          {servers.length > 1 && (
            <select
              value={activeServer.id}
              onChange={(e) => onSelectServer(e.target.value)}
              aria-label="Выбор сервера"
              className="max-w-[116px] h-8 px-2 text-[11px] font-medium bg-[#141A24] border border-[#263142] rounded-lg text-[#CBD5E1] focus:outline-none focus:border-[#D4A14A] truncate"
            >
              {servers.map((srv) => (
                <option key={srv.id} value={srv.id} className="bg-[#0C0F14] text-[#F1F5F9]">
                  {srv.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onToggleMute}
            className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl transition-colors ${
              globalMuted
                ? 'bg-[#2B171A] text-[#FCA5A5]'
                : 'text-[#CBD5E1] active:bg-[#19202C]'
            }`}
            aria-label={globalMuted ? 'Включить звук' : 'Выключить звук'}
          >
            {globalMuted ? (
              <VolumeX className="w-5 h-5" />
            ) : (
              <Volume2 className="w-5 h-5 text-[#D4A14A]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setPushSheetOpen(true)}
            className={`relative min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl transition-colors ${
              updateState.status === 'available'
                ? 'bg-[#262016] text-[#E6B862]'
                : pushActive
                  ? 'bg-[#13221C] text-[#6EE7B7]'
                  : 'bg-[#151B25] text-[#CBD5E1] active:bg-[#1E2634]'
            }`}
            aria-label="Push-уведомления, обновления и настройки"
          >
            <Bell className="w-5 h-5" />
            {updateState.status === 'available' ? (
              <span
                className="w-2.5 h-2.5 rounded-full bg-[#D4A14A] ring-2 ring-[#0C0F14] absolute top-2 right-2"
                aria-hidden="true"
              />
            ) : (
              pushActive && (
                <span
                  className="w-2 h-2 rounded-full bg-[#4ADE80] absolute top-2.5 right-2.5"
                  aria-hidden="true"
                />
              )
            )}
          </button>
        </div>
      </header>

      {/* Scrollable Main Content */}
      <main className="flex-1 w-full max-w-2xl mx-auto px-4 pt-4 pb-24">
        {tab === 'events' && (
          <MobileEventsTab
            nowMs={nowMs}
            activeServer={activeServer}
            displayTimezone={displayTimezone}
            timers={timers}
            characters={characters}
            boostThresholds={boostThresholds}
            browserNotificationsEnabled={browserNotificationsEnabled}
            pushInfo={pushInfo}
            onOpenPushSheet={() => setPushSheetOpen(true)}
            onNewTimer={onNewTimer}
            onEditTimer={onEditTimer}
            onResetTimer={onResetTimer}
            onTogglePause={onTogglePause}
            onOpenCharacters={() => setTab('characters')}
          />
        )}

        {tab === 'timers' && (
          <MobileTimersTab
            nowMs={nowMs}
            displayTimezone={displayTimezone}
            timers={timers}
            characters={characters}
            onNewTimer={onNewTimer}
            onEditTimer={onEditTimer}
            onResetTimer={onResetTimer}
            onTogglePause={onTogglePause}
            onDeleteTimer={onDeleteTimer}
          />
        )}

        {tab === 'characters' && (
          <MobileCharactersTab
            nowMs={nowMs}
            activeServer={activeServer}
            characters={characters}
            groups={groups}
            boostThresholds={boostThresholds}
            onAddCharacter={onAddCharacter}
            onEditCharacter={onEditCharacter}
            onCreateGroup={onCreateGroup}
            onEditGroup={onEditGroup}
          />
        )}

        {tab === 'cloud' && (
          <CloudErrorBoundary onReset={cloud.clearError}>
            <MobileCloudMonitorTab
              nowMs={nowMs}
              isOnline={isOnline}
              cloud={cloud}
              groups={allGroups}
              localCharacters={allCharacters}
              cloudPushActive={cloudPushActive}
              onOpenPushSheet={() => setPushSheetOpen(true)}
              onImportReportToLocal={onImportCloudReport}
              onNotify={onNotify}
            />
          </CloudErrorBoundary>
        )}
      </main>

      {/* Fixed Bottom Tab Bar (Thumb Zone Anchor) */}
      <nav
        aria-label="Мобильная навигация"
        className="l2-mobile-nav fixed bottom-0 left-0 right-0 z-40 bg-[#0E1219]/95 backdrop-blur-md border-t border-[#202836] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="max-w-2xl mx-auto grid grid-cols-4 h-16">
          {(
            [
              { id: 'events', label: 'События', icon: CalendarClock },
              { id: 'timers', label: 'Таймеры', icon: Clock },
              { id: 'characters', label: 'Персонажи', icon: Users },
              { id: 'cloud', label: 'Облако', icon: Cloud },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            const badgeText =
              item.id === 'timers' && expiredCount > 0
                ? String(expiredCount)
                : item.id === 'cloud' && cloud.user
                  ? cloudAlertCount > 0
                    ? '!'
                    : cloud.onlineDevicesCount > 0
                      ? String(cloud.onlineDevicesCount)
                      : null
                  : null;
            const badgeIsDanger =
              (item.id === 'timers' && expiredCount > 0) ||
              (item.id === 'cloud' && cloudAlertCount > 0);

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`relative flex flex-col items-center justify-center gap-1 transition-colors ${
                  active ? 'text-[#E6B862]' : 'text-[#8C98AB]'
                }`}
              >
                <div className="relative">
                  <Icon className="w-[22px] h-[22px]" />
                  {badgeText && (
                    <span
                      className={`absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full text-[10px] font-mono font-bold flex items-center justify-center ${
                        badgeIsDanger
                          ? 'bg-[#DC2626] text-white'
                          : 'bg-[#16A34A] text-white'
                      }`}
                    >
                      {badgeText}
                    </span>
                  )}
                </div>
                <span className="text-[10px] font-medium tracking-tight leading-none whitespace-nowrap">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      <MobilePushSheet
        open={pushSheetOpen}
        browserNotificationsEnabled={browserNotificationsEnabled}
        cloudPushEnabled={cloudPushEnabled}
        globalMuted={globalMuted}
        displayTimezone={displayTimezone}
        updateState={updateState}
        onCheckUpdates={() => void handleCheckUpdates()}
        onChangeUpdateChannel={(ch) => void handleChangeUpdateChannel(ch)}
        onApplyMobileUpdate={() => void handleApplyMobileUpdate()}
        onDownloadApk={() =>
          openMobileApkDownload(updateState.apkUrl ?? updateState.releaseUrl)
        }
        onClose={() => setPushSheetOpen(false)}
        onSetBrowserNotifications={onSetBrowserNotifications}
        onSetCloudPushEnabled={onSetCloudPushEnabled}
        onToggleMute={onToggleMute}
        onChangeTimezone={onChangeTimezone}
        uiTheme={uiTheme}
        onChangeUiTheme={onChangeUiTheme}
        onSwitchToDesktopView={onSwitchToDesktopView}
        onOpenHelp={() => onOpenHelpForView(MOBILE_TAB_TO_HELP_VIEW[tab])}
      />
    </div>
  );
}
