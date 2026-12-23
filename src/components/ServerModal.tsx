import { useEffect, useState } from 'react';
import { Gem, Globe, KeyRound, Plus, Server, Trash2, X } from 'lucide-react';
import {
  CHARACTER_COLORS,
  CHRONICLE_LABELS,
  DEFAULT_KING_RUNE_BONUS,
} from '../constants';
import { createId } from '../lib/format';
import { getLocalTimezoneLabel, SERVER_TIMEZONES } from '../lib/schedule';
import { DEFAULT_LOGIN_URL } from '../lib/storage';
import type {
  ServerBonusDefinition,
  ServerChronicle,
  ServerProfile,
} from '../types';

export type NewServerPreset = 'empty' | 'aw-eu' | 'aw-br';

interface ServerModalProps {
  open: boolean;
  editingServer: ServerProfile | null;
  defaultTimezone: string;
  onClose: () => void;
  onSave: (server: ServerProfile, preset?: NewServerPreset) => void;
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function ServerModal({
  open,
  editingServer,
  defaultTimezone,
  onClose,
  onSave,
}: ServerModalProps) {
  const [name, setName] = useState('');
  const [region, setRegion] = useState('');
  const [chronicle, setChronicle] = useState<ServerChronicle>('main');
  const [bonusDefs, setBonusDefs] = useState<ServerBonusDefinition[]>([]);
  const [colorHex, setColorHex] = useState(CHARACTER_COLORS[0]);
  const [defaultLoginUrl, setDefaultLoginUrl] = useState(DEFAULT_LOGIN_URL);
  const [serverTimezone, setServerTimezone] = useState(defaultTimezone || 'utc+3');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [preset, setPreset] = useState<NewServerPreset>('empty');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setPreset('empty');

    if (editingServer) {
      setName(editingServer.name);
      setRegion(editingServer.region ?? '');
      setChronicle(editingServer.chronicle === 'essence' ? 'essence' : 'main');
      setBonusDefs(
        editingServer.bonusDefinitions
          ? editingServer.bonusDefinitions.map((b) => ({ ...b }))
          : [{ ...DEFAULT_KING_RUNE_BONUS }],
      );
      setColorHex(editingServer.colorHex || CHARACTER_COLORS[0]);
      setDefaultLoginUrl(editingServer.defaultLoginUrl || DEFAULT_LOGIN_URL);
      setServerTimezone(editingServer.defaultTimezone || defaultTimezone || 'utc+3');
      setWebsiteUrl(editingServer.websiteUrl ?? '');
      setNotes(editingServer.notes ?? '');
    } else {
      setName('');
      setRegion('');
      setChronicle('main');
      setBonusDefs([{ ...DEFAULT_KING_RUNE_BONUS }]);
      setColorHex(CHARACTER_COLORS[Math.floor(Math.random() * CHARACTER_COLORS.length)]);
      setDefaultLoginUrl(DEFAULT_LOGIN_URL);
      setServerTimezone(defaultTimezone || 'utc+3');
      setWebsiteUrl('');
      setNotes('');
    }
  }, [open, editingServer, defaultTimezone]);

  if (!open) return null;

  const addCustomBonus = (sample?: ServerBonusDefinition) => {
    if (bonusDefs.length >= 8) return;
    if (sample && !bonusDefs.some((b) => b.id === sample.id)) {
      setBonusDefs((prev) => [...prev, { ...sample }]);
      return;
    }
    const nextColor = CHARACTER_COLORS[(bonusDefs.length + 1) % CHARACTER_COLORS.length];
    setBonusDefs((prev) => [
      ...prev,
      {
        id: createId('bns'),
        label: '',
        colorHex: nextColor,
        quickDays: 30,
        quickMode: 'set',
        inputMode: 'duration',
      },
    ]);
  };

  const updateBonus = (id: string, patch: Partial<ServerBonusDefinition>) => {
    setBonusDefs((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  };

  const removeBonus = (id: string) => {
    setBonusDefs((prev) => prev.filter((b) => b.id !== id));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setError('Введите название сервера.');
      return;
    }

    const cleanLogin = defaultLoginUrl.trim() || DEFAULT_LOGIN_URL;
    if (!isValidHttpUrl(cleanLogin)) {
      setError('Укажите корректную ссылку страницы входа (http:// или https://).');
      return;
    }

    const cleanSite = websiteUrl.trim();
    if (cleanSite && !isValidHttpUrl(cleanSite)) {
      setError('Укажите корректный адрес сайта сервера (http:// или https://).');
      return;
    }

    const cleanedBonuses = bonusDefs
      .filter((b) => b.label.trim().length > 0)
      .map((b) => ({
        ...b,
        label: b.label.trim().slice(0, 36),
        quickDays: Math.max(1, Math.min(365, Math.round(b.quickDays) || 30)),
      }));

    const result: ServerProfile = {
      id: editingServer ? editingServer.id : createId('srv'),
      name: cleanName.slice(0, 40),
      region: region.trim().slice(0, 40),
      chronicle,
      bonusDefinitions: cleanedBonuses,
      colorHex,
      defaultLoginUrl: cleanLogin.slice(0, 300),
      defaultTimezone: serverTimezone || 'utc+3',
      websiteUrl: cleanSite ? cleanSite.slice(0, 300) : undefined,
      notes: notes.trim().slice(0, 300),
      hiddenTemplateIds: editingServer?.hiddenTemplateIds ?? [],
      createdAtMs: editingServer ? editingServer.createdAtMs : Date.now(),
    };

    onSave(result, editingServer ? undefined : preset);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="server-modal-title"
    >
      <div className="w-full max-w-lg max-h-[90vh] flex flex-col bg-[#131820] border border-[#263141] rounded-lg shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#232C3A]">
          <div className="flex items-center gap-2.5">
            <Server className="w-4 h-4 text-[#D4A14A]" />
            <h2 id="server-modal-title" className="text-lg font-display font-semibold text-[#F1F5F9]">
              {editingServer ? 'Настройки сервера' : 'Новый сервер'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#94A3B8] hover:text-[#F1F5F9] rounded-md hover:bg-[#1E2633] transition-colors"
            aria-label="Закрыть окно"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {error && (
            <div className="px-4 py-2.5 text-sm text-[#FCA5A5] bg-[#2B171A] border border-[#5B252B] rounded-md">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#9BA6B8] mb-1.5">
                Название сервера
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Например: ArcaneWorld BR"
                maxLength={40}
                className="w-full px-3.5 py-2 text-sm bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#9BA6B8] mb-1.5">
                Регион / хроники
              </label>
              <input
                type="text"
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                placeholder="Например: GoD Brazil"
                maxLength={40}
                className="w-full px-3.5 py-2 text-sm bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#9BA6B8] mb-2">
              Хроники сервера (определяет список классов)
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(['main', 'essence'] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setChronicle(key)}
                  className={`px-3 py-2 text-xs font-medium rounded-md border transition-colors ${
                    chronicle === key
                      ? 'bg-[#221D12] border-[#D4A14A] text-[#E6B862]'
                      : 'bg-[#0C0F14] border-[#232C3A] text-[#9BA6B8] hover:border-[#37455B]'
                  }`}
                >
                  {CHRONICLE_LABELS[key]}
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
                    colorHex === hex
                      ? 'border-white scale-105'
                      : 'border-transparent opacity-80 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: hex }}
                  aria-label={`Выбрать цвет ${hex}`}
                />
              ))}
            </div>
          </div>

          {/* Custom temporary bonuses (runes, talismans, etc.) */}
          <div className="space-y-3 pt-2 border-t border-[#202936]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9BA6B8]">
                <Gem className="w-3.5 h-3.5 text-[#5B8DEF]" />
                <span>Дополнительные временные бонусы</span>
              </label>
              <div className="flex items-center gap-1.5">
                {!bonusDefs.some((b) => b.id === 'king_rune') && (
                  <button
                    type="button"
                    onClick={() => addCustomBonus(DEFAULT_KING_RUNE_BONUS)}
                    className="px-2 py-1 text-[11px] bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#CBD5E1] rounded transition-colors"
                  >
                    + Руны королей
                  </button>
                )}
                <button
                  type="button"
                  disabled={bonusDefs.length >= 8}
                  onClick={() => addCustomBonus()}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-[#221D12] hover:bg-[#2E2718] border border-[#6E5626] text-[#E6B862] rounded transition-colors disabled:opacity-40"
                >
                  <Plus className="w-3 h-3" />
                  <span>Добавить бонус</span>
                </button>
              </div>
            </div>

            {bonusDefs.length === 0 ? (
              <p className="text-[11px] text-[#7E8B9E] bg-[#0C0F14] border border-dashed border-[#2A3546] rounded-md px-3 py-2.5">
                Дополнительных бонусов нет — на вкладке «Персонажи» и в «Обзоре» будет отображаться только Премиум аккаунт (ПА).
              </p>
            ) : (
              <div className="space-y-2">
                {bonusDefs.map((bonus) => (
                  <div
                    key={bonus.id}
                    className="bg-[#0C0F14] border border-[#232C3A] rounded-md p-2.5 space-y-2"
                  >
                    <div className="flex items-center gap-2">
                      <select
                        value={bonus.colorHex}
                        onChange={(e) => updateBonus(bonus.id, { colorHex: e.target.value })}
                        className="w-10 px-1 py-1.5 text-xs bg-[#131820] border border-[#283344] rounded text-[#F1F5F9] focus:outline-none"
                        title="Цвет бонуса"
                        style={{ color: bonus.colorHex }}
                      >
                        {CHARACTER_COLORS.map((hex) => (
                          <option key={hex} value={hex} style={{ color: hex }}>
                            ●
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={bonus.label}
                        onChange={(e) => updateBonus(bonus.id, { label: e.target.value })}
                        placeholder="Название (напр. Руны королей)"
                        maxLength={36}
                        className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-[#131820] border border-[#283344] rounded text-[#F1F5F9] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A]"
                      />
                      <button
                        type="button"
                        onClick={() => removeBonus(bonus.id)}
                        className="p-1.5 text-[#7E8B9E] hover:text-[#F87171] hover:bg-[#2A171B] rounded transition-colors shrink-0"
                        title="Удалить бонус"
                        aria-label="Удалить бонус"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-[11px]">
                      <label className="block space-y-1">
                        <span className="text-[10px] text-[#6F7E94]">Кнопка (дн.)</span>
                        <input
                          type="number"
                          min={1}
                          max={365}
                          value={bonus.quickDays}
                          onChange={(e) =>
                            updateBonus(bonus.id, {
                              quickDays: Math.max(1, Math.min(365, Math.floor(Number(e.target.value) || 30))),
                            })
                          }
                          className="w-full px-2 py-1 text-[11px] font-mono tabular-nums bg-[#131820] border border-[#283344] rounded text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[10px] text-[#6F7E94]">Действие кнопки</span>
                        <select
                          value={bonus.quickMode}
                          onChange={(e) =>
                            updateBonus(bonus.id, {
                              quickMode: e.target.value === 'add' ? 'add' : 'set',
                            })
                          }
                          className="w-full px-1.5 py-1 text-[11px] bg-[#131820] border border-[#283344] rounded text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
                        >
                          <option value="set">Заменить (=)</option>
                          <option value="add">Добавить (+)</option>
                        </select>
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[10px] text-[#6F7E94]">Формат ввода</span>
                        <select
                          value={bonus.inputMode}
                          onChange={(e) =>
                            updateBonus(bonus.id, {
                              inputMode: e.target.value === 'date' ? 'date' : 'duration',
                            })
                          }
                          className="w-full px-1.5 py-1 text-[11px] bg-[#131820] border border-[#283344] rounded text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
                        >
                          <option value="duration">Остаток (д/ч/м)</option>
                          <option value="date">Дата и время</option>
                        </select>
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-3 pt-2 border-t border-[#202936]">
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium text-[#9BA6B8] mb-1.5">
                <KeyRound className="w-3.5 h-3.5 text-[#D4A14A]" />
                <span>Страница входа в личный кабинет по умолчанию</span>
              </label>
              <input
                type="url"
                value={defaultLoginUrl}
                onChange={(e) => setDefaultLoginUrl(e.target.value)}
                placeholder={DEFAULT_LOGIN_URL}
                className="w-full px-3.5 py-2 text-sm bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A]"
              />
              <p className="text-[11px] text-[#6F7E94] mt-1">
                Подставляется автоматически при настройке входа для персонажей этого сервера.
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#9BA6B8] mb-1.5">
                Часовой пояс сервера (для новых событий)
              </label>
              <select
                value={serverTimezone}
                onChange={(e) => setServerTimezone(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
              >
                {SERVER_TIMEZONES.map((tz) => (
                  <option key={tz.value} value={tz.value}>
                    {tz.value === 'local'
                      ? `Локальное ПК (${getLocalTimezoneLabel()})`
                      : tz.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium text-[#9BA6B8] mb-1.5">
                <Globe className="w-3.5 h-3.5 text-[#6F7E94]" />
                <span>Сайт сервера (необязательно)</span>
              </label>
              <input
                type="url"
                value={websiteUrl}
                onChange={(e) => setWebsiteUrl(e.target.value)}
                placeholder="https://arcaneworld.net"
                className="w-full px-3.5 py-2 text-sm bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A]"
              />
            </div>
          </div>

          {!editingServer && (
            <div className="space-y-2 pt-2 border-t border-[#202936]">
              <label className="block text-xs font-medium text-[#9BA6B8]">
                Начальное расписание событий
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {[
                  { id: 'empty' as const, label: 'Пустой сервер' },
                  { id: 'aw-eu' as const, label: 'ArcaneWorld EU' },
                  { id: 'aw-br' as const, label: 'ArcaneWorld BR' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPreset(opt.id)}
                    className={`px-3 py-2 text-xs font-medium rounded-md border transition-colors ${
                      preset === opt.id
                        ? 'bg-[#221D12] border-[#D4A14A] text-[#E6B862]'
                        : 'bg-[#0C0F14] border-[#232C3A] text-[#9BA6B8] hover:border-[#37455B]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#9BA6B8] mb-1.5">Заметка</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Особенности сервера, рейты, контакты клана"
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
              className="px-5 py-2 text-sm font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              {editingServer ? 'Сохранить' : 'Добавить сервер'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
