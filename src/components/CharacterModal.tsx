import { useEffect, useRef, useState } from 'react';
import { Crown, Eye, EyeOff, Gem, KeyRound, Volume2, X } from 'lucide-react';
import {
  BUILT_IN_SOUNDS,
  CHARACTER_COLORS,
  CHRONICLE_SHORT_LABELS,
  CREST_OPTIONS,
  getClassesForChronicle,
} from '../constants';
import { createId, formatDateTimeLocal, getCharacterBoost } from '../lib/format';
import { formatDateTimeInTz } from '../lib/schedule';
import { playSound } from '../lib/soundEngine';
import { isDesktopApp } from '../lib/storage';
import type {
  Character,
  CharacterBoostStatus,
  CharacterCombatType,
  CharacterGroup,
  CharacterSoundSetting,
  CrestKey,
  CustomAudioMeta,
  ServerProfile,
} from '../types';
import { CharacterEmblem } from './CharacterEmblem';

interface CharacterModalProps {
  open: boolean;
  editingCharacter: Character | null;
  servers: ServerProfile[];
  activeServer: ServerProfile;
  groups?: CharacterGroup[];
  customSounds: CustomAudioMeta[];
  displayTimezone?: string;
  onClose: () => void;
  onSave: (character: Character, selectedGroupIds?: string[]) => void;
  onCredentialsChanged?: () => void;
}

function msToDurationParts(ms: number): { days: number; hours: number; minutes: number } {
  const totalMin = Math.max(0, Math.round(ms / 60000));
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const minutes = totalMin % 60;
  return { days, hours, minutes };
}

