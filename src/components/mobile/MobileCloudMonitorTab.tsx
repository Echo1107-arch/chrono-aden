import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Cloud,
  CloudOff,
  Coins,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Mail,
  Monitor,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { COIN_SHORT_LABELS } from '../../constants';
import type { CloudTrackerSyncApi } from '../../hooks/useCloudTrackerSync';
import type { SyncedTrackerReportRecord } from '../../lib/cloudSync';
import { isNativeMobileApp } from '../../lib/pushNotifications';
import { formatCompactNumber, formatFullNumber } from '../../lib/tracker';
import type { Character, CharacterGroup } from '../../types';

interface MobileCloudMonitorTabProps {
  nowMs: number;
  isOnline: boolean;
  cloud: CloudTrackerSyncApi;
  groups: CharacterGroup[];
  localCharacters: Character[];
  cloudPushActive: boolean;
  onOpenPushSheet: () => void;
  onImportReportToLocal: (report: SyncedTrackerReportRecord) => void;
  onNotify: (title: string, subtitle: string, kind?: 'info' | 'lead' | 'expired') => void;
}

function formatRelativeRu(targetMs: number, nowMs: number): string {
  if (!targetMs) return '—';
  const diffSec = Math.max(0, Math.floor((nowMs - targetMs) / 1000));
  if (diffSec < 15) return 'только что';
  if (diffSec < 60) return `${diffSec} сек`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} мин`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} ч`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays} дн`;
}

function reportHasShotAlert(report: SyncedTrackerReportRecord): boolean {
  const needsSoul = report.combatType === 'physical' || report.combatType === 'hybrid';
  const needsSpirit = report.combatType === 'magic' || report.combatType === 'hybrid';
  if (needsSoul && !report.soulshotsPresent) return true;
  if (needsSpirit && !report.spiritshotsPresent) return true;
  return false;
}

function isBetterReport(
  candidate: SyncedTrackerReportRecord,
  current: SyncedTrackerReportRecord,
): boolean {
  if (candidate.pollingActive !== current.pollingActive) {
    return candidate.pollingActive;
  }
  const candSrc = candidate.sourceUpdatedAtMs || 0;
  const currSrc = current.sourceUpdatedAtMs || 0;
  if (candSrc !== currSrc) return candSrc > currSrc;
  return (candidate.updatedAtMs || 0) > (current.updatedAtMs || 0);
}

function deduplicateCloudReports(
  reports: SyncedTrackerReportRecord[],
): SyncedTrackerReportRecord[] {
  const byIdentity = new Map<string, SyncedTrackerReportRecord>();
  for (const rep of reports) {
    const nameKey = rep.characterName.trim().toLowerCase();
    const srvKey = rep.serverName.trim().toLowerCase();
    const key = nameKey ? `${nameKey}::${srvKey}` : rep.characterId || rep.id;
    const existing = byIdentity.get(key);
    if (!existing || isBetterReport(rep, existing)) {
      byIdentity.set(key, rep);
    }
  }
  return Array.from(byIdentity.values()).sort((a, b) => {
    if (a.pollingActive !== b.pollingActive) return a.pollingActive ? -1 : 1;
    const aAlert = reportHasShotAlert(a);
    const bAlert = reportHasShotAlert(b);
    if (aAlert !== bAlert) return aAlert ? -1 : 1;
    return (b.updatedAtMs || 0) - (a.updatedAtMs || 0);
  });
}

export function MobileCloudMonitorTab({
  nowMs,
  isOnline,
  cloud,
  groups,
  localCharacters,
  cloudPushActive,
  onOpenPushSheet,
  onImportReportToLocal,
  onNotify,
}: MobileCloudMonitorTabProps) {
  const [authTab, setAuthTab] = useState<'login' | 'register'>('login');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [displayNameInput, setDisplayNameInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localAuthError, setLocalAuthError] = useState<string | null>(null);
  const [resetSentEmail, setResetSentEmail] = useState<string | null>(null);

  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('all');
  const [selectedGroupId, setSelectedGroupId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyAlerts, setOnlyAlerts] = useState(false);

  const deduplicatedAllReports = useMemo(
    () => deduplicateCloudReports(cloud.reports),
    [cloud.reports],
  );

  // PCs that actually publish or are desktop devices
  const pcDevices = useMemo(() => {
    const reportDeviceIds = new Set(cloud.reports.map((r) => r.deviceId));
    return cloud.devices
      .filter((d) => d.platform === 'desktop' || reportDeviceIds.has(d.deviceId))
      .sort((a, b) => b.lastSeenAtMs - a.lastSeenAtMs);
  }, [cloud.devices, cloud.reports]);

  const onlinePcCount = useMemo(
    () => pcDevices.filter((d) => nowMs - d.lastSeenAtMs < 3 * 60 * 1000).length,
    [pcDevices, nowMs],
  );

  const localCharById = useMemo(
    () => new Map(localCharacters.map((c) => [c.id, c])),
    [localCharacters],
  );

  const groupMatchers = useMemo(() => {
    const map = new Map<string, { idSet: Set<string>; nameServerKeys: Set<string> }>();
    for (const g of groups) {
      const idSet = new Set<string>(g.characterIds);
      const nameServerKeys = new Set<string>();
      for (const cid of g.characterIds) {
        const ch = localCharById.get(cid);
        if (ch && ch.name.trim()) {
          nameServerKeys.add(
            `${ch.name.trim().toLowerCase()}::${(ch.server || '').trim().toLowerCase()}`,
          );
        }
      }
      map.set(g.id, { idSet, nameServerKeys });
    }
    return map;
  }, [groups, localCharById]);

  const groupSummaries = useMemo(() => {
    const scopeReports =
      selectedDeviceId === 'all'
        ? deduplicatedAllReports
        : cloud.reports.filter((rep) => rep.deviceId === selectedDeviceId);

    return groups.map((g) => {
      const matcher = groupMatchers.get(g.id);
      let count = 0;
      let adena = 0;
      let coins = 0;
      if (matcher) {
        for (const rep of scopeReports) {
          const repKey = `${rep.characterName.trim().toLowerCase()}::${rep.serverName.trim().toLowerCase()}`;
          if (matcher.idSet.has(rep.characterId) || matcher.nameServerKeys.has(repKey)) {
            count += 1;
            adena += rep.adena;
            coins += rep.coins;
          }
        }
      }
      return { group: g, count, adena, coins };
    });
  }, [groups, groupMatchers, selectedDeviceId, deduplicatedAllReports, cloud.reports]);

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const baseList =
      selectedDeviceId === 'all'
        ? deduplicatedAllReports
        : cloud.reports.filter((rep) => rep.deviceId === selectedDeviceId);
    const activeMatcher =
      selectedGroupId === 'all' ? undefined : groupMatchers.get(selectedGroupId);

    return baseList.filter((rep) => {
      if (activeMatcher) {
        const repKey = `${rep.characterName.trim().toLowerCase()}::${rep.serverName.trim().toLowerCase()}`;
        if (!activeMatcher.idSet.has(rep.characterId) && !activeMatcher.nameServerKeys.has(repKey)) {
          return false;
        }
      }
      if (onlyAlerts && !reportHasShotAlert(rep)) return false;
      if (q) {
        const hay = `${rep.characterName} ${rep.serverName} ${rep.deviceName} ${rep.charClass}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    deduplicatedAllReports,
    cloud.reports,
    selectedDeviceId,
    selectedGroupId,
    groupMatchers,
    onlyAlerts,
    searchQuery,
  ]);

  const totals = useMemo(() => {
    let adena = 0;
    let coins = 0;
    let alerts = 0;
    let liveCount = 0;
    for (const rep of filteredReports) {
      adena += rep.adena;
      coins += rep.coins;
      if (reportHasShotAlert(rep)) alerts += 1;
      if (rep.pollingActive) liveCount += 1;
    }
    return { adena, coins, alerts, liveCount };
  }, [filteredReports]);

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalAuthError(null);
    setResetSentEmail(null);
    cloud.clearError();

    const email = emailInput.trim();
    if (!email || !email.includes('@')) {
      setLocalAuthError('Введите корректный Email.');
      return;
    }
    if (passwordInput.length < 6) {
      setLocalAuthError('Пароль должен содержать минимум 6 символов.');
      return;
    }
    if (authTab === 'register' && passwordInput !== confirmPasswordInput) {
      setLocalAuthError('Пароли не совпадают.');
      return;
    }

    try {
      if (authTab === 'register') {
        await cloud.registerWithEmail(email, passwordInput, displayNameInput.trim() || undefined);
        onNotify('Аккаунт создан', 'Подключено к облаку мониторинга', 'info');
      } else {
        await cloud.signInWithEmail(email, passwordInput);
        onNotify('Вход выполнен', 'Мониторинг ПК подключён', 'info');
      }
      setPasswordInput('');
      setConfirmPasswordInput('');
    } catch {
      // Displayed via cloud.error
    }
  };

  const handleForgotPassword = async () => {
    setLocalAuthError(null);
    setResetSentEmail(null);
    cloud.clearError();
    const email = emailInput.trim();
    if (!email || !email.includes('@')) {
      setLocalAuthError('Укажите ваш Email для сброса пароля.');
      return;
    }
    try {
      await cloud.resetPassword(email);
      setResetSentEmail(email);
    } catch {
      // Displayed via cloud.error
    }
  };

  const handleGoogleSignIn = async () => {
    setLocalAuthError(null);
    cloud.clearError();
    try {
      await cloud.signIn();
      onNotify('Вход через Google выполнен', 'Мониторинг ПК подключён', 'info');
    } catch {
      // Displayed via cloud.error
    }
  };

  // --- AUTH LOADING ---
  if (!cloud.authReady) {
    return (
      <div className="bg-[#131820] border border-[#222B3A] rounded-2xl p-8 flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-6 h-6 text-[#D4A14A] animate-spin" />
        <p className="text-xs text-[#9BA6B8]">Подключение к облаку...</p>
      </div>
    );
  }

  // --- SIGNED OUT VIEW ---
  if (!cloud.user) {
    const activeErr = localAuthError || cloud.error;
    return (
      <div className="space-y-4">
        <section className="bg-[#131820] border border-[#222B3A] rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#D4A14A]/15 border border-[#D4A14A]/35 flex items-center justify-center shrink-0">
              <Cloud className="w-5 h-5 text-[#E6B862]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-display font-semibold text-[#F1F5F9]">
                Облачный мониторинг с ПК
              </h2>
              <p className="text-xs text-[#8C98AB]">
                Смотрите уровень, опыт, Адену, Монеты и заряды с компьютеров на телефоне
              </p>
            </div>
          </div>

          {!isOnline && (
            <div className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-[#262016] border border-[#D4A14A]/40 text-xs text-[#E6B862]">
              <CloudOff className="w-4 h-4 shrink-0" />
              <span>Нет подключения к интернету</span>
            </div>
          )}

          {/* Login / Register segmented switch */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#0C0F14] border border-[#222B3A] rounded-xl">
            <button
              type="button"
              onClick={() => {
                setAuthTab('login');
                setLocalAuthError(null);
                cloud.clearError();
              }}
              className={`min-h-[40px] text-xs font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 ${
                authTab === 'login' ? 'bg-[#1D2533] text-[#F1F5F9]' : 'text-[#8C98AB]'
              }`}
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Вход</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthTab('register');
                setLocalAuthError(null);
                cloud.clearError();
              }}
              className={`min-h-[40px] text-xs font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 ${
                authTab === 'register' ? 'bg-[#1D2533] text-[#F1F5F9]' : 'text-[#8C98AB]'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Регистрация</span>
            </button>
          </div>

          <form onSubmit={(e) => void handleEmailSubmit(e)} className="space-y-3">
            {authTab === 'register' && (
              <div className="space-y-1">
                <label className="text-xs text-[#9BA6B8]">Имя (необязательно)</label>
                <input
                  type="text"
                  value={displayNameInput}
                  onChange={(e) => setDisplayNameInput(e.target.value)}
                  placeholder="Например, Основной аккаунт"
                  className="w-full min-h-[44px] px-3.5 text-sm bg-[#0C0F14] border border-[#283344] rounded-xl text-[#F1F5F9] placeholder-[#5F6C80] focus:outline-none focus:border-[#D4A14A]"
                />
              </div>
            )}

            <div className="space-y-1">
              <label className="text-xs text-[#9BA6B8]">Email</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#6B778B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="email"
                  autoComplete="email"
                  required
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full min-h-[44px] pl-10 pr-3.5 text-sm bg-[#0C0F14] border border-[#283344] rounded-xl text-[#F1F5F9] placeholder-[#5F6C80] focus:outline-none focus:border-[#D4A14A]"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs text-[#9BA6B8]">Пароль</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#6B778B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={authTab === 'register' ? 'new-password' : 'current-password'}
                  required
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="Минимум 6 символов"
                  className="w-full min-h-[44px] pl-10 pr-11 text-sm bg-[#0C0F14] border border-[#283344] rounded-xl text-[#F1F5F9] placeholder-[#5F6C80] focus:outline-none focus:border-[#D4A14A]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((p) => !p)}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center text-[#7E8B9E]"
                  aria-label={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {authTab === 'register' && (
              <div className="space-y-1">
                <label className="text-xs text-[#9BA6B8]">Повторите пароль</label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={confirmPasswordInput}
                  onChange={(e) => setConfirmPasswordInput(e.target.value)}
                  placeholder="Повторите пароль"
                  className="w-full min-h-[44px] px-3.5 text-sm bg-[#0C0F14] border border-[#283344] rounded-xl text-[#F1F5F9] placeholder-[#5F6C80] focus:outline-none focus:border-[#D4A14A]"
                />
              </div>
            )}

            {activeErr && (
              <div className="px-3.5 py-2.5 rounded-xl bg-[#2B171A] border border-[#5B252B] text-xs text-[#FCA5A5] leading-relaxed">
                {activeErr}
              </div>
            )}

            {resetSentEmail && (
              <div className="px-3.5 py-2.5 rounded-xl bg-[#13221C] border border-[#25453A] text-xs text-[#6EE7B7]">
                Письмо для сброса пароля отправлено на {resetSentEmail}.
              </div>
            )}

            <button
              type="submit"
              disabled={cloud.authBusy || !isOnline}
              className="w-full min-h-[48px] text-sm font-semibold text-[#111317] bg-[#D4A14A] active:bg-[#E2B361] disabled:opacity-60 rounded-xl transition-colors flex items-center justify-center gap-2"
            >
              {cloud.authBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : authTab === 'register' ? (
                <UserPlus className="w-4 h-4" />
              ) : (
                <LogIn className="w-4 h-4" />
              )}
              <span>{authTab === 'register' ? 'Создать аккаунт' : 'Войти по Email'}</span>
            </button>

            {authTab === 'login' && (
              <button
                type="button"
                disabled={cloud.authBusy}
                onClick={() => void handleForgotPassword()}
                className="w-full min-h-[38px] text-xs text-[#9BA6B8] active:text-[#E6B862]"
              >
                Забыли пароль?
              </button>
            )}
          </form>

          {isNativeMobileApp() ? (
            <p className="text-[11px] text-[#7E8B9E] leading-relaxed text-center pt-1">
              Используйте Email и пароль от того же аккаунта, в который выполнен вход на ПК в разделе «Облако (ПК)».
            </p>
          ) : (
            <>
              <div className="relative py-1">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-[#222B3A]" />
                </div>
                <div className="relative flex justify-center">
                  <span className="bg-[#131820] px-3 text-[11px] text-[#7E8B9E]">или</span>
                </div>
              </div>

              <button
                type="button"
                disabled={cloud.authBusy || !isOnline}
                onClick={() => void handleGoogleSignIn()}
                className="w-full min-h-[46px] text-sm font-medium bg-[#1A212D] active:bg-[#232D3E] border border-[#2A3547] text-[#F1F5F9] rounded-xl transition-colors flex items-center justify-center gap-2"
              >
                <Sparkles className="w-4 h-4 text-[#D4A14A]" />
                <span>Войти через Google</span>
              </button>
            </>
          )}
        </section>
      </div>
    );
  }

  // --- SIGNED IN: ADAPTIVE MOBILE CLOUD MONITOR ---
  return (
    <div className="space-y-4">
      {/* Account header strip */}
      <section className="bg-[#131820] border border-[#222B3A] rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-[#F1F5F9] truncate">
              {cloud.user.displayName || cloud.user.email || 'Аккаунт облака'}
            </p>
            <p className="text-xs text-[#8C98AB] truncate">
              {cloud.user.email}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onOpenPushSheet}
              className={`min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-xl border transition-colors ${
                cloudPushActive
                  ? 'bg-[#13221C] border-[#25453A] text-[#6EE7B7]'
                  : 'bg-[#1A212D] border-[#2A3547] text-[#9BA6B8]'
              }`}
              title={
                cloudPushActive
                  ? 'Push-уведомления по зарядам включены'
                  : 'Настроить Push-уведомления по зарядам'
              }
              aria-label="Настроить Push-уведомления"
            >
              <Bell className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={cloud.syncing || !isOnline}
              onClick={() => {
                void cloud.pushNow().then(() => {
                  onNotify('Облако обновлено', 'Данные синхронизированы', 'info');
                });
              }}
              className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-xl bg-[#1A212D] border border-[#2A3547] text-[#CBD5E1] disabled:opacity-50"
              aria-label="Синхронизировать"
            >
              <RefreshCw className={`w-4 h-4 ${cloud.syncing ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => void cloud.signOut()}
              className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-xl bg-[#1A212D] border border-[#2A3547] text-[#9BA6B8] active:text-[#FCA5A5]"
              aria-label="Выйти из аккаунта"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        {cloud.error && (
          <div className="px-3 py-2 rounded-xl bg-[#2B171A] border border-[#5B252B] text-xs text-[#FCA5A5]">
            {cloud.error}
          </div>
        )}
      </section>

      {/* 2x2 Summary KPI Grid */}
      <div className="grid grid-cols-2 gap-3">
        <div className="bg-[#131820] border border-[#222B3A] rounded-2xl p-3.5">
          <div className="flex items-center justify-between text-xs text-[#8C98AB]">
            <span>ПК онлайн</span>
            <Monitor className="w-3.5 h-3.5 text-[#4ADE80]" />
          </div>
          <p className="text-xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1">
            {onlinePcCount}{' '}
            <span className="text-xs font-normal text-[#7E8B9E]">/ {pcDevices.length}</span>
          </p>
        </div>

        <div className="bg-[#131820] border border-[#222B3A] rounded-2xl p-3.5">
          <div className="flex items-center justify-between text-xs text-[#8C98AB]">
            <span>Персонажей</span>
            {totals.alerts > 0 && <AlertTriangle className="w-3.5 h-3.5 text-[#F87171]" />}
          </div>
          <p className="text-xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1">
            {filteredReports.length}
            {totals.alerts > 0 && (
              <span className="text-xs font-normal text-[#F87171] ml-1.5">
                · {totals.alerts} алерт
              </span>
            )}
          </p>
        </div>

        <div className="bg-[#131820] border border-[#222B3A] rounded-2xl p-3.5">
          <div className="flex items-center justify-between text-xs text-[#8C98AB]">
            <span>Общая Адена</span>
            <Coins className="w-3.5 h-3.5 text-[#D4A14A]" />
          </div>
          <p className="text-lg font-mono font-semibold tabular-nums text-[#F4D08A] mt-1 truncate">
            {formatCompactNumber(totals.adena)}
          </p>
        </div>

        <div className="bg-[#131820] border border-[#222B3A] rounded-2xl p-3.5">
          <div className="flex items-center justify-between text-xs text-[#8C98AB]">
            <span>Общие Монеты</span>
            <Coins className="w-3.5 h-3.5 text-[#60A5FA]" />
          </div>
          <p className="text-lg font-mono font-semibold tabular-nums text-[#93C5FD] mt-1 truncate">
            {formatCompactNumber(totals.coins)}
          </p>
        </div>
      </div>

      {/* Horizontal PC Selector */}
      {pcDevices.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1 -mx-4 px-4">
          <button
            type="button"
            onClick={() => setSelectedDeviceId('all')}
            className={`min-h-[40px] px-3.5 text-xs font-medium rounded-xl border transition-colors whitespace-nowrap shrink-0 ${
              selectedDeviceId === 'all'
                ? 'bg-[#D4A14A]/15 border-[#D4A14A]/50 text-[#F4D08A]'
                : 'bg-[#131820] border-[#222B3A] text-[#9BA6B8]'
            }`}
          >
            Все ПК ({deduplicatedAllReports.length})
          </button>
          {pcDevices.map((dev) => {
            const devOnline = nowMs - dev.lastSeenAtMs < 3 * 60 * 1000;
            const active = selectedDeviceId === dev.deviceId;
            return (
              <button
                key={dev.id}
                type="button"
                onClick={() => setSelectedDeviceId(dev.deviceId)}
                className={`min-h-[40px] px-3.5 text-xs font-medium rounded-xl border inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#D4A14A]/15 border-[#D4A14A]/50 text-[#F4D08A]'
                    : 'bg-[#131820] border-[#222B3A] text-[#CBD5E1]'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    devOnline ? 'bg-[#4ADE80]' : 'bg-[#64748B]'
                  }`}
                />
                <span>{dev.name}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Horizontal Group Selector with aggregated cloud resources */}
      {groupSummaries.length > 0 && (
        <div className="flex items-stretch gap-2 overflow-x-auto pb-1 -mx-4 px-4">
          <button
            type="button"
            onClick={() => setSelectedGroupId('all')}
            className={`min-h-[48px] px-3.5 py-1.5 rounded-xl border text-left transition-colors shrink-0 ${
              selectedGroupId === 'all'
                ? 'bg-[#1D2432] border-[#D4A14A]/50 text-[#F1F5F9]'
                : 'bg-[#131820] border-[#222B3A] text-[#9BA6B8]'
            }`}
          >
            <p className="text-xs font-semibold whitespace-nowrap">Все группы</p>
            <p className="text-[11px] font-mono text-[#7E8B9E]">Без фильтра</p>
          </button>
          {groupSummaries.map(({ group, count, adena, coins }) => {
            const active = selectedGroupId === group.id;
            return (
              <button
                key={group.id}
                type="button"
                onClick={() =>
                  setSelectedGroupId((prev) => (prev === group.id ? 'all' : group.id))
                }
                className={`min-h-[48px] px-3.5 py-1.5 rounded-xl border text-left transition-colors shrink-0 ${
                  active
                    ? 'bg-[#1D2432] border-[#D4A14A]/50'
                    : 'bg-[#131820] border-[#222B3A]'
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: group.colorHex }}
                  />
                  <span className="text-xs font-semibold text-[#F1F5F9] whitespace-nowrap">
                    {group.name}
                  </span>
                  <span className="text-[11px] font-mono text-[#7E8B9E]">({count})</span>
                </div>
                <p className="text-[11px] font-mono tabular-nums text-[#CBD5E1] mt-0.5 whitespace-nowrap">
                  {formatCompactNumber(adena)} ад. · {formatCompactNumber(coins)} мон.
                </p>
              </button>
            );
          })}
        </div>
      )}

      {/* Search + Only alerts toggle */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-[#7E8B9E] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Персонаж, сервер, ПК..."
            className="w-full min-h-[44px] pl-10 pr-3 text-sm bg-[#131820] border border-[#242F40] rounded-xl text-[#F1F5F9] placeholder-[#6B778B] focus:outline-none focus:border-[#D4A14A]"
          />
        </div>
        <button
          type="button"
          onClick={() => setOnlyAlerts((v) => !v)}
          className={`min-h-[44px] px-3 text-xs font-medium rounded-xl border inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
            onlyAlerts
              ? 'bg-[#361C20] border-[#7F2D36] text-[#FCA5A5]'
              : 'bg-[#131820] border-[#242F40] text-[#9BA6B8]'
          }`}
        >
          <AlertTriangle className="w-3.5 h-3.5" />
          <span>Алерты</span>
        </button>
      </div>

      {/* Adaptive Monitoring Cards */}
      {filteredReports.length === 0 ? (
        <div className="bg-[#131820] border border-[#222B3A] rounded-2xl p-6 text-center space-y-2">
          <Monitor className="w-8 h-8 text-[#5E6A7D] mx-auto" />
          <p className="text-sm font-medium text-[#CBD5E1]">
            {cloud.reports.length === 0
              ? 'Нет данных мониторинга с ПК'
              : 'По фильтру ничего не найдено'}
          </p>
          <p className="text-xs text-[#7E8B9E] leading-relaxed">
            {cloud.reports.length === 0
              ? 'Войдите в этот же аккаунт на компьютере в «Хронометре Адена» и запустите трекер окон — данные появятся здесь автоматически.'
              : 'Сбросьте поиск или выберите «Все ПК».'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredReports.map((rep) => {
            const hasAlert = reportHasShotAlert(rep);
            const needsSoul = rep.combatType === 'physical' || rep.combatType === 'hybrid';
            const needsSpirit = rep.combatType === 'magic' || rep.combatType === 'hybrid';
            const coinLabel = COIN_SHORT_LABELS[rep.chronicle || 'main'];
            const lastMs = rep.sourceUpdatedAtMs || rep.updatedAtMs;
            const isFreshLive = rep.pollingActive && nowMs - lastMs < 3 * 60 * 1000;

            return (
              <article
                key={rep.id}
                className={`bg-[#131820] border rounded-2xl p-4 space-y-3 ${
                  hasAlert ? 'border-[#7F2D36]' : 'border-[#222B3A]'
                }`}
              >
                {/* Header: Name, Level, Live Telemetry */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-3 h-3 rounded-full shrink-0 mt-0.5"
                      style={{ backgroundColor: rep.colorHex || '#D4A14A' }}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="text-[15px] font-semibold text-[#F1F5F9] truncate">
                          {rep.characterName}
                        </h3>
                        <span className="text-xs font-mono tabular-nums text-[#E6B862] shrink-0">
                          Ур. {rep.level}
                        </span>
                      </div>
                      <p className="text-xs text-[#8C98AB] truncate">
                        {[rep.charClass, rep.serverName, rep.deviceName]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    {isFreshLive ? (
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#4ADE80]">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#4ADE80] animate-pulse" />
                        <span>В эфире</span>
                      </span>
                    ) : (
                      <span className="text-[11px] font-mono tabular-nums text-[#7E8B9E]">
                        {formatRelativeRu(lastMs, nowMs)}
                      </span>
                    )}
                  </div>
                </div>

                {/* EXP Bar */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#8C98AB]">Опыт</span>
                    <span className="font-mono tabular-nums text-[#E6E9EF] font-medium">
                      {rep.expPercent.toFixed(2)}%
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-[#0C0F14] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#D4A14A] transition-all duration-300"
                      style={{
                        width: `${Math.max(1, Math.min(100, rep.expPercent))}%`,
                      }}
                    />
                  </div>
                </div>

                {/* Adena & Coins */}
                <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-[#1C2432]">
                  <div>
                    <p className="text-[11px] text-[#7E8B9E]">Адена</p>
                    <p className="text-sm font-mono font-semibold tabular-nums text-[#F4D08A]">
                      {formatCompactNumber(rep.adena)}
                    </p>
                    <p className="text-[10px] font-mono tabular-nums text-[#697588] truncate">
                      {formatFullNumber(rep.adena)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#7E8B9E]">{coinLabel}</p>
                    <p className="text-sm font-mono font-semibold tabular-nums text-[#93C5FD]">
                      {formatCompactNumber(rep.coins)}
                    </p>
                    <p className="text-[10px] font-mono tabular-nums text-[#697588] truncate">
                      {formatFullNumber(rep.coins)}
                    </p>
                  </div>
                </div>

                {/* Soulshots & Spiritshots */}
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#1C2432] text-xs">
                  <div
                    className={`px-3 py-2 rounded-xl border flex items-center justify-between gap-1.5 ${
                      !needsSoul
                        ? 'bg-[#0F131B] border-[#1F2735] text-[#6B778B]'
                        : rep.soulshotsPresent
                          ? 'bg-[#10201A] border-[#1F4436] text-[#6EE7B7]'
                          : 'bg-[#2A1519] border-[#6A262E] text-[#FCA5A5]'
                    }`}
                  >
                    <span className="truncate">Заряды Души</span>
                    <span className="inline-flex items-center gap-1 font-semibold shrink-0">
                      {!needsSoul ? (
                        '—'
                      ) : rep.soulshotsPresent ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Есть</span>
                        </>
                      ) : (
                        <>
                          <AlertTriangle className="w-3.5 h-3.5" />
                          <span>Нет</span>
                        </>
                      )}
                    </span>
                  </div>

                  <div
                    className={`px-3 py-2 rounded-xl border flex items-center justify-between gap-1.5 ${
                      !needsSpirit
                        ? 'bg-[#0F131B] border-[#1F2735] text-[#6B778B]'
                        : rep.spiritshotsPresent
                          ? 'bg-[#101C28] border-[#21415E] text-[#93C5FD]'
                          : 'bg-[#2A1519] border-[#6A262E] text-[#FCA5A5]'
                    }`}
                  >
                    <span className="truncate">Заряды Духа</span>
                    <span className="inline-flex items-center gap-1 font-semibold shrink-0">
                      {!needsSpirit ? (
                        '—'
                      ) : rep.spiritshotsPresent ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Есть</span>
                        </>
                      ) : (
                        <>
                          <AlertTriangle className="w-3.5 h-3.5" />
                          <span>Нет</span>
                        </>
                      )}
                    </span>
                  </div>
                </div>

                {/* Compact touch actions */}
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onImportReportToLocal(rep)}
                    className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 text-xs font-medium bg-[#1A212D] active:bg-[#232E40] border border-[#2A3547] text-[#CBD5E1] rounded-xl transition-colors whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 text-[#D4A14A]" />
                    <span>Обновить у себя</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void cloud.removeReport(rep.id)}
                    className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center bg-[#1A212D] active:bg-[#311A1E] border border-[#2A3547] text-[#8C98AB] active:text-[#FCA5A5] rounded-xl transition-colors"
                    aria-label="Удалить отчёт"
                    title="Удалить устаревший отчёт"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
