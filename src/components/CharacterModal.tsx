import { useEffect, useState } from 'react';
import { Volume2, X } from 'lucide-react';
import {
  BUILT_IN_SOUNDS,
  CHARACTER_COLORS,
  CREST_OPTIONS,
  L2_CLASSES,
} from '../constants';
import { createId } from '../lib/format';
import { playSound } from '../lib/soundEngine';
import type {
  Character,
  CharacterSoundSetting,
  CrestKey,
  CustomAudioMeta,
} from '../types';
import { CharacterEmblem } from './CharacterEmblem';

interface CharacterModalProps {
  open: boolean;
  editingCharacter: Character | null;
  customSounds: CustomAudioMeta[];
  onClose: () => void;
  onSave: (character: Character) => void;
}

export function CharacterModal({
  open,
  editingCharacter,
  customSounds,
  onClose,
  onSave,
}: CharacterModalProps) {
  const [name, setName] = useState('');
  const [server, setServer] = useState('Cadmus');
  const [charClass, setCharClass] = useState('Рыцарь Феникса');
  const [level, setLevel] = useState(85);
  const [colorHex, setColorHex] = useState(CHARACTER_COLORS[0]);
  const [crest, setCrest] = useState<CrestKey>('warrior');
  const [soundPreset, setSoundPreset] = useState<CharacterSoundSetting>('horn');
  const [volume, setVolume] = useState(80);
  const [muted, setMuted] = useState(false);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (editingCharacter) {
      setName(editingCharacter.name);
      setServer(editingCharacter.server);
      setCharClass(editingCharacter.charClass);
      setLevel(editingCharacter.level);
      setColorHex(editingCharacter.colorHex);
      setCrest(editingCharacter.crest);
      setSoundPreset(editingCharacter.soundPreset);
      setVolume(editingCharacter.volume);
      setMuted(editingCharacter.muted);
      setNotes(editingCharacter.notes);
    } else {
      setName('');
      setServer('Cadmus');
      setCharClass('Рыцарь Феникса');
      setLevel(85);
      setColorHex(CHARACTER_COLORS[Math.floor(Math.random() * CHARACTER_COLORS.length)]);
      setCrest('warrior');
      setSoundPreset('chime');
      setVolume(80);
      setMuted(false);
      setNotes('');
    }
  }, [open, editingCharacter]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setError('Введите имя персонажа.');
      return;
    }
    const result: Character = {
      id: editingCharacter ? editingCharacter.id : createId('char'),
      name: cleanName.slice(0, 40),
      server: server.trim().slice(0, 40),
      charClass: charClass.trim().slice(0, 40),
      level: Math.max(1, Math.min(140, Math.round(level) || 80)),
      colorHex,
      crest,
      soundPreset,
      volume: Math.max(0, Math.min(100, volume)),
      muted,
      notes: notes.trim().slice(0, 300),
      createdAtMs: editingCharacter ? editingCharacter.createdAtMs : Date.now(),
    };
    onSave(result);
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
              <input
                type="text"
                value={server}
                onChange={(e) => setServer(e.target.value)}
                maxLength={40}
                className="w-full px-3 py-2 text-sm bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
              />
            </div>
            <div className="col-span-1">
              <label className="block text-xs font-medium text-[#9BA6B8] mb-1.5">Класс</label>
              <input
                type="text"
                list="l2-class-list"
                value={charClass}
                onChange={(e) => setCharClass(e.target.value)}
                maxLength={40}
                className="w-full px-3 py-2 text-sm bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] focus:outline-none focus:border-[#D4A14A]"
              />
              <datalist id="l2-class-list">
                {L2_CLASSES.map((c) => (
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
              className="px-5 py-2 text-sm font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              {editingCharacter ? 'Сохранить' : 'Добавить персонажа'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
