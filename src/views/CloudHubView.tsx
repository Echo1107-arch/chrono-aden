import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Cloud,
  CloudOff,
  Coins,
  Copy,
  Download,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Mail,
  Monitor,
  Pencil,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  UploadCloud,
  UserPlus,
  Users,
} from 'lucide-react';
import type { CloudTrackerSyncApi } from '../hooks/useCloudTrackerSync';
import type { SyncedTrackerReportRecord } from '../lib/cloudSync';
import { isDesktopApp } from '../lib/storage';
import { formatCompactNumber, formatFullNumber } from '../lib/tracker';
import type { Character, CharacterGroup } from '../types';

interface CloudHubViewProps {
  nowMs: number;
  isOnline: boolean;
  localCharacterCount: number;
  groups?: CharacterGroup[];
  localCharacters?: Character[];
  cloud: CloudTrackerSyncApi;
  onImportReportToLocal: (report: SyncedTrackerReportRecord) => void;
  onNotify: (title: string, subtitle: string, kind?: 'info' | 'lead' | 'expired') => void;
}

function formatRelativeRu(targetMs: number, nowMs: number): string {
  if (!targetMs) return '—';
  const diffSec = Math.max(0, Math.floor((nowMs - targetMs) / 1000));
  if (diffSec < 15) return 'только что';
  if (diffSec < 60) return `${diffSec} сек назад`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} мин назад`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} ч назад`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays} дн назад`;
}

function reportHasAlert(report: SyncedTrackerReportRecord): boolean {
  const needsSoul = report.combatType === 'physical' || report.combatType === 'hybrid';
  const needsSpirit = report.combatType === 'magic' || report.combatType === 'hybrid';
  if (needsSoul && !report.soulshotsPresent) return true;
  if (needsSpirit && !report.spiritshotsPresent) return true;
  if (report.lowStockCount > 0) return true;
  return report.consumables.some((c) => c.isLow);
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
    return (b.updatedAtMs || 0) - (a.updatedAtMs || 0);
  });
}

export function CloudHubView({
  nowMs,
  isOnline,
  localCharacterCount,
  groups = [],
  localCharacters = [],
  cloud,
  onImportReportToLocal,
  onNotify,
}: CloudHubViewProps) {
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('all');
  const [selectedGroupId, setSelectedGroupId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyAlerts, setOnlyAlerts] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(cloud.deviceConfig.deviceName);
  const [confirmDeleteDeviceId, setConfirmDeleteDeviceId] = useState<string | null>(null);
  const [authTab, setAuthTab] = useState<'login' | 'register'>('login');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [displayNameInput, setDisplayNameInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localAuthError, setLocalAuthError] = useState<string | null>(null);
  const [resetSentEmail, setResetSentEmail] = useState<string | null>(null);
  const [showPairingInput, setShowPairingInput] = useState<boolean>(false);
  const [pairingInput, setPairingInput] = useState('');
  const [generatedPairingCode, setGeneratedPairingCode] = useState('');
  const [pairingCopied, setPairingCopied] = useState(false);
  const runningDesktop = isDesktopApp();

  const deduplicatedAllReports = useMemo(
    () => deduplicateCloudReports(cloud.reports),
    [cloud.reports],
  );

  const localCharById = useMemo(
    () => new Map(localCharacters.map((c) => [c.id, c])),
    [localCharacters],
  );

  const groupMatchers = useMemo(() => {
    const map = new Map<
      string,
      { idSet: Set<string>; nameServerKeys: Set<string> }
    >();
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

  const activeGroup = useMemo(
    () => (selectedGroupId === 'all' ? null : groups.find((g) => g.id === selectedGroupId) ?? null),
    [groups, selectedGroupId],
  );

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
    const activeMatcher = activeGroup ? groupMatchers.get(activeGroup.id) : undefined;
    return baseList.filter((rep) => {
      if (activeMatcher) {
        const repKey = `${rep.characterName.trim().toLowerCase()}::${rep.serverName.trim().toLowerCase()}`;
        if (!activeMatcher.idSet.has(rep.characterId) && !activeMatcher.nameServerKeys.has(repKey)) {
          return false;
        }
      }
      if (onlyAlerts && !reportHasAlert(rep)) return false;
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
    activeGroup,
    groupMatchers,
    onlyAlerts,
    searchQuery,
  ]);

  const totals = useMemo(() => {
    let adena = 0;
    let coins = 0;
    let alertReports = 0;
    for (const rep of filteredReports) {
      adena += rep.adena;
      coins += rep.coins;
      if (reportHasAlert(rep)) alertReports += 1;
    }
    return { adena, coins, alertReports };
  }, [filteredReports]);

  const handleSaveDeviceName = async () => {
    const clean = draftName.trim();
    if (!clean) return;
    setEditingName(false);
    await cloud.renameDevice(clean);
    onNotify('Имя устройства обновлено', clean, 'info');
  };

  const handlePushNow = async () => {
    const count = await cloud.pushNow();
    onNotify(
      'Синхронизация завершена',
      count > 0
        ? `Отправлено персонажей: ${count}`
        : 'Данные этого устройства актуальны в облаке',
      'info',
    );
  };

  const handleSignIn = async () => {
    setLocalAuthError(null);
    setResetSentEmail(null);
    try {
      await cloud.signIn();
      onNotify('Вход выполнен', 'Облачная синхронизация подключена', 'info');
    } catch {
      // Error displayed in banner
    }
  };

  const handleEmailAuthSubmit = async () => {
    setLocalAuthError(null);
    setResetSentEmail(null);
    const cleanEmail = emailInput.trim();
    if (!cleanEmail) {
      setLocalAuthError('Введите Email.');
      return;
    }
    if (!passwordInput) {
      setLocalAuthError('Введите пароль.');
      return;
    }
    if (authTab === 'register') {
      if (passwordInput.length < 6) {
        setLocalAuthError('Пароль должен содержать минимум 6 символов.');
        return;
      }
      if (passwordInput !== confirmPasswordInput) {
        setLocalAuthError('Пароли не совпадают.');
        return;
      }
      try {
        await cloud.registerWithEmail(cleanEmail, passwordInput, displayNameInput.trim() || undefined);
        setPasswordInput('');
        setConfirmPasswordInput('');
        onNotify('Аккаунт создан', 'Облачная синхронизация подключена', 'info');
      } catch {
        // Error displayed in banner
      }
      return;
    }

    try {
      await cloud.signInWithEmail(cleanEmail, passwordInput);
      setPasswordInput('');
      onNotify('Вход выполнен', 'Облачная синхронизация подключена', 'info');
    } catch {
      // Error displayed in banner
    }
  };

  const handleResetPassword = async () => {
    setLocalAuthError(null);
    setResetSentEmail(null);
    const cleanEmail = emailInput.trim();
    if (!cleanEmail) {
      setLocalAuthError('Сначала введите Email, чтобы отправить письмо для сброса пароля.');
      return;
    }
    try {
      await cloud.resetPassword(cleanEmail);
      setResetSentEmail(cleanEmail);
      onNotify('Письмо отправлено', `Инструкция по сбросу пароля отправлена на ${cleanEmail}`, 'info');
    } catch {
      // Error displayed in banner
    }
  };

  const handleSignInWithCode = async () => {
    const clean = pairingInput.trim();
    if (!clean) return;
    try {
      await cloud.signInWithPairingCode(clean);
      setPairingInput('');
      onNotify('ПК подключён', 'Облачная синхронизация активна и сохранена', 'info');
    } catch {
      // Error displayed in banner
    }
  };

  const handleGeneratePairingCode = async () => {
    try {
      const code = await cloud.generatePairingCode();
      setGeneratedPairingCode(code);
      try {
        await navigator.clipboard.writeText(code);
        setPairingCopied(true);
        window.setTimeout(() => setPairingCopied(false), 3000);
        onNotify(
          'Код для ПК скопирован',
          'Вставьте его в настольном приложении во вкладке «Облако (ПК)»',
          'info',
        );
      } catch {
        onNotify('Код для ПК создан', 'Нажмите «Копировать код» и вставьте на ПК', 'info');
      }
    } catch {
      // Error displayed in banner
    }
  };

  const handleCopyPairingCode = async () => {
    if (!generatedPairingCode) return;
    try {
      await navigator.clipboard.writeText(generatedPairingCode);
      setPairingCopied(true);
      window.setTimeout(() => setPairingCopied(false), 2500);
    } catch {
      // Ignore clipboard failure
    }
  };

  if (!cloud.authReady) {
    return (
      <div className="bg-[#11161F] border border-[#222C3C] rounded-lg p-10 flex items-center justify-center gap-3 text-sm text-[#9BA6B8]">
        <Loader2 className="w-4 h-4 animate-spin text-[#D4A14A]" />
        <span>Проверка облачной сессии…</span>
      </div>
    );
  }

  if (!cloud.user) {
    return (
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="bg-[#11161F] border border-[#243044] rounded-xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-[#1A2230] border border-[#D4A14A]/40 flex items-center justify-center shrink-0">
              <Cloud className="w-6 h-6 text-[#E6B862]" />
            </div>
            <div className="space-y-1">
              <h2 className="text-xl font-display font-bold text-[#F1F5F9]">
                Облачный центр трекера (до 5+ ПК в разных сетях)
              </h2>
              <p className="text-sm text-[#9BA6B8] leading-relaxed">
                Собирайте данные трекера со всех ваших компьютеров в одно место в реальном времени —
                без VPN, локальной сети и проброса портов.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-[#0D1118] border border-[#1F2937] rounded-lg p-4 space-y-1.5">
              <div className="text-xs font-semibold text-[#E6B862]">1. Войдите на каждом ПК</div>
              <p className="text-xs text-[#9BA6B8] leading-relaxed">
                Установите «Хронометр Адена» на нужные ПК (дома, на работе, на сервере) и войдите
                в один и тот же аккаунт (по Email или через Google).
              </p>
            </div>
            <div className="bg-[#0D1118] border border-[#1F2937] rounded-lg p-4 space-y-1.5">
              <div className="text-xs font-semibold text-[#E6B862]">2. Трекер отправляет сам</div>
              <p className="text-xs text-[#9BA6B8] leading-relaxed">
                Как только трекер считает уровень, %, адену, монеты, заряды или расходники, ПК
                автоматически обновит свою карточку в облаке.
              </p>
            </div>
            <div className="bg-[#0D1118] border border-[#1F2937] rounded-lg p-4 space-y-1.5">
              <div className="text-xs font-semibold text-[#E6B862]">3. Единая сводка везде</div>
              <p className="text-xs text-[#9BA6B8] leading-relaxed">
                Смотрите все 5 ПК с главного компьютера или с телефона, фильтруйте нехватку запасов
                и забирайте данные в локальный список.
              </p>
            </div>
          </div>

          {(localAuthError || cloud.error) && (
            <div className="bg-[#2B171A] border border-[#5B252B] rounded-lg p-3.5 text-xs text-[#FCA5A5] flex items-start justify-between gap-3">
              <span>{localAuthError || cloud.error}</span>
              <button
                type="button"
                onClick={() => {
                  setLocalAuthError(null);
                  cloud.clearError();
                }}
                className="text-[#FCA5A5]/70 hover:text-[#FCA5A5] shrink-0"
              >
                Скрыть
              </button>
            </div>
          )}

          {resetSentEmail && (
            <div className="bg-[#12211B] border border-[#245A3D] rounded-lg p-3.5 text-xs text-[#A7F3D0] flex items-start justify-between gap-3">
              <span>
                Письмо для сброса пароля отправлено на <strong>{resetSentEmail}</strong>. Проверьте
                входящие и папку «Спам».
              </span>
              <button
                type="button"
                onClick={() => setResetSentEmail(null)}
                className="text-[#A7F3D0]/70 hover:text-[#A7F3D0] shrink-0"
              >
                Скрыть
              </button>
            </div>
          )}

          {/* Email + Password Auth Card */}
          <div className="bg-[#0D1118] border border-[#243044] rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex bg-[#131924] border border-[#222C3C] rounded-lg p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('login');
                    setLocalAuthError(null);
                    setResetSentEmail(null);
                    cloud.clearError();
                  }}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    authTab === 'login'
                      ? 'bg-[#D4A14A] text-[#111317]'
                      : 'text-[#9BA6B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  Вход по Email
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('register');
                    setLocalAuthError(null);
                    setResetSentEmail(null);
                    cloud.clearError();
                  }}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    authTab === 'register'
                      ? 'bg-[#D4A14A] text-[#111317]'
                      : 'text-[#9BA6B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  Регистрация
                </button>
              </div>
              <span className="text-[11px] text-[#7E8B9E]">
                Без подтверждения почты · работает сразу на всех ПК
              </span>
            </div>

            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                void handleEmailAuthSubmit();
              }}
            >
              {authTab === 'register' && (
                <div>
                  <label className="block text-[11px] font-medium text-[#9BA6B8] mb-1">
                    Имя профиля (необязательно)
                  </label>
                  <input
                    type="text"
                    value={displayNameInput}
                    onChange={(e) => setDisplayNameInput(e.target.value)}
                    disabled={cloud.authBusy || !isOnline}
                    maxLength={60}
                    placeholder="Например: Coremar"
                    autoComplete="name"
                    className="w-full px-3 py-2 text-sm bg-[#121721] border border-[#2A3649] focus:border-[#D4A14A] rounded-md text-[#F1F5F9] placeholder:text-[#526075] focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label className="block text-[11px] font-medium text-[#9BA6B8] mb-1">Email</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="email"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    disabled={cloud.authBusy || !isOnline}
                    placeholder="you@example.com"
                    autoComplete="email"
                    className="w-full pl-9 pr-3 py-2 text-sm bg-[#121721] border border-[#2A3649] focus:border-[#D4A14A] rounded-md text-[#F1F5F9] placeholder:text-[#526075] focus:outline-none"
                  />
                </div>
              </div>

              <div className={authTab === 'register' ? 'grid grid-cols-1 sm:grid-cols-2 gap-3' : ''}>
                <div>
                  <label className="block text-[11px] font-medium text-[#9BA6B8] mb-1">
                    Пароль
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={passwordInput}
                      onChange={(e) => setPasswordInput(e.target.value)}
                      disabled={cloud.authBusy || !isOnline}
                      placeholder={authTab === 'register' ? 'Минимум 6 символов' : 'Введите пароль'}
                      autoComplete={authTab === 'register' ? 'new-password' : 'current-password'}
                      className="w-full pl-9 pr-9 py-2 text-sm bg-[#121721] border border-[#2A3649] focus:border-[#D4A14A] rounded-md text-[#F1F5F9] placeholder:text-[#526075] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#CBD5E1]"
                      aria-label={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {authTab === 'register' && (
                  <div>
                    <label className="block text-[11px] font-medium text-[#9BA6B8] mb-1">
                      Повторите пароль
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={confirmPasswordInput}
                        onChange={(e) => setConfirmPasswordInput(e.target.value)}
                        disabled={cloud.authBusy || !isOnline}
                        placeholder="Ещё раз пароль"
                        autoComplete="new-password"
                        className="w-full pl-9 pr-3 py-2 text-sm bg-[#121721] border border-[#2A3649] focus:border-[#D4A14A] rounded-md text-[#F1F5F9] placeholder:text-[#526075] focus:outline-none"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <button
                  type="submit"
                  disabled={cloud.authBusy || !isOnline}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
                >
                  {cloud.authBusy ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{authTab === 'register' ? 'Создание аккаунта…' : 'Выполняется вход…'}</span>
                    </>
                  ) : authTab === 'register' ? (
                    <>
                      <UserPlus className="w-4 h-4" />
                      <span>Создать аккаунт</span>
                    </>
                  ) : (
                    <>
                      <LogIn className="w-4 h-4" />
                      <span>Войти</span>
                    </>
                  )}
                </button>

                {authTab === 'login' && (
                  <button
                    type="button"
                    disabled={cloud.authBusy || !isOnline}
                    onClick={() => void handleResetPassword()}
                    className="text-xs text-[#9BA6B8] hover:text-[#E6B862] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    Забыли пароль?
                  </button>
                )}
              </div>
            </form>
          </div>

          <div className="flex items-center gap-3 text-[11px] text-[#64748B]">
            <div className="h-px flex-1 bg-[#1E2634]" />
            <span>или через Google</span>
            <div className="h-px flex-1 bg-[#1E2634]" />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={cloud.authBusy || !isOnline}
              onClick={() => void handleSignIn()}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-[#E6E9EF] bg-[#161C26] hover:bg-[#1F2735] border border-[#2C384C] disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
            >
              {cloud.authBusy ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Ожидание входа…</span>
                </>
              ) : (
                <>
                  <LogIn className="w-4 h-4 text-[#E6B862]" />
                  <span>Войти через Google</span>
                </>
              )}
            </button>

            {!isOnline && (
              <span className="inline-flex items-center gap-1.5 text-xs text-[#FCA5A5]">
                <CloudOff className="w-3.5 h-3.5" />
                Нет подключения к интернету
              </span>
            )}

            <button
              type="button"
              onClick={() => setShowPairingInput((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium text-[#9BA6B8] hover:text-[#E6E9EF] bg-[#121721] hover:bg-[#19202D] border border-[#232D3E] rounded-lg transition-colors cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5 text-[#E6B862]" />
              <span>{showPairingInput ? 'Скрыть вход по коду' : 'Войти по коду из веб-версии'}</span>
            </button>
          </div>

          {showPairingInput && (
            <div className="bg-[#0D1118] border border-[#243044] rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#E6B862]">
                  <KeyRound className="w-4 h-4 shrink-0" />
                  <span>Быстрое подключение ПК по коду из веб-версии (Google)</span>
                </div>
              </div>
              <p className="text-xs text-[#9BA6B8] leading-relaxed">
                Если при входе через Google на ПК возникает ошибка{' '}
                <code className="px-1 py-0.5 rounded bg-[#141A24] text-[#FCA5A5]">
                  auth/unauthorized-domain
                </code>
                , откройте веб-версию «Хронометр Адена», нажмите{' '}
                <strong className="text-[#E6E9EF]">«Код входа для ПК (.exe)»</strong> во вкладке
                «Облако (ПК)» и вставьте код сюда.
              </p>
              <form
                className="flex flex-col sm:flex-row gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSignInWithCode();
                }}
              >
                <input
                  type="text"
                  value={pairingInput}
                  onChange={(e) => setPairingInput(e.target.value)}
                  disabled={cloud.authBusy || !isOnline}
                  placeholder="Вставьте код ADEN-AUTH-1...."
                  className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-[#121721] border border-[#2A3649] focus:border-[#D4A14A] rounded-md text-[#F1F5F9] placeholder:text-[#64748B] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={cloud.authBusy || !isOnline || !pairingInput.trim()}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] disabled:opacity-50 rounded-md transition-colors cursor-pointer shrink-0"
                >
                  {cloud.authBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <KeyRound className="w-3.5 h-3.5" />
                  )}
                  <span>Подключить ПК</span>
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Error Banner */}
      {cloud.error && (
        <div className="bg-[#2B171A] border border-[#5B252B] rounded-lg p-3.5 text-xs text-[#FCA5A5] flex items-start justify-between gap-3">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{cloud.error}</span>
          </div>
          <button
            type="button"
            onClick={cloud.clearError}
            className="text-[#FCA5A5]/70 hover:text-[#FCA5A5] shrink-0"
          >
            Скрыть
          </button>
        </div>
      )}

      {/* Account & Current Device Control Card */}
      <div className="bg-[#11161F] border border-[#222C3C] rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-2 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#E6B862]">
              <Cloud className="w-4 h-4" />
              {cloud.user.displayName || cloud.user.email || 'Облачный аккаунт'}
            </span>
            <span className="text-[#3A4658]">·</span>
            {editingName ? (
              <form
                className="inline-flex items-center gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSaveDeviceName();
                }}
              >
                <input
                  type="text"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  maxLength={60}
                  autoFocus
                  className="px-2 py-1 text-xs bg-[#0C0F14] border border-[#D4A14A] rounded text-[#F1F5F9] focus:outline-none w-48"
                  placeholder="Название этого ПК"
                />
                <button
                  type="submit"
                  className="p-1 text-[#4ADE80] hover:bg-[#1B222E] rounded"
                  title="Сохранить имя"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setDraftName(cloud.deviceConfig.deviceName);
                  setEditingName(true);
                }}
                className="inline-flex items-center gap-1.5 text-xs text-[#E6E9EF] hover:text-[#E6B862] transition-colors"
                title="Нажмите, чтобы переименовать это устройство (например: ПК-1, Ферма-2)"
              >
                <span className="font-medium">Это устройство: {cloud.deviceConfig.deviceName}</span>
                <Pencil className="w-3 h-3 text-[#7E8B9E]" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#8C98AB]">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none text-[#CBD5E1]">
              <input
                type="checkbox"
                checked={cloud.deviceConfig.autoPublish}
                onChange={(e) => void cloud.toggleAutoPublish(e.target.checked)}
                className="accent-[#D4A14A] rounded cursor-pointer"
              />
              <span>
                Автоотправка трекера с этого ПК ({cloud.publishedCharacterCount} из {localCharacterCount} перс.)
              </span>
            </label>
            <span className="inline-flex items-center gap-1.5 text-[#4ADE80]">
              <Users className="w-3.5 h-3.5" />
              <span>
                Список персонажей в облаке: {cloud.cloudCharacters.length} (автосинхронизация)
              </span>
            </span>
            {cloud.lastSyncAtMs && (
              <span>
                Последняя отправка: {formatRelativeRu(cloud.lastSyncAtMs, nowMs)}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!runningDesktop && (
            <button
              type="button"
              disabled={cloud.authBusy || !isOnline}
              onClick={() => void handleGeneratePairingCode()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#E6B862] bg-[#1C1810] hover:bg-[#262014] border border-[#D4A14A]/40 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
              title="Создать одноразовый код входа для подключения настольных приложений (.exe)"
            >
              {cloud.authBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <KeyRound className="w-3.5 h-3.5" />
              )}
              <span>Код входа для ПК (.exe)</span>
            </button>
          )}

          <button
            type="button"
            disabled={cloud.syncing || !isOnline}
            onClick={() => void handlePushNow()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] disabled:opacity-50 rounded-md transition-colors cursor-pointer"
          >
            {cloud.syncing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <UploadCloud className="w-3.5 h-3.5" />
            )}
            <span>Отправить сейчас</span>
          </button>

          <button
            type="button"
            disabled={cloud.authBusy}
            onClick={() => void cloud.signOut()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#CBD5E1] bg-[#161C26] hover:bg-[#1F2735] border border-[#293446] rounded-md transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Выйти</span>
          </button>
        </div>
      </div>

      {/* Generated Desktop Pairing Code Banner (Web mode) */}
      {generatedPairingCode && (
        <div className="bg-[#121A17] border border-[#245A3D] rounded-xl p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#4ADE80]">
              <KeyRound className="w-4 h-4 shrink-0" />
              <span>Код входа для настольных ПК готов (действует ~1 час)</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyPairingCode()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors cursor-pointer"
              >
                {pairingCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{pairingCopied ? 'Скопировано!' : 'Копировать код'}</span>
              </button>
              <button
                type="button"
                onClick={() => setGeneratedPairingCode('')}
                className="text-xs text-[#8C98AB] hover:text-[#E6E9EF] px-2 py-1 cursor-pointer"
              >
                Скрыть
              </button>
            </div>
          </div>
          <p className="text-xs text-[#A7F3D0]/85 leading-relaxed">
            Вставьте этот код в настольном «Хронометр Адена» во вкладке «Облако (ПК)» → «Войти по
            коду из веб-версии». Один и тот же код можно вставить сразу на все 5 компьютеров —
            после входа каждый ПК запомнит сессию навсегда.
          </p>
          <input
            type="text"
            readOnly
            value={generatedPairingCode}
            onFocus={(e) => e.currentTarget.select()}
            className="w-full px-3 py-1.5 text-[11px] font-mono bg-[#0B0F14] border border-[#1F3A2B] rounded text-[#CBD5E1] focus:outline-none"
          />
        </div>
      )}

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-[#11161F] border border-[#222C3C] rounded-lg p-3.5">
          <div className="text-[11px] text-[#7E8B9E] mb-1">Устройства онлайн</div>
          <div className="text-lg font-bold font-mono tabular-nums text-[#F1F5F9]">
            <span className="text-[#4ADE80]">{cloud.onlineDevicesCount}</span>
            <span className="text-[#64748B] text-sm"> / {cloud.devices.length}</span>
          </div>
        </div>

        <div className="bg-[#11161F] border border-[#222C3C] rounded-lg p-3.5">
          <div className="text-[11px] text-[#7E8B9E] mb-1">Персонажей в сводке</div>
          <div className="text-lg font-bold font-mono tabular-nums text-[#F1F5F9] flex items-center gap-1.5">
            <Users className="w-4 h-4 text-[#D4A14A]" />
            <span>{filteredReports.length}</span>
          </div>
        </div>

        <div className="bg-[#11161F] border border-[#222C3C] rounded-lg p-3.5">
          <div className="text-[11px] text-[#7E8B9E] mb-1">Суммарная Адена</div>
          <div
            className="text-lg font-bold font-mono tabular-nums text-[#E6B862]"
            title={formatFullNumber(totals.adena)}
          >
            {formatCompactNumber(totals.adena)}
          </div>
        </div>

        <div className="bg-[#11161F] border border-[#222C3C] rounded-lg p-3.5">
          <div className="text-[11px] text-[#7E8B9E] mb-1">Суммарные Монеты</div>
          <div
            className="text-lg font-bold font-mono tabular-nums text-[#60A5FA] flex items-center gap-1.5"
            title={formatFullNumber(totals.coins)}
          >
            <Coins className="w-4 h-4 shrink-0" />
            <span>{formatCompactNumber(totals.coins)}</span>
          </div>
        </div>

        <div className="bg-[#11161F] border border-[#222C3C] rounded-lg p-3.5 col-span-2 lg:col-span-1">
          <div className="text-[11px] text-[#7E8B9E] mb-1">Требуют внимания</div>
          <div
            className={`text-lg font-bold font-mono tabular-nums ${
              totals.alertReports > 0 ? 'text-[#FB923C]' : 'text-[#4ADE80]'
            }`}
          >
            {totals.alertReports > 0 ? `${totals.alertReports} перс.` : 'Всё в норме'}
          </div>
        </div>
      </div>

      {/* Connected Devices Strip */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#7E8B9E]">
            Подключённые устройства ({cloud.devices.length})
          </h3>
          {selectedDeviceId !== 'all' && (
            <button
              type="button"
              onClick={() => setSelectedDeviceId('all')}
              className="text-xs text-[#E6B862] hover:underline"
            >
              Показать все устройства
            </button>
          )}
        </div>

        {cloud.devices.length === 0 ? (
          <div className="bg-[#11161F] border border-[#222C3C] rounded-lg p-5 text-xs text-[#8C98AB]">
            Пока нет зарегистрированных устройств. Нажмите «Отправить сейчас», чтобы опубликовать
            текущий ПК.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-2.5">
            {cloud.devices.map((dev) => {
              const isSelf = dev.deviceId === cloud.deviceConfig.deviceId;
              const isDeviceOnline = nowMs - dev.lastSeenAtMs < 3 * 60 * 1000;
              const isSelected = selectedDeviceId === dev.deviceId;
              const devReportsCount = cloud.reports.filter(
                (r) => r.deviceId === dev.deviceId,
              ).length;

              return (
                <div
                  key={dev.id}
                  onClick={() =>
                    setSelectedDeviceId((prev) => (prev === dev.deviceId ? 'all' : dev.deviceId))
                  }
                  className={`rounded-lg border p-3 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#1A2230] border-[#D4A14A]'
                      : 'bg-[#11161F] border-[#222C3C] hover:border-[#34445B]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          isDeviceOnline ? 'bg-[#4ADE80]' : 'bg-[#64748B]'
                        }`}
                        title={isDeviceOnline ? 'В сети' : 'Давно не обновлялось'}
                      />
                      {dev.platform === 'desktop' ? (
                        <Monitor className="w-3.5 h-3.5 text-[#D4A14A] shrink-0" />
                      ) : (
                        <Globe className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
                      )}
                      <span className="text-xs font-semibold text-[#F1F5F9] truncate">
                        {dev.name}
                      </span>
                    </div>

                    {!isSelf && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (confirmDeleteDeviceId === dev.deviceId) {
                            setConfirmDeleteDeviceId(null);
                            if (selectedDeviceId === dev.deviceId) setSelectedDeviceId('all');
                            void cloud.removeDevice(dev.deviceId);
                            onNotify('Устройство удалено', dev.name, 'info');
                          } else {
                            setConfirmDeleteDeviceId(dev.deviceId);
                          }
                        }}
                        className={`p-1 rounded transition-colors shrink-0 ${
                          confirmDeleteDeviceId === dev.deviceId
                            ? 'text-[#FCA5A5] bg-[#3B191E]'
                            : 'text-[#64748B] hover:text-[#FCA5A5]'
                        }`}
                        title={
                          confirmDeleteDeviceId === dev.deviceId
                            ? 'Нажмите ещё раз для удаления устройства и его отчётов'
                            : 'Удалить устройство из облака'
                        }
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="mt-2 flex items-center justify-between text-[11px] text-[#8C98AB]">
                    <span>
                      {devReportsCount} перс.
                      {isSelf ? ' · этот ПК' : ''}
                    </span>
                    <span>{formatRelativeRu(dev.lastSeenAtMs, nowMs)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Character Groups Strip (local groups aggregated against cloud reports) */}
      {groups.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#7E8B9E]">
              <Layers className="w-3.5 h-3.5 text-[#D4A14A]" />
              <span>Группы персонажей ({groups.length})</span>
            </h3>
            {activeGroup && (
              <button
                type="button"
                onClick={() => setSelectedGroupId('all')}
                className="text-xs text-[#E6B862] hover:underline"
              >
                Показать всех персонажей
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5">
            {groupSummaries.map(({ group, count, adena, coins }) => {
              const isSelected = activeGroup?.id === group.id;
              return (
                <button
                  key={group.id}
                  type="button"
                  onClick={() =>
                    setSelectedGroupId((prev) => (prev === group.id ? 'all' : group.id))
                  }
                  className={`text-left rounded-lg border p-3 transition-colors space-y-1.5 cursor-pointer ${
                    isSelected
                      ? 'bg-[#1A2230] border-[#D4A14A]'
                      : 'bg-[#11161F] border-[#222C3C] hover:border-[#34445B]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: group.colorHex || '#D4A14A' }}
                      />
                      <span className="text-xs font-semibold text-[#F1F5F9] truncate">
                        {group.name}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-[#8C98AB] shrink-0">
                      {count} перс.
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums pt-1 border-t border-[#1D2533]">
                    <span className="text-[#E6B862]" title={formatFullNumber(adena)}>
                      {formatCompactNumber(adena)} ад.
                    </span>
                    <span className="text-[#60A5FA]" title={formatFullNumber(coins)}>
                      {formatCompactNumber(coins)} мон.
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Filters & Unified Live Table */}
      <div className="bg-[#11161F] border border-[#222C3C] rounded-xl overflow-hidden">
        <div className="p-3.5 sm:p-4 border-b border-[#202836] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск по нику, серверу или устройству…"
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-[#0C0F14] border border-[#263141] rounded-md text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#D4A14A]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2 px-2.5 py-1.5 text-xs text-[#CBD5E1] bg-[#0C0F14] border border-[#263141] rounded-md cursor-pointer select-none">
              <input
                type="checkbox"
                checked={onlyAlerts}
                onChange={(e) => setOnlyAlerts(e.target.checked)}
                className="accent-[#FB923C]"
              />
              <span>Только нехватка зарядов / расходников</span>
            </label>
          </div>
        </div>

        {filteredReports.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <RefreshCw className="w-6 h-6 text-[#475569] mx-auto" />
            <p className="text-sm text-[#9BA6B8]">
              {cloud.reports.length === 0
                ? 'В облаке пока нет отчётов трекера. Включите автоотправку или нажмите «Отправить сейчас».'
                : 'Нет персонажей, подходящих под выбранные фильтры.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#1D2533]">
            {filteredReports.map((rep) => {
              const needsSoul =
                rep.combatType === 'physical' || rep.combatType === 'hybrid';
              const needsSpirit =
                rep.combatType === 'magic' || rep.combatType === 'hybrid';
              const hasAlert = reportHasAlert(rep);
              const isSelfDevice = rep.deviceId === cloud.deviceConfig.deviceId;
              const coinLabel = rep.chronicle === 'essence' ? 'L-монеты' : 'Монеты';

              return (
                <div
                  key={rep.id}
                  className={`p-4 flex flex-col gap-3 transition-colors ${
                    hasAlert ? 'bg-[#1D1615]/60 hover:bg-[#231A18]/70' : 'hover:bg-[#151C27]'
                  }`}
                >
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    {/* Left: Character + Device */}
                    <div className="flex items-start gap-3 min-w-0">
                      <span
                        className="w-2.5 h-10 rounded-full shrink-0 mt-0.5"
                        style={{ backgroundColor: rep.colorHex || '#D4A14A' }}
                      />
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-[#F1F5F9]">
                            {rep.characterName}
                          </span>
                          <span className="text-xs font-mono font-semibold text-[#E6B862]">
                            Ур. {rep.level}
                          </span>
                          <span className="text-xs text-[#8C98AB]">· {rep.serverName}</span>
                          {rep.charClass && (
                            <span className="text-xs text-[#64748B]">({rep.charClass})</span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#8C98AB]">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0C0F14] border border-[#263141] text-[#CBD5E1]">
                            <Monitor className="w-3 h-3 text-[#D4A14A]" />
                            {rep.deviceName}
                            {isSelfDevice ? ' (этот ПК)' : ''}
                          </span>
                          {rep.pollingActive && (
                            <span className="inline-flex items-center gap-1 text-[#4ADE80]">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#4ADE80] animate-pulse" />
                              Автоопрос
                            </span>
                          )}
                          <span>
                            Обновлено: {formatRelativeRu(rep.sourceUpdatedAtMs || rep.updatedAtMs, nowMs)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Right: Metrics & Actions */}
                    <div className="flex flex-wrap items-center gap-3 sm:gap-5">
                      {/* EXP */}
                      <div className="min-w-[84px]">
                        <div className="text-[10px] uppercase tracking-wider text-[#64748B]">
                          Опыт
                        </div>
                        <div className="text-xs font-mono tabular-nums font-semibold text-[#F1F5F9]">
                          {rep.expPercent.toFixed(2)}%
                        </div>
                        <div className="w-20 h-1 bg-[#1E2634] rounded-full overflow-hidden mt-1">
                          <div
                            className="h-full bg-[#D4A14A]"
                            style={{ width: `${Math.min(100, Math.max(0, rep.expPercent))}%` }}
                          />
                        </div>
                      </div>

                      {/* Adena */}
                      <div className="min-w-[82px]">
                        <div className="text-[10px] uppercase tracking-wider text-[#64748B]">
                          Адена
                        </div>
                        <div
                          className="text-xs font-mono tabular-nums font-semibold text-[#E6B862]"
                          title={formatFullNumber(rep.adena)}
                        >
                          {formatCompactNumber(rep.adena)}
                        </div>
                      </div>

                      {/* Coins */}
                      <div className="min-w-[76px]">
                        <div className="text-[10px] uppercase tracking-wider text-[#64748B]">
                          {coinLabel}
                        </div>
                        <div
                          className="text-xs font-mono tabular-nums font-semibold text-[#60A5FA]"
                          title={formatFullNumber(rep.coins)}
                        >
                          {formatCompactNumber(rep.coins)}
                        </div>
                      </div>

                      {/* Shots */}
                      <div className="flex items-center gap-2">
                        {needsSoul && (
                          <div className="px-2 py-1 rounded bg-[#0C0F14] border border-[#263141] text-[11px]">
                            <span className="text-[#8C98AB]">Души: </span>
                            <span
                              className={
                                rep.soulshotsPresent
                                  ? 'text-[#4ADE80] font-semibold'
                                  : 'text-[#F87171] font-semibold'
                              }
                            >
                              {rep.soulshotsPresent ? 'Есть' : 'Нет'}
                            </span>
                          </div>
                        )}
                        {needsSpirit && (
                          <div className="px-2 py-1 rounded bg-[#0C0F14] border border-[#263141] text-[11px]">
                            <span className="text-[#8C98AB]">Духи: </span>
                            <span
                              className={
                                rep.spiritshotsPresent
                                  ? 'text-[#4ADE80] font-semibold'
                                  : 'text-[#F87171] font-semibold'
                              }
                            >
                              {rep.spiritshotsPresent ? 'Есть' : 'Нет'}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Row Actions */}
                      <div className="flex items-center gap-1.5">
                        {!isSelfDevice && (
                          <button
                            type="button"
                            onClick={() => onImportReportToLocal(rep)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-[#E6B862] bg-[#1D1A14] hover:bg-[#2A2419] border border-[#D4A14A]/40 rounded-md transition-colors cursor-pointer"
                            title="Импортировать или обновить этого персонажа в локальном трекере этого ПК"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Забрать</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            void cloud.removeReport(rep.id);
                            onNotify('Отчёт удалён из облака', rep.characterName, 'info');
                          }}
                          className="p-1.5 text-[#64748B] hover:text-[#FCA5A5] hover:bg-[#2B171A] rounded-md transition-colors cursor-pointer"
                          title="Удалить эту запись из облака"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Consumables Row (if any) */}
                  {rep.consumables.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pl-5">
                      <Sparkles className="w-3 h-3 text-[#64748B] shrink-0 mr-0.5" />
                      {rep.consumables.map((item, idx) => (
                        <span
                          key={`${rep.id}-c-${idx}`}
                          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-mono tabular-nums border ${
                            item.isLow
                              ? 'bg-[#2B171A] border-[#7F2D36] text-[#FCA5A5]'
                              : 'bg-[#0C0F14] border-[#222C3C] text-[#CBD5E1]'
                          }`}
                        >
                          <span className="font-sans">{item.name}:</span>
                          <span className="font-semibold">{formatFullNumber(item.count)}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