export function CharacterModal({
  open,
  editingCharacter,
  servers,
  activeServer,
  groups = [],
  customSounds,
  displayTimezone = 'local',
  onClose,
  onSave,
  onCredentialsChanged,
}: CharacterModalProps) {
  const desktopAvailable = isDesktopApp();
  const [name, setName] = useState('');
  const [serverId, setServerId] = useState(activeServer.id);
  const [charClass, setCharClass] = useState('Рыцарь Феникса');
  const [level, setLevel] = useState(85);
  const [combatType, setCombatType] = useState<'auto' | CharacterCombatType>('auto');
  const [colorHex, setColorHex] = useState(CHARACTER_COLORS[0]);
  const [crest, setCrest] = useState<CrestKey>('warrior');
  const [soundPreset, setSoundPreset] = useState<CharacterSoundSetting>('horn');
  const [volume, setVolume] = useState(80);
  const [muted, setMuted] = useState(false);
  const [paActive, setPaActive] = useState(false);
  const [paExpiry, setPaExpiry] = useState('');
  const [bonusDrafts, setBonusDrafts] = useState<
    Record<string, { active: boolean; dateValue: string; days: number; hours: number; minutes: number }>
  >({});
  const [cabHasSaved, setCabHasSaved] = useState(false);
  const [cabUrl, setCabUrl] = useState(activeServer.defaultLoginUrl);
  const [cabEmail, setCabEmail] = useState('');
  const [cabPassword, setCabPassword] = useState('');
  const [cabAutoSubmit, setCabAutoSubmit] = useState(false);
  const [cabShowPassword, setCabShowPassword] = useState(false);
  const [cabEncryptionOk, setCabEncryptionOk] = useState(true);
  const [cabSaving, setCabSaving] = useState(false);
  const [notes, setNotes] = useState('');
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [error, setError] = useState('');

  const selectedServer = servers.find((s) => s.id === serverId) ?? activeServer;
  const serverGroups = groups.filter((g) => g.serverId === selectedServer.id);
  const defaultLoginForServer = selectedServer.defaultLoginUrl;
  const bonusDefinitions = selectedServer.bonusDefinitions ?? [];
  const chronicleClasses = getClassesForChronicle(selectedServer.chronicle);

  const serversRef = useRef(servers);
  serversRef.current = servers;
  const activeServerRef = useRef(activeServer);
  activeServerRef.current = activeServer;
  const groupsRef = useRef(groups);
  groupsRef.current = groups;
  const editingCharacterRef = useRef(editingCharacter);
  editingCharacterRef.current = editingCharacter;
  const editingCharacterId = editingCharacter?.id ?? null;

  useEffect(() => {
    if (!open) return;
    setError('');
    setCabPassword('');
    setCabShowPassword(false);
    setCabSaving(false);

    const currentChar = editingCharacterRef.current;
    const currentServers = serversRef.current;
    const currentActiveServer = activeServerRef.current;
    const currentGroups = groupsRef.current;

    if (currentChar) {
      const targetSrv =
        currentServers.find((s) => s.id === currentChar.serverId) ?? currentActiveServer;
      const targetDefs = targetSrv.bonusDefinitions ?? [];
      setName(currentChar.name);
      setServerId(targetSrv.id);
      setCharClass(currentChar.charClass);
      setLevel(currentChar.level);
      setCombatType(currentChar.tracker?.combatType ?? 'auto');
      setColorHex(currentChar.colorHex);
      setCrest(currentChar.crest);
      setSoundPreset(currentChar.soundPreset);
      setVolume(currentChar.volume);
      setMuted(currentChar.muted);
      setPaActive(Boolean(currentChar.premiumAccount?.active));
      setPaExpiry(
        currentChar.premiumAccount?.expiresAtMs
          ? formatDateTimeLocal(currentChar.premiumAccount.expiresAtMs)
          : '',
      );
      const nextDrafts: Record<
        string,
        { active: boolean; dateValue: string; days: number; hours: number; minutes: number }
      > = {};
      const now = Date.now();
      for (const def of targetDefs) {
        const b = getCharacterBoost(currentChar, def.id);
        const isAct = Boolean(b?.active);
        const exp = b?.expiresAtMs ?? null;
        const parts = isAct && exp ? msToDurationParts(exp - now) : { days: 0, hours: 0, minutes: 0 };
        nextDrafts[def.id] = {
          active: isAct,
          dateValue: exp ? formatDateTimeLocal(exp) : '',
          days: parts.days,
          hours: parts.hours,
          minutes: parts.minutes,
        };
      }
      setBonusDrafts(nextDrafts);
      setNotes(currentChar.notes);
      setSelectedGroupIds(
        currentGroups
          .filter(
            (g) => g.serverId === targetSrv.id && g.characterIds.includes(currentChar.id),
          )
          .map((g) => g.id),
      );

      if (desktopAvailable && window.adenDesktop) {
        let active = true;
        void window.adenDesktop.getCredentialsMeta(currentChar.id).then((meta) => {
          if (!active) return;
          setCabHasSaved(meta.hasCredentials);
          setCabUrl(meta.url || targetSrv.defaultLoginUrl);
          setCabEmail(meta.email);
          setCabAutoSubmit(meta.autoSubmit);
          setCabEncryptionOk(meta.encryptionAvailable);
        });
        return () => {
          active = false;
        };
      }
      setCabUrl(targetSrv.defaultLoginUrl);
    } else {
      const targetDefs = currentActiveServer.bonusDefinitions ?? [];
      const initDrafts: Record<
        string,
        { active: boolean; dateValue: string; days: number; hours: number; minutes: number }
      > = {};
      for (const def of targetDefs) {
        initDrafts[def.id] = { active: false, dateValue: '', days: 0, hours: 0, minutes: 0 };
      }
      setName('');
      setServerId(currentActiveServer.id);
      setCharClass(getClassesForChronicle(currentActiveServer.chronicle)[0] ?? '');
      setLevel(85);
      setCombatType('auto');
      setColorHex(CHARACTER_COLORS[Math.floor(Math.random() * CHARACTER_COLORS.length)]);
      setCrest('warrior');
      setSoundPreset('chime');
      setVolume(80);
      setMuted(false);
      setPaActive(false);
      setPaExpiry('');
      setBonusDrafts(initDrafts);
      setCabHasSaved(false);
      setCabUrl(currentActiveServer.defaultLoginUrl);
      setCabEmail('');
      setCabAutoSubmit(false);
      setCabEncryptionOk(true);
      setNotes('');
      setSelectedGroupIds([]);
    }
  }, [open, editingCharacterId, desktopAvailable]);

  if (!open) return null;

  const extendPaInput = (addMs: number) => {
    const now = Date.now();
    const parsed = paActive && paExpiry ? new Date(paExpiry).getTime() : NaN;
    const baseMs = Number.isFinite(parsed) && parsed > now ? parsed : now;
    setPaActive(true);
    setPaExpiry(formatDateTimeLocal(baseMs + addMs));
  };

  const getBonusDraft = (id: string) =>
    bonusDrafts[id] ?? { active: false, dateValue: '', days: 0, hours: 0, minutes: 0 };

  const patchBonusDraft = (
    id: string,
    patch: Partial<{ active: boolean; dateValue: string; days: number; hours: number; minutes: number }>,
  ) => {
    setBonusDrafts((prev) => ({
      ...prev,
      [id]: {
        ...(prev[id] ?? { active: false, dateValue: '', days: 0, hours: 0, minutes: 0 }),
        ...patch,
      },
    }));
  };

  const buildPaStatus = (): CharacterBoostStatus => {
    if (!paActive) return { active: false, expiresAtMs: null };
    if (!paExpiry) return { active: true, expiresAtMs: null };
    const ms = new Date(paExpiry).getTime();
    return {
      active: true,
      expiresAtMs: Number.isFinite(ms) ? ms : null,
    };
  };

  const buildCustomBoosts = (): Record<string, CharacterBoostStatus> => {
    const now = Date.now();
    const result: Record<string, CharacterBoostStatus> = {
      ...(editingCharacter?.customBoosts ?? {}),
    };
    for (const def of bonusDefinitions) {
      const d = getBonusDraft(def.id);
      if (!d.active) {
        result[def.id] = { active: false, expiresAtMs: null };
        continue;
      }
      if (def.inputMode === 'date') {
        const ms = d.dateValue ? new Date(d.dateValue).getTime() : NaN;
        result[def.id] = { active: true, expiresAtMs: Number.isFinite(ms) ? ms : null };
      } else {
        const totalMs =
          ((Math.max(0, d.days) * 24 + Math.max(0, d.hours)) * 60 + Math.max(0, d.minutes)) *
          60 *
          1000;
        result[def.id] = {
          active: true,
          expiresAtMs: totalMs > 0 ? now + totalMs : null,
        };
      }
    }
    return result;
  };

  const handleClearCabinetCreds = async () => {
    if (!editingCharacter || !window.adenDesktop) return;
    setCabSaving(true);
    await window.adenDesktop.deleteCredentials(editingCharacter.id);
    setCabHasSaved(false);
    setCabUrl(defaultLoginForServer);
    setCabEmail('');
    setCabPassword('');
    setCabAutoSubmit(false);
    setCabSaving(false);
    onCredentialsChanged?.();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setError('Введите имя персонажа.');
      return;
    }

    const charId = editingCharacter ? editingCharacter.id : createId('char');
    const wantsSaveCreds =
      desktopAvailable &&
      Boolean(window.adenDesktop) &&
      (cabEmail.trim().length > 0 ||
        cabPassword.length > 0 ||
        (cabHasSaved && cabUrl.trim().length > 0));

    if (wantsSaveCreds && window.adenDesktop) {
      setCabSaving(true);
      const res = await window.adenDesktop.saveCredentials({
        charId,
        url: cabUrl.trim() || defaultLoginForServer,
        email: cabEmail.trim(),
        password: cabPassword || undefined,
        autoSubmit: cabAutoSubmit,
      });
      setCabSaving(false);
      if (!res.ok) {
        setError(res.error || 'Не удалось сохранить данные входа в кабинет.');
        return;
      }
      onCredentialsChanged?.();
    }

    const customBoosts = buildCustomBoosts();
    const syncedKingRune = customBoosts.king_rune ?? editingCharacter?.kingRune ?? {
      active: false,
      expiresAtMs: null,
    };

    const existingTracker = editingCharacter?.tracker;
    const nextTracker =
      existingTracker || combatType !== 'auto'
        ? {
            expPercent: existingTracker?.expPercent ?? 0,
            expRaw: existingTracker?.expRaw ?? null,
            adena: existingTracker?.adena ?? 0,
            coins: existingTracker?.coins ?? 0,
            soulshots: existingTracker?.soulshots ?? 0,
            ...(existingTracker?.soulshotsLowThreshold !== undefined
              ? { soulshotsLowThreshold: existingTracker.soulshotsLowThreshold }
              : {}),
            spiritshots: existingTracker?.spiritshots ?? 0,
            ...(existingTracker?.spiritshotsLowThreshold !== undefined
              ? { spiritshotsLowThreshold: existingTracker.spiritshotsLowThreshold }
              : {}),
            consumables: existingTracker?.consumables ?? [],
            history: existingTracker?.history ?? [],
            ...(existingTracker?.captureConfig
              ? { captureConfig: existingTracker.captureConfig }
              : {}),
            updatedAtMs: existingTracker?.updatedAtMs ?? Date.now(),
            ...(combatType !== 'auto' ? { combatType } : {}),
          }
        : undefined;

    const result: Character = {
      id: charId,
      serverId: selectedServer.id,
      name: cleanName.slice(0, 40),
      server: selectedServer.name,
      charClass: charClass.trim().slice(0, 80),
      level: Math.max(1, Math.min(140, Math.round(level) || 80)),
      colorHex,
      crest,
      soundPreset,
      volume: Math.max(0, Math.min(100, volume)),
      muted,
      premiumAccount: buildPaStatus(),
      kingRune: syncedKingRune,
      customBoosts,
      ...(nextTracker ? { tracker: nextTracker } : {}),
      notes: notes.trim().slice(0, 300),
      createdAtMs: editingCharacter ? editingCharacter.createdAtMs : Date.now(),
    };
    const validGroupIds = selectedGroupIds.filter((gid) =>
      serverGroups.some((g) => g.id === gid),
    );
    onSave(result, validGroupIds);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="char-modal-title"
    >
      <div className="w-full max-w-lg max-h-[90vh] flex flex-col bg-[#131820] border border-[#263141] rounded-lg shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#232C3A]">
          <h2 id="char-modal-title" className="text-lg font-display font-semibold text-[#F1F5F9]">
            {editingCharacter ? 'Настройки персонажа' : 'Новый персонаж'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#94A3B8] hover:text-[#F1F5F9] rounded-md hover:bg-[#1E2633] transition-colors"
            aria-label="Закрыть окно"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {error && (
            <div className="px-4 py-2.5 text-sm text-[#FCA5A5] bg-[#2B171A] border border-[#5B252B] rounded-md">
              {error}
            </div>
          )}

          <div className="flex items-center gap-4">
            <CharacterEmblem character={{ name: name || 'П', colorHex, crest }} size="lg" />
            <div className="flex-1 min-w-0">
              <label className="block text-xs font-medium text-[#9BA6B8] mb-1.5">
                Имя персонажа
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Например: Валькирия"
                maxLength={40}
                className="w-full px-3.5 py-2 text-sm bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A]"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-1">
              <label className="block text-xs font-medium text-[#9BA6B8] mb-1.5">Сервер</label>
              <select
                value={selectedServer.id}
                onChange={(e) => {
                  const nextSrv = servers.find((s) => s.id === e.target.value);
                  if (!nextSrv) return;
                  const prevDefault = selectedServer.defaultLoginUrl;
                  setServerId(nextSrv.id);
                  if (!cabHasSaved && (!cabUrl.trim() || cabUrl === prevDefault)) {
                    setCabUrl(nextSrv.defaultLoginUrl);
                  }
                }}
                className="w-full px-2.5 py-2 text-sm bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
              >
                {servers.map((srv) => (
                  <option key={srv.id} value={srv.id}>
                    {srv.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-span-1">
              <label className="block text-xs font-medium text-[#9BA6B8] mb-1.5 truncate">
                Класс ({CHRONICLE_SHORT_LABELS[selectedServer.chronicle === 'essence' ? 'essence' : 'main']})
              </label>
              <input
                type="text"
                list="l2-class-list"
                value={charClass}
                onChange={(e) => setCharClass(e.target.value)}
                maxLength={80}
                className="w-full px-3 py-2 text-sm bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
              />
              <datalist id="l2-class-list">
                {chronicleClasses.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
            <div className="col-span-1">
              <label className="block text-xs font-medium text-[#9BA6B8] mb-1.5">Уровень</label>
              <input
                type="number"
                min={1}
                max={140}
                value={level}
                onChange={(e) => setLevel(Math.max(1, Number(e.target.value) || 1))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#9BA6B8] mb-1.5">
              Тип зарядов в трекере
            </label>
            <select
              value={combatType}
              onChange={(e) => setCombatType(e.target.value as 'auto' | CharacterCombatType)}
              className="w-full px-3 py-2 text-sm bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
            >
              <option value="auto">Определить автоматически по классу</option>
              <option value="physical">Физ. класс — заряды души</option>
              <option value="magic">Маг. класс — заряды духа</option>
              <option value="hybrid">Гибрид — заряды души и духа</option>
            </select>
          </div>

          {serverGroups.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-[#9BA6B8] mb-2">
                Группы персонажа
              </label>
              <div className="flex flex-wrap gap-2">
                {serverGroups.map((grp) => {
                  const active = selectedGroupIds.includes(grp.id);
                  return (
                    <button
                      key={grp.id}
                      type="button"
                      onClick={() =>
                        setSelectedGroupIds((prev) =>
                          prev.includes(grp.id)
                            ? prev.filter((id) => id !== grp.id)
                            : [...prev, grp.id],
                        )
                      }
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-md border transition-colors ${
                        active
                          ? 'bg-[#1D2532] border-[#D4A14A] text-[#F1F5F9]'
                          : 'bg-[#0C0F14] border-[#232C3A] text-[#94A3B8] hover:border-[#37455B]'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: grp.colorHex || '#D4A14A' }}
                      />
                      <span>{grp.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-3 pt-2 border-t border-[#202936]">
            <div>
              <label className="block text-xs font-medium text-[#9BA6B8] mb-2">Эмблема</label>
              <div className="grid grid-cols-4 gap-2">
                {CREST_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setCrest(opt.key)}
                    className={`flex flex-col items-center gap-1.5 p-2 rounded-md border text-[11px] transition-colors ${
                      crest === opt.key
                        ? 'bg-[#1D2532] border-[#D4A14A] text-[#F1F5F9]'
                        : 'bg-[#0C0F14] border-[#232C3A] text-[#94A3B8] hover:border-[#37455B]'
                    }`}
                  >
                    <CharacterEmblem character={{ name: name || 'П', colorHex, crest: opt.key }} size="sm" />
                    <span className="truncate w-full text-center">{opt.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#9BA6B8] mb-2">Цвет метки</label>
              <div className="flex flex-wrap gap-2">
                {CHARACTER_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setColorHex(hex)}
                    className={`w-7 h-7 rounded-md border-2 transition-transform ${
                      colorHex === hex ? 'border-white scale-105' : 'border-transparent opacity-80 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: hex }}
                    aria-label={`Выбрать цвет ${hex}`}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-3 pt-2 border-t border-[#202936]">
            <label className="block text-xs font-medium text-[#9BA6B8]">
              Индивидуальный звуковой сигнал персонажа
            </label>
            <div className="flex gap-2">
              <select
                value={soundPreset}
                onChange={(e) => setSoundPreset(e.target.value as CharacterSoundSetting)}
                className="flex-1 min-w-0 px-3 py-2 text-sm bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
              >
                <optgroup label="Встроенные сигналы">
                  {BUILT_IN_SOUNDS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </optgroup>
                {customSounds.length > 0 && (
                  <optgroup label="Мои локальные файлы">
                    {customSounds.map((s) => (
                      <option key={s.id} value={`custom:${s.id}`}>
                        {s.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              <button
                type="button"
                onClick={() => void playSound(soundPreset, volume)}
                className="px-3 py-2 bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#E6E9EF] rounded-md transition-colors shrink-0"
                title="Проверить звук"
                aria-label="Проверить звук"
              >
                <Volume2 className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-4">
              <span className="text-xs text-[#9BA6B8] whitespace-nowrap">Громкость</span>
              <input
                type="range"
                min={0}
                max={100}
                value={volume}
                onChange={(e) => setVolume(Number(e.target.value))}
                className="flex-1 accent-[#D4A14A]"
              />
              <span className="text-xs font-mono tabular-nums text-[#E6E9EF] w-9 text-right">
                {volume}%
              </span>
            </div>

            <label className="flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
              <input
                type="checkbox"
                checked={muted}
                onChange={(e) => setMuted(e.target.checked)}
                className="accent-[#D4A14A]"
              />
              <span>Временно заглушить сигналы этого персонажа</span>
            </label>
          </div>

          <div className="space-y-3 pt-2 border-t border-[#202936]">
            <label className="block text-xs font-medium text-[#9BA6B8]">
              {bonusDefinitions.length > 0
                ? 'Премиум аккаунт и временные бонусы'
                : 'Премиум аккаунт (ПА)'}
            </label>

            {/* Premium Account */}
            <div className="bg-[#0C0F14] border border-[#232C3A] rounded-md p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs font-medium text-[#E6E9EF] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={paActive}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setPaActive(next);
                      if (next && !paExpiry) {
                        setPaExpiry(formatDateTimeLocal(Date.now() + 30 * 86400 * 1000));
                      }
                    }}
                    className="accent-[#D4A14A]"
                  />
                  <Crown className="w-3.5 h-3.5 text-[#D4A14A]" />
                  <span>Премиум аккаунт (ПА)</span>
                </label>
                {paActive && paExpiry && (
                  <button
                    type="button"
                    onClick={() => setPaExpiry('')}
                    className="text-[11px] text-[#7E8B9E] hover:text-[#CBD5E1] transition-colors"
                  >
                    Без даты
                  </button>
                )}
              </div>
              {paActive && (
                <div className="space-y-2">
                  <input
                    type="datetime-local"
                    value={paExpiry}
                    onChange={(e) => setPaExpiry(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-[#131820] border border-[#283344] rounded text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { label: '+1д', ms: 86400 * 1000 },
                      { label: '+7д', ms: 7 * 86400 * 1000 },
                      { label: '+14д', ms: 14 * 86400 * 1000 },
                      { label: '+30д', ms: 30 * 86400 * 1000 },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => extendPaInput(preset.ms)}
                        className="px-2 py-1 text-[11px] font-mono tabular-nums bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#CBD5E1] rounded transition-colors"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Dynamic server-configured temporary bonuses */}
            {bonusDefinitions.map((def) => {
              const d = getBonusDraft(def.id);
              const totalMs =
                ((Math.max(0, d.days) * 24 + Math.max(0, d.hours)) * 60 + Math.max(0, d.minutes)) *
                60 *
                1000;
              return (
                <div
                  key={def.id}
                  className="bg-[#0C0F14] border border-[#232C3A] rounded-md p-3 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-xs font-medium text-[#E6E9EF] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={d.active}
                        onChange={(e) => {
                          const next = e.target.checked;
                          if (next && def.inputMode === 'date' && !d.dateValue) {
                            patchBonusDraft(def.id, {
                              active: true,
                              dateValue: formatDateTimeLocal(Date.now() + def.quickDays * 86400 * 1000),
                            });
                          } else if (next && def.inputMode === 'duration' && totalMs === 0) {
                            patchBonusDraft(def.id, { active: true, days: 7, hours: 0, minutes: 0 });
                          } else {
                            patchBonusDraft(def.id, { active: next });
                          }
                        }}
                        className="accent-[#D4A14A]"
                      />
                      <Gem className="w-3.5 h-3.5 shrink-0" style={{ color: def.colorHex }} />
                      <span>{def.label}</span>
                    </label>
                    {d.active && (def.inputMode === 'date' ? Boolean(d.dateValue) : totalMs > 0) && (
                      <button
                        type="button"
                        onClick={() =>
                          patchBonusDraft(def.id, { dateValue: '', days: 0, hours: 0, minutes: 0 })
                        }
                        className="text-[11px] text-[#7E8B9E] hover:text-[#CBD5E1] transition-colors"
                      >
                        Без срока
                      </button>
                    )}
                  </div>

                  {d.active && def.inputMode === 'date' && (
                    <div className="space-y-2">
                      <input
                        type="datetime-local"
                        value={d.dateValue}
                        onChange={(e) => patchBonusDraft(def.id, { dateValue: e.target.value })}
                        className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-[#131820] border border-[#283344] rounded text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
                      />
                      <div className="flex flex-wrap gap-1.5">
                        {[1, 7, 14, def.quickDays]
                          .filter((v, i, arr) => arr.indexOf(v) === i)
                          .map((daysVal) => (
                            <button
                              key={daysVal}
                              type="button"
                              onClick={() => {
                                const now = Date.now();
                                const parsed = d.dateValue ? new Date(d.dateValue).getTime() : NaN;
                                const base =
                                  def.quickMode === 'add' && Number.isFinite(parsed) && parsed > now
                                    ? parsed
                                    : now;
                                patchBonusDraft(def.id, {
                                  dateValue: formatDateTimeLocal(base + daysVal * 86400 * 1000),
                                });
                              }}
                              className="px-2 py-1 text-[11px] font-mono tabular-nums bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#CBD5E1] rounded transition-colors"
                            >
                              {def.quickMode === 'add' ? `+${daysVal}д` : `${daysVal}д`}
                            </button>
                          ))}
                      </div>
                    </div>
                  )}

                  {d.active && def.inputMode === 'duration' && (
                    <div className="space-y-2">
                      <div className="grid grid-cols-3 gap-2">
                        <label className="block space-y-1">
                          <span className="text-[10px] text-[#7E8B9E]">Дни</span>
                          <input
                            type="number"
                            min={0}
                            max={365}
                            value={d.days}
                            onChange={(e) =>
                              patchBonusDraft(def.id, {
                                days: Math.max(0, Math.min(365, Math.floor(Number(e.target.value) || 0))),
                              })
                            }
                            className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#131820] border border-[#283344] rounded text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-[10px] text-[#7E8B9E]">Часы</span>
                          <input
                            type="number"
                            min={0}
                            max={23}
                            value={d.hours}
                            onChange={(e) =>
                              patchBonusDraft(def.id, {
                                hours: Math.max(0, Math.min(23, Math.floor(Number(e.target.value) || 0))),
                              })
                            }
                            className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#131820] border border-[#283344] rounded text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-[10px] text-[#7E8B9E]">Минуты</span>
                          <input
                            type="number"
                            min={0}
                            max={59}
                            value={d.minutes}
                            onChange={(e) =>
                              patchBonusDraft(def.id, {
                                minutes: Math.max(0, Math.min(59, Math.floor(Number(e.target.value) || 0))),
                              })
                            }
                            className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#131820] border border-[#283344] rounded text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
                          />
                        </label>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          { label: '+1ч', ms: 3600 * 1000 },
                          { label: '+5ч', ms: 5 * 3600 * 1000 },
                          { label: '+1д', ms: 86400 * 1000 },
                          { label: '+7д', ms: 7 * 86400 * 1000 },
                          {
                            label: def.quickMode === 'add' ? `+${def.quickDays}д` : `${def.quickDays}д`,
                            ms: def.quickDays * 86400 * 1000,
                            replace: def.quickMode === 'set',
                          },
                        ].map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => {
                              const parts = msToDurationParts(
                                'replace' in preset && preset.replace ? preset.ms : totalMs + preset.ms,
                              );
                              patchBonusDraft(def.id, parts);
                            }}
                            className="px-2 py-1 text-[11px] font-mono tabular-nums bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#CBD5E1] rounded transition-colors"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                      <p className="text-[11px] font-mono tabular-nums text-[#6F7E94]">
                        {totalMs > 0
                          ? `Истечёт: ${formatDateTimeInTz(Date.now() + totalMs, displayTimezone)}`
                          : 'Без срока окончания'}
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="space-y-3 pt-2 border-t border-[#202936]">
            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9BA6B8]">
                <KeyRound className="w-3.5 h-3.5 text-[#D4A14A]" />
                <span>Вход в личный кабинет (изолированное окно)</span>
              </label>
              {desktopAvailable && cabHasSaved && (
                <button
                  type="button"
                  onClick={() => void handleClearCabinetCreds()}
                  disabled={cabSaving}
                  className="text-[11px] text-[#F87171] hover:text-[#FCA5A5] transition-colors disabled:opacity-50"
                >
                  Очистить
                </button>
              )}
            </div>

            {!desktopAvailable ? (
              <p className="text-[11px] text-[#7E8B9E] bg-[#0C0F14] border border-[#232C3A] rounded-md px-3 py-2.5 leading-relaxed">
                Автоматический вход в отдельном изолированном окне и шифрование пароля доступны только в десктоп-версии (.exe).
              </p>
            ) : !cabEncryptionOk ? (
              <p className="text-[11px] text-[#FCA5A5] bg-[#2B171A] border border-[#5B252B] rounded-md px-3 py-2.5">
                Системное шифрование ОС недоступно — сохранение пароля отключено в целях безопасности.
              </p>
            ) : (
              <div className="bg-[#0C0F14] border border-[#232C3A] rounded-md p-3 space-y-2.5">
                <div>
                  <span className="block text-[10px] text-[#7E8B9E] mb-1">
                    Адрес страницы входа (https://...)
                  </span>
                  <input
                    type="url"
                    value={cabUrl}
                    onChange={(e) => setCabUrl(e.target.value)}
                    placeholder={defaultLoginForServer}
                    autoComplete="off"
                    className="w-full px-3 py-1.5 text-xs bg-[#131820] border border-[#283344] rounded text-[#F1F5F9] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A]"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <span className="block text-[10px] text-[#7E8B9E] mb-1">Почта / логин</span>
                    <input
                      type="text"
                      value={cabEmail}
                      onChange={(e) => setCabEmail(e.target.value)}
                      placeholder="player@mail.com"
                      autoComplete="off"
                      className="w-full px-3 py-1.5 text-xs bg-[#131820] border border-[#283344] rounded text-[#F1F5F9] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A]"
                    />
                  </div>
                  <div>
                    <span className="block text-[10px] text-[#7E8B9E] mb-1">Пароль</span>
                    <div className="relative">
                      <input
                        type={cabShowPassword ? 'text' : 'password'}
                        value={cabPassword}
                        onChange={(e) => setCabPassword(e.target.value)}
                        placeholder={cabHasSaved ? 'Сохранён (оставьте пустым)' : 'Введите пароль'}
                        autoComplete="new-password"
                        className="w-full pl-3 pr-8 py-1.5 text-xs bg-[#131820] border border-[#283344] rounded text-[#F1F5F9] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A]"
                      />
                      <button
                        type="button"
                        onClick={() => setCabShowPassword((v) => !v)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6F7E94] hover:text-[#CBD5E1]"
                        aria-label={cabShowPassword ? 'Скрыть пароль' : 'Показать пароль'}
                      >
                        {cabShowPassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
                <label className="flex items-center gap-2 text-[11px] text-[#CBD5E1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cabAutoSubmit}
                    onChange={(e) => setCabAutoSubmit(e.target.checked)}
                    className="accent-[#D4A14A]"
                  />
                  <span>Автоматически нажимать кнопку входа (если нет капчи)</span>
                </label>
                <p className="text-[10px] text-[#6F7E94]">
                  Пароль шифруется средствами ОС, хранится отдельно и не попадает в JSON-резервные копии.
                </p>
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-[#9BA6B8] mb-1.5">Заметка</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Роль в пати, аккаунт или комментарий"
              maxLength={300}
              className="w-full px-3.5 py-2 text-sm bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A]"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-[#232C3A]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-[#CBD5E1] hover:text-[#F1F5F9] bg-[#1A212C] hover:bg-[#232D3C] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={cabSaving}
              className="px-5 py-2 text-sm font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              {editingCharacter ? 'Сохранить' : 'Добавить персонажа'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
