import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  HardDrive,
  MonitorDown,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import { PWAInstallButton } from '../components/PWAInstallButton';
import type { DesktopInfo, DesktopUpdateChannel, DesktopUpdateState } from '../desktop';
import {
  exportAllCustomSounds,
  type ExportedCustomAudio,
} from '../lib/customAudioDb';
import {
  exportFullBackupJson,
  type ParsedBackupBundle,
  parseFullBackupJson,
} from '../lib/storage';
import type { AppDataState, CustomAudioMeta } from '../types';

interface DataBackupViewProps {
  data: AppDataState;
  customSounds: CustomAudioMeta[];
  onImportReplace: (
    incoming: AppDataState,
    customAudioFiles: ExportedCustomAudio[],
  ) => Promise<void>;
  onImportMerge: (
    incoming: AppDataState,
    customAudioFiles: ExportedCustomAudio[],
  ) => Promise<void>;
  onImportCharacters: (
    incoming: AppDataState,
    customAudioFiles: ExportedCustomAudio[],
    options: { targetServerId: string; sourceServerId: string },
  ) => Promise<{ importedCount: number; updatedCount: number }>;
  onLoadStarter: () => void;
  onClearAll: () => void;
}

const WIN_BUILD_CMD = 'npm install && npm --prefix desktop install && npm --prefix desktop run dist:win';

