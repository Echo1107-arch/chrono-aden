import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Coins, FolderPlus, Users, X } from 'lucide-react';
import { CHARACTER_COLORS } from '../constants';
import { createId } from '../lib/format';
import {
  formatCompactNumber,
  formatFullNumber,
  getCoinLabel,
  getCoinShortLabel,
} from '../lib/tracker';
import type { Character, CharacterGroup, ServerProfile } from '../types';
import { CharacterEmblem } from './CharacterEmblem';

interface CharacterGroupModalProps {
  open: boolean;
  editingGroup: CharacterGroup | null;
  activeServer: ServerProfile;
  characters: Character[];
  onClose: () => void;
  onSave: (group: CharacterGroup) => void;
}

export function CharacterGroupModal({
  open,
  editingGroup,
  activeServer,
  characters,
  onClose,
  onSave,
}: CharacterGroupModalProps) {
  const [name, setName] = useState('');
  const [colorHex, setColorHex] = useState(CHARACTER_COLORS[0]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [error, setError] = useState('');

  const chronicle = activeServer.chronicle === 'essence' ? 'essence' : 'main';
  const coinLabel = getCoinLabel(chronicle);
  const coinShortLabel = getCoinShortLabel(chronicle);

  const charactersRef = useRef(characters);
  charactersRef.current = characters;
  const editingGroupRef = useRef(editingGroup);
  editingGroupRef.current = editingGroup;
  const editingGroupId = editingGroup?.id ?? null;

  useEffect(() => {
    if (!open) return;
    setError('');
    const currentGroup = editingGroupRef.current;
    if (currentGroup) {
      setName(currentGroup.name);
      setColorHex(currentGroup.colorHex || CHARACTER_COLORS[0]);
      const validIds = new Set(charactersRef.current.map((c) => c.id));
      setSelectedIds(currentGroup.characterIds.filter((id) => validIds.has(id)));
    } else {
      setName('');
      setColorHex(CHARACTER_COLORS[Math.floor(Math.random() * CHARACTER_COLORS.length)]);
      setSelectedIds([]);
    }
  }, [open, editingGroupId]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const groupTotals = useMemo(() => {
    let adena = 0;
    let coins = 0;
    for (const ch of characters) {
      if (!selectedSet.has(ch.id)) continue;
      adena += ch.tracker?.adena ?? 0;
      coins += ch.tracker?.coins ?? 0;
    }
    return { adena, coins };
  }, [characters, selectedSet]);

  if (!open) return null;

  const toggleCharacter = (charId: string) => {
    setSelectedIds((prev) =>
      prev.includes(charId) ? prev.filter((id) => id !== charId) : [...prev, charId],
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim().slice(0, 40);
    if (!cleanName) {
      setError('Введите название группы.');
      return;
    }
    const group: CharacterGroup = {
      id: editingGroup ? editingGroup.id : createId('grp'),
      serverId: activeServer.id,
      name: cleanName,
      colorHex,
      characterIds: selectedIds,
      createdAtMs: editingGroup ? editingGroup.createdAtMs : Date.now(),
    };
    onSave(group);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="char-group-modal-title"
    >
      <div className="w-full max-w-lg max-h-[90vh] flex flex-col bg-[#131820] border border-[#263141] rounded-lg shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#232C3A]">
          <div className="flex items-center gap-2.5 min-w-0">
            <FolderPlus className="w-5 h-5 text-[#D4A14A] shrink-0" />
            <h2
              id="char-group-modal-title"
              className="text-lg font-display font-semibold text-[#F1F5F9] truncate"
            >
              {editingGroup ? 'Редактировать группу' : 'Новая группа персонажей'}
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

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {error && (
            <div className="px-4 py-2.5 text-sm text-[#FCA5A5] bg-[#2B171A] border border-[#5B252B] rounded-md">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#9BA6B8] mb-1.5">
              Название группы
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Например: Основа, Фарм-пак 1, Твины"
              maxLength={40}
              autoFocus
              className="w-full px-3.5 py-2 text-sm bg-[#0C0F14] border border-[#283344] rounded-md text-[#F1F5F9] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#9BA6B8] mb-2">Цвет группы</label>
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

          <div className="space-y-2.5 pt-2 border-t border-[#202936]">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-[#9BA6B8]">
                Персонажи в группе ({selectedIds.length} из {characters.length})
              </label>
              {characters.length > 0 && (
                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setSelectedIds(characters.map((c) => c.id))}
                    className="text-[#E6B862] hover:underline"
                  >
                    Выбрать всех
                  </button>
                  <span className="text-[#3A4658]">·</span>
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="text-[#8C98AB] hover:text-[#E6E9EF]"
                  >
                    Снять все
                  </button>
                </div>
              )}
            </div>

            {characters.length === 0 ? (
              <p className="text-xs text-[#7E8B9E] bg-[#0C0F14] border border-[#232C3A] rounded-md p-3.5">
                На сервере «{activeServer.name}» пока нет персонажей. Вы сможете добавить их в группу позже.
              </p>
            ) : (
              <div className="max-h-60 overflow-y-auto space-y-1.5 pr-0.5">
                {characters.map((ch) => {
                  const checked = selectedSet.has(ch.id);
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => toggleCharacter(ch.id)}
                      className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-md border text-left transition-colors ${
                        checked
                          ? 'bg-[#1A212C] border-[#D4A14A]/70'
                          : 'bg-[#0C0F14] border-[#202936] hover:border-[#324055]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                            checked
                              ? 'bg-[#D4A14A] border-[#D4A14A] text-[#111317]'
                              : 'border-[#3A4658] bg-transparent'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3 stroke-[3]" />}
                        </span>
                        <CharacterEmblem character={ch} size="sm" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[#F1F5F9] truncate">
                            {ch.name}
                          </div>
                          <div className="text-[10px] text-[#7E8B9E] truncate">
                            Ур. {ch.level}
                            {ch.charClass ? ` · ${ch.charClass}` : ''}
                          </div>
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums text-[11px] shrink-0">
                        <div className="text-[#E6B862]">
                          {formatCompactNumber(ch.tracker?.adena ?? 0)} ад.
                        </div>
                        <div
                          className={
                            chronicle === 'essence' ? 'text-[#7DD3FC]' : 'text-[#F3CA7A]'
                          }
                        >
                          {formatCompactNumber(ch.tracker?.coins ?? 0)} {coinShortLabel}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Live aggregated totals preview */}
            <div className="bg-[#0C0F14] border border-[#232C3A] rounded-md px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center gap-1.5 text-xs text-[#9BA6B8]">
                <Users className="w-3.5 h-3.5 text-[#D4A14A]" />
                <span>Итого в группе ({selectedIds.length}):</span>
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
                <span
                  className="inline-flex items-center gap-1 text-[#E6B862] font-semibold"
                  title={`Адена: ${formatFullNumber(groupTotals.adena)}`}
                >
                  <Coins className="w-3.5 h-3.5" />
                  <span>{formatCompactNumber(groupTotals.adena)} ад.</span>
                </span>
                <span
                  className={`font-semibold ${
                    chronicle === 'essence' ? 'text-[#7DD3FC]' : 'text-[#F3CA7A]'
                  }`}
                  title={`${coinLabel}: ${formatFullNumber(groupTotals.coins)}`}
                >
                  {formatCompactNumber(groupTotals.coins)} {coinShortLabel}
                </span>
              </div>
            </div>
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
              {editingGroup ? 'Сохранить группу' : 'Создать группу'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