export function DataBackupView({
  data,
  customSounds,
  onImportReplace,
  onImportMerge,
  onImportCharacters,
  onLoadStarter,
  onClearAll,
}: DataBackupViewProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [pendingBackup, setPendingBackup] = useState<ParsedBackupBundle | null>(null);
  const [importSourceServerId, setImportSourceServerId] = useState<string>('all');
  const [importTargetServerId, setImportTargetServerId] = useState<string>(data.activeServerId);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [desktopInfo, setDesktopInfo] = useState<DesktopInfo | null>(null);
  const [updateState, setUpdateState] = useState<DesktopUpdateState | null>(null);

  useEffect(() => {
    const bridge = typeof window !== 'undefined' ? window.adenDesktop : undefined;
    if (!bridge?.isDesktop) return;
    void bridge.getInfo().then(setDesktopInfo);
    if (bridge.getUpdateState) {
      void bridge.getUpdateState().then(setUpdateState);
    }
    const unsubscribe = bridge.onUpdateStatus?.((nextState) => {
      setUpdateState(nextState);
    });
    return () => {
      unsubscribe?.();
    };
  }, []);

  const approxStateBytes = new Blob([JSON.stringify(data)]).size;
  const approxAudioBytes = customSounds.reduce((sum, s) => sum + s.sizeBytes, 0);
  const totalBytes = approxStateBytes + approxAudioBytes;
  const totalSizeLabel =
    totalBytes >= 1024 * 1024
      ? `${(totalBytes / (1024 * 1024)).toFixed(2)} МБ`
      : `${(totalBytes / 1024).toFixed(1)} КБ`;

  const hiddenTemplatesCount = data.templates.filter((t) => t.hidden).length;

  const handleCopyBuildCmd = async () => {
    try {
      await navigator.clipboard.writeText(WIN_BUILD_CMD);
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleToggleDesktopPref = async (
    key: 'alwaysOnTop' | 'minimizeToTray' | 'autoLaunch',
    nextVal: boolean,
  ) => {
    const bridge = window.adenDesktop;
    if (!bridge || !desktopInfo) return;
    let applied = nextVal;
    if (key === 'alwaysOnTop') applied = await bridge.setAlwaysOnTop(nextVal);
    if (key === 'minimizeToTray') applied = await bridge.setMinimizeToTray(nextVal);
    if (key === 'autoLaunch') applied = await bridge.setAutoLaunch(nextVal);
    setDesktopInfo({ ...desktopInfo, [key]: applied });
  };

  const handleCheckUpdates = async () => {
    const bridge = window.adenDesktop;
    if (!bridge?.checkForUpdates) return;
    const next = await bridge.checkForUpdates();
    setUpdateState(next);
  };

  const handleChangeUpdateChannel = async (channel: DesktopUpdateChannel) => {
    const bridge = window.adenDesktop;
    if (!bridge?.setUpdateChannel) return;
    const next = await bridge.setUpdateChannel(channel);
    setUpdateState(next);
    if (bridge.checkForUpdates && next.status !== 'downloading') {
      const checked = await bridge.checkForUpdates();
      setUpdateState(checked);
    }
  };

  const handleDownloadUpdate = async () => {
    const bridge = window.adenDesktop;
    if (!bridge?.downloadUpdate) return;
    await bridge.downloadUpdate();
  };

  const handleInstallUpdate = () => {
    void window.adenDesktop?.installUpdate?.();
  };

  const handleOpenReleasePage = () => {
    void window.adenDesktop?.openReleasePage?.(updateState?.releaseUrl);
  };

  const handleExportFull = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const audioFiles = await exportAllCustomSounds();
      const { bytes, audioCount } = exportFullBackupJson(data, audioFiles);
      const sizeStr =
        bytes >= 1024 * 1024
          ? `${(bytes / (1024 * 1024)).toFixed(2)} МБ`
          : `${(bytes / 1024).toFixed(1)} КБ`;
      setStatusMsg({
        kind: 'ok',
        text:
          audioCount > 0
            ? `Полная копия сохранена (${sizeStr}): персонажи, таймеры, шаблоны и ${audioCount} аудиофайл(ов).`
            : `Полная копия сохранена (${sizeStr}): персонажи, таймеры, шаблоны и настройки.`,
      });
    } catch (err) {
      setStatusMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Не удалось сформировать резервную копию.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setStatusMsg(null);
    try {
      const text = await file.text();
      const parsed = parseFullBackupJson(text);
      setPendingBackup(parsed);
      const preferredSource = parsed.state.servers.find((s) =>
        /arcana|arcaneworld/i.test(s.name),
      );
      setImportSourceServerId(
        parsed.state.servers.length === 1
          ? parsed.state.servers[0].id
          : (preferredSource?.id ?? 'all'),
      );
      setImportTargetServerId(data.activeServerId);
    } catch (err) {
      setPendingBackup(null);
      setStatusMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Не удалось прочитать файл.',
      });
    }
  };

  const handleApplyImport = async (mode: 'merge' | 'replace') => {
    if (!pendingBackup) return;
    setBusy(true);
    try {
      if (mode === 'merge') {
        await onImportMerge(pendingBackup.state, pendingBackup.customAudioFiles);
        setStatusMsg({
          kind: 'ok',
          text:
            pendingBackup.customAudioFiles.length > 0
              ? `Данные и ${pendingBackup.customAudioFiles.length} аудиофайл(ов) объединены с текущими.`
              : 'Данные из файла объединены с текущими.',
        });
      } else {
        await onImportReplace(pendingBackup.state, pendingBackup.customAudioFiles);
        setStatusMsg({
          kind: 'ok',
          text:
            pendingBackup.customAudioFiles.length > 0
              ? `Все данные и ${pendingBackup.customAudioFiles.length} аудиофайл(ов) полностью заменены копией из файла.`
              : 'Текущие данные полностью заменены копией из файла.',
        });
      }
      setPendingBackup(null);
    } catch (err) {
      setStatusMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Ошибка при восстановлении данных.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleApplyCharactersImport = async () => {
    if (!pendingBackup) return;
    setBusy(true);
    try {
      const targetSrv =
        data.servers.find((s) => s.id === importTargetServerId) ?? data.servers[0];
      const { importedCount, updatedCount } = await onImportCharacters(
        pendingBackup.state,
        pendingBackup.customAudioFiles,
        {
          targetServerId: targetSrv.id,
          sourceServerId: importSourceServerId,
        },
      );
      const total = importedCount + updatedCount;
      setStatusMsg({
        kind: total > 0 ? 'ok' : 'err',
        text:
          total > 0
            ? `Перенесено персонажей на «${targetSrv.name}»: новых ${importedCount}, обновлённых ${updatedCount}. Таймеры и шаблоны не затронуты.`
            : 'Для выбранного сервера в файле не найдено персонажей.',
      });
      setPendingBackup(null);
    } catch (err) {
      setStatusMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Ошибка при переносе персонажей.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Native Desktop Controls (when running inside Electron) OR Build Instructions */}
      {desktopInfo ? (
        <section className="bg-[#161B24] border border-[#D4A14A]/40 rounded-lg p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="space-y-1">
              <h3 className="text-base font-display font-semibold text-[#F1F5F9]">
                Десктоп-приложение {desktopInfo.isPortable ? '(Portable)' : ''}
              </h3>
              <p className="text-xs text-[#9BA6B8] leading-relaxed">
                Все данные и аудиофайлы хранятся напрямую в папке на диске:{' '}
                <span className="font-mono text-[#E6E9EF] break-all">
                  {desktopInfo.dataDir}
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => void window.adenDesktop?.openDataFolder()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <FolderOpen className="w-4 h-4" />
              <span>Открыть папку</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-[#232C3A]">
            <label className="flex items-center justify-between gap-3 px-3 py-2.5 bg-[#0C0F14] border border-[#232C3A] rounded-md cursor-pointer text-xs text-[#E6E9EF]">
              <span>Поверх всех окон</span>
              <input
                type="checkbox"
                checked={desktopInfo.alwaysOnTop}
                onChange={(e) =>
                  void handleToggleDesktopPref('alwaysOnTop', e.target.checked)
                }
                className="accent-[#D4A14A] w-4 h-4"
              />
            </label>
            <label className="flex items-center justify-between gap-3 px-3 py-2.5 bg-[#0C0F14] border border-[#232C3A] rounded-md cursor-pointer text-xs text-[#E6E9EF]">
              <span>Сворачивать в трей</span>
              <input
                type="checkbox"
                checked={desktopInfo.minimizeToTray}
                onChange={(e) =>
                  void handleToggleDesktopPref('minimizeToTray', e.target.checked)
                }
                className="accent-[#D4A14A] w-4 h-4"
              />
            </label>
            <label className="flex items-center justify-between gap-3 px-3 py-2.5 bg-[#0C0F14] border border-[#232C3A] rounded-md cursor-pointer text-xs text-[#E6E9EF]">
              <span>Автозапуск с ОС</span>
              <input
                type="checkbox"
                checked={desktopInfo.autoLaunch}
                onChange={(e) =>
                  void handleToggleDesktopPref('autoLaunch', e.target.checked)
                }
                className="accent-[#D4A14A] w-4 h-4"
              />
            </label>
          </div>

          {/* App Updates Section */}
          <div className="pt-4 border-t border-[#232C3A] space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h4 className="text-sm font-medium text-[#F1F5F9]">
                    Обновления приложения
                  </h4>
                  <span className="text-xs font-mono tabular-nums text-[#9BA6B8]">
                    v{updateState?.currentVersion || desktopInfo.version}
                  </span>
                  <div
                    role="group"
                    aria-label="Канал обновлений"
                    className="inline-flex items-center bg-[#0C0F14] border border-[#232C3A] rounded-md p-0.5 ml-1"
                  >
                    <button
                      type="button"
                      disabled={
                        updateState?.status === 'downloading' ||
                        updateState?.status === 'checking'
                      }
                      onClick={() => void handleChangeUpdateChannel('stable')}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors ${
                        (updateState?.channel || 'stable') === 'stable'
                          ? 'bg-[#1F2735] text-[#F1F5F9]'
                          : 'text-[#8B97A8] hover:text-[#CBD5E1]'
                      }`}
                    >
                      Стабильная
                    </button>
                    <button
                      type="button"
                      disabled={
                        updateState?.status === 'downloading' ||
                        updateState?.status === 'checking'
                      }
                      onClick={() => void handleChangeUpdateChannel('beta')}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors ${
                        updateState?.channel === 'beta'
                          ? 'bg-[#D4A14A]/20 text-[#E6B862]'
                          : 'text-[#8B97A8] hover:text-[#CBD5E1]'
                      }`}
                    >
                      Бета
                    </button>
                  </div>
                </div>
                <p className="text-xs text-[#9BA6B8]">
                  Источник:{' '}
                  <span className="font-mono text-[#CBD5E1]">
                    {updateState?.repoSlug || 'Echo1107-arch/chrono-aden'}
                  </span>
                  {updateState?.channel === 'beta'
                    ? ' · Включён бета-канал: приходят тестовые версии до основного релиза'
                    : desktopInfo.isPortable
                      ? ' · Portable-версия обновляется вручную со страницы релиза'
                      : ' · Ваши данные и настройки при обновлении сохраняются'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {updateState?.status === 'downloaded' ? (
                  <button
                    type="button"
                    onClick={handleInstallUpdate}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Перезапустить и установить</span>
                  </button>
                ) : updateState?.status === 'available' ? (
                  updateState.canAutoUpdate ? (
                    <button
                      type="button"
                      onClick={() => void handleDownloadUpdate()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>
                        {updateState.isDowngrade
                          ? 'Перейти на стабильную'
                          : 'Скачать обновление'}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleOpenReleasePage}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>
                        {updateState.isDowngrade
                          ? 'Скачать стабильную'
                          : 'Открыть загрузку'}
                      </span>
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    disabled={
                      updateState?.status === 'checking' ||
                      updateState?.status === 'downloading'
                    }
                    onClick={() => void handleCheckUpdates()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] disabled:opacity-60 text-[#E6E9EF] rounded-md transition-colors whitespace-nowrap"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${
                        updateState?.status === 'checking' ? 'animate-spin' : ''
                      }`}
                    />
                    <span>
                      {updateState?.status === 'checking'
                        ? 'Проверка...'
                        : 'Проверить обновления'}
                    </span>
                  </button>
                )}

                {updateState?.status !== 'available' &&
                  updateState?.status !== 'downloading' && (
                    <button
                      type="button"
                      onClick={handleOpenReleasePage}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#0C0F14] hover:bg-[#1A212C] border border-[#232C3A] text-[#CBD5E1] rounded-md transition-colors whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Страница релиза</span>
                    </button>
                  )}
              </div>
            </div>

            {updateState && updateState.status !== 'idle' && (
              <div className="bg-[#0C0F14] border border-[#232C3A] rounded-md px-3.5 py-3 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  {updateState.status === 'checking' && (
                    <span className="text-[#CBD5E1]">
                      Проверяем наличие новой версии на GitHub...
                    </span>
                  )}
                  {updateState.status === 'up-to-date' && (
                    <span className="text-[#6EE7B7]">
                      У вас установлена актуальная версия (v{updateState.currentVersion}).
                    </span>
                  )}
                  {updateState.status === 'available' && (
                    <span className="text-[#E6B862] font-medium">
                      {updateState.isDowngrade
                        ? `Доступна стабильная версия v${updateState.latestVersion || '—'} (переход с бета-версии)`
                        : updateState.isPrerelease
                          ? `Доступна бета-версия v${updateState.latestVersion || '—'}`
                          : `Доступна новая версия v${updateState.latestVersion || '—'}`}
                      {!updateState.canAutoUpdate && ' (ручное скачивание)'}.
                    </span>
                  )}
                  {updateState.status === 'downloading' && (
                    <span className="text-[#E6B862] tabular-nums">
                      {updateState.isDowngrade
                        ? `Загрузка стабильной версии v${updateState.latestVersion || ''}... `
                        : `Загрузка обновления v${updateState.latestVersion || ''}... `}
                      {updateState.downloadPercent}%
                    </span>
                  )}
                  {updateState.status === 'downloaded' && (
                    <span className="text-[#6EE7B7] font-medium">
                      {updateState.isDowngrade
                        ? `Стабильная версия v${updateState.latestVersion || ''} загружена и готова к установке.`
                        : updateState.isPrerelease
                          ? `Бета-версия v${updateState.latestVersion || ''} загружена и готова к установке.`
                          : `Обновление v${updateState.latestVersion || ''} загружено и готово к установке.`}
                    </span>
                  )}
                  {updateState.status === 'error' && (
                    <span className="text-[#F87171]">
                      {updateState.error || 'Не удалось проверить обновления.'}
                    </span>
                  )}

                  {updateState.checkedAtMs && updateState.status !== 'checking' && (
                    <span className="text-[11px] font-mono tabular-nums text-[#7F8B9E] shrink-0">
                      {new Date(updateState.checkedAtMs).toLocaleTimeString('ru-RU', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  )}
                </div>

                {updateState.status === 'downloading' && (
                  <div className="w-full h-1.5 bg-[#1A212C] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#D4A14A] transition-all duration-150"
                      style={{ width: `${Math.max(2, updateState.downloadPercent)}%` }}
                    />
                  </div>
                )}

                {updateState.releaseNotes &&
                  (updateState.status === 'available' ||
                    updateState.status === 'downloaded') && (
                    <p className="text-xs text-[#9BA6B8] whitespace-pre-line leading-relaxed pt-1 border-t border-[#1D2532]">
                      {updateState.releaseNotes}
                    </p>
                  )}
              </div>
            )}
          </div>
        </section>
      ) : (
        <section className="bg-[#161B24] border border-[#D4A14A]/40 rounded-lg p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <MonitorDown className="w-5 h-5 text-[#D4A14A] mt-0.5 shrink-0" />
              <div className="space-y-1">
                <h3 className="text-base font-display font-semibold text-[#F1F5F9]">
                  Десктоп-версия (Windows .exe, macOS, Linux)
                </h3>
                <p className="text-xs text-[#9BA6B8] leading-relaxed">
                  В проект уже добавлена полноценная оболочка <span className="font-mono text-[#E6E9EF]">desktop/</span> (Electron) с треем, работой в фоне во время игры, режимом «Поверх всех окон», автозапуском и Portable-режимом (хранит <span className="font-mono text-[#E6E9EF]">data/aden-data.json</span> и <span className="font-mono text-[#E6E9EF]">data/audio/</span> рядом с <span className="font-mono text-[#E6E9EF]">.exe</span>).
                </p>
              </div>
            </div>
            <div className="shrink-0">
              <PWAInstallButton variant="card" />
            </div>
          </div>

          <div className="pt-3 border-t border-[#232C3A] space-y-2.5">
            <p className="text-xs text-[#CBD5E1]">
              Быстрая сборка установщика и Portable <span className="font-mono">.exe</span> локально (нужен Node.js 20+):
            </p>
            <div className="flex items-center gap-2 bg-[#0C0F14] border border-[#232C3A] rounded-md px-3 py-2">
              <code className="text-xs font-mono text-[#E6B862] truncate flex-1">
                {WIN_BUILD_CMD}
              </code>
              <button
                type="button"
                onClick={() => void handleCopyBuildCmd()}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#E6E9EF] rounded transition-colors shrink-0"
              >
                {copiedCmd ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#6EE7B7]" />
                    <span>Скопировано</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Копировать</span>
                  </>
                )}
              </button>
            </div>
            <p className="text-[11px] text-[#8C98AB]">
              Без установки программ на ПК: отправьте проект в GitHub и запустите workflow <span className="font-mono text-[#CBD5E1]">Actions → Build Desktop App</span> — готовый <span className="font-mono text-[#CBD5E1]">.exe</span> появится в Artifacts. Подробная инструкция в <span className="font-mono text-[#CBD5E1]">desktop/README.md</span>.
            </p>
          </div>
        </section>
      )}

      {/* Local Storage Summary */}
      <section className="bg-[#131820] border border-[#232C3A] rounded-lg p-6 space-y-4">
        <div className="flex items-start gap-3">
          <HardDrive className="w-5 h-5 text-[#D4A14A] mt-0.5 shrink-0" />
          <div>
            <h3 className="text-base font-display font-semibold text-[#F1F5F9]">
              Полностью автономное локальное хранение
            </h3>
            <p className="text-xs text-[#9BA6B8] mt-1 leading-relaxed">
              {desktopInfo ? (
                <>
                  В десктоп-версии все данные пишутся в файл <span className="font-mono text-[#E6E9EF]">aden-data.json</span> и папку <span className="font-mono text-[#E6E9EF]">audio/</span> на вашем диске. Скопируйте их целиком или используйте резервную копию JSON ниже.
                </>
              ) : (
                <>
                  Программа не использует облачные базы, аккаунты или сторонние серверы. Персонажи, таймеры, шаблоны и настройки записываются в{' '}
                  <span className="font-mono text-[#E6E9EF]">localStorage</span>, а загруженные вами аудиофайлы — в{' '}
                  <span className="font-mono text-[#E6E9EF]">IndexedDB</span> на этом устройстве.
                </>
              )}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 pt-3 border-t border-[#1E2633]">
          <div>
            <p className="text-xs text-[#8C98AB]">Серверов</p>
            <p className="text-xl font-mono font-semibold tabular-nums text-[#E6B862] mt-0.5">
              {data.servers.length}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#8C98AB]">Персонажей</p>
            <p className="text-xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-0.5">
              {data.characters.length}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#8C98AB]">Таймеров</p>
            <p className="text-xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-0.5">
              {data.timers.length}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#8C98AB]">Шаблонов</p>
            <p className="text-xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-0.5">
              {data.templates.length}
            </p>
            {hiddenTemplatesCount > 0 && (
              <p className="text-[11px] text-[#7E8B9E]">
                скрыто: {hiddenTemplatesCount}
              </p>
            )}
          </div>
          <div>
            <p className="text-xs text-[#8C98AB]">Своих звуков</p>
            <p className="text-xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-0.5">
              {customSounds.length}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#8C98AB]">Объём данных</p>
            <p className="text-xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-0.5">
              {totalSizeLabel}
            </p>
          </div>
        </div>
      </section>

      {statusMsg && (
        <div
          className={`px-4 py-3 text-sm rounded-md border ${
            statusMsg.kind === 'ok'
              ? 'bg-[#13221C] border-[#25453A] text-[#6EE7B7]'
              : 'bg-[#2B171A] border-[#5B252B] text-[#FCA5A5]'
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      {/* Full Portable Export / Import JSON */}
      <section className="bg-[#131820] border border-[#232C3A] rounded-lg p-6 space-y-5">
        <div>
          <h3 className="text-base font-display font-semibold text-[#F1F5F9]">
            Полный перенос данных (JSON)
          </h3>
          <p className="text-xs text-[#8C98AB] mt-0.5 leading-relaxed">
            В один файл сохраняется всё: персонажи, таймеры, шаблоны (включая скрытые), журнал, настройки и ваши загруженные аудиофайлы. Подходит для переноса между браузером, PWA и десктоп-версией `.exe`.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleExportFull()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            <span>{busy ? 'Подготовка...' : 'Скачать полную копию (.json)'}</span>
          </button>

          <input
            ref={inputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleFileSelected}
            className="hidden"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] disabled:opacity-60 border border-[#2C3748] text-[#E6E9EF] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-4 h-4" />
            <span>Загрузить копию (.json)</span>
          </button>
        </div>

        {pendingBackup && (
          <div className="p-4 bg-[#18202B] border border-[#344257] rounded-md space-y-4">
            <p className="text-sm text-[#F1F5F9]">
              Найден файл:{' '}
              <strong className="font-mono tabular-nums">
                {pendingBackup.state.characters.length}
              </strong>{' '}
              перс.,{' '}
              <strong className="font-mono tabular-nums">
                {pendingBackup.state.timers.length}
              </strong>{' '}
              тайм.,{' '}
              <strong className="font-mono tabular-nums">
                {pendingBackup.state.templates.length}
              </strong>{' '}
              шабл.,{' '}
              <strong className="font-mono tabular-nums">
                {pendingBackup.customAudioFiles.length}
              </strong>{' '}
              аудио.
            </p>

            {pendingBackup.state.characters.length > 0 && (
              <div className="p-3 bg-[#10151D] border border-[#2A3546] rounded-md space-y-2.5">
                <p className="text-xs font-medium text-[#E6B862]">
                  Перенести только персонажей (без старых таймеров и шаблонов)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#8C98AB]">Откуда (сервер в файле)</span>
                    <select
                      value={importSourceServerId}
                      onChange={(e) => setImportSourceServerId(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-[#0C0F14] border border-[#2C3748] text-[#E6E9EF] rounded"
                    >
                      <option value="all">
                        Все серверы ({pendingBackup.state.characters.length} перс.)
                      </option>
                      {pendingBackup.state.servers.map((srv) => {
                        const cnt = pendingBackup.state.characters.filter(
                          (c) => c.serverId === srv.id,
                        ).length;
                        return (
                          <option key={srv.id} value={srv.id}>
                            {srv.name} ({cnt} перс.)
                          </option>
                        );
                      })}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#8C98AB]">Куда (ваш сервер)</span>
                    <select
                      value={importTargetServerId}
                      onChange={(e) => setImportTargetServerId(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-[#0C0F14] border border-[#2C3748] text-[#E6E9EF] rounded"
                    >
                      {data.servers.map((srv) => (
                        <option key={srv.id} value={srv.id}>
                          {srv.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleApplyCharactersImport()}
                  className="px-3.5 py-1.5 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] disabled:opacity-60 rounded transition-colors"
                >
                  Перенести персонажей
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleApplyImport('merge')}
                className="px-3.5 py-1.5 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] disabled:opacity-60 border border-[#2C3748] text-[#E6E9EF] rounded transition-colors"
              >
                Объединить всё
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleApplyImport('replace')}
                className="px-3.5 py-1.5 text-xs font-medium bg-[#131820] hover:bg-[#232C3A] disabled:opacity-60 border border-[#2F3B4D] text-[#E6E9EF] rounded transition-colors"
              >
                Заменить полностью
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setPendingBackup(null)}
                className="px-3 py-1.5 text-xs text-[#8C98AB] hover:text-[#F1F5F9]"
              >
                Отмена
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Reset / Clear Controls */}
      <section className="bg-[#131820] border border-[#232C3A] rounded-lg p-6 space-y-4">
        <h3 className="text-base font-display font-semibold text-[#F1F5F9]">
          Управление состоянием
        </h3>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => {
              onLoadStarter();
              setConfirmClear(false);
              setStatusMsg({
                kind: 'ok',
                text: 'Загружен демонстрационный набор персонажей и таймеров.',
              });
            }}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#E6E9EF] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Восстановить пример</span>
          </button>

          {!confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#2B171A] hover:bg-[#3A1E24] border border-[#5B252B] text-[#FCA5A5] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-4 h-4" />
              <span>Очистить все данные</span>
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-xs text-[#FCA5A5]">Точно удалить всё?</span>
              <button
                type="button"
                onClick={() => {
                  onClearAll();
                  setConfirmClear(false);
                  setStatusMsg({
                    kind: 'ok',
                    text: 'Все локальные данные и аудиофайлы удалены.',
                  });
                }}
                className="px-3 py-1.5 text-xs font-semibold bg-[#DC2626] hover:bg-[#EF4444] text-white rounded transition-colors"
              >
                Да, удалить
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="px-3 py-1.5 text-xs text-[#9BA6B8] hover:text-[#F1F5F9]"
              >
                Отмена
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
