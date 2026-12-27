import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Layers, Monitor, Search, UserPlus, Users, X } from 'lucide-react';
import {
  formatCompactNumber,
  formatExpPercent,
  getCoinShortLabel,
} from '../lib/tracker';
import type { Character, CharacterGroup, ServerProfile } from '../types';
import { CharacterEmblem } from './CharacterEmblem';

interface TrackerAddCharactersModalProps {
  open: boolean;
  activeServer: ServerProfile;
  deviceName: string;
  allCharacters: Character[];
  groups: CharacterGroup[];
  trackedCharIds: string[];
  onClose: () => void;
  onSave: (nextTrackedIdsForServer: string[]) => void;
}

export function TrackerAddCharactersModal({
  open,
  activeServer,
  deviceName,
  allCharacters,
  groups,
  trackedCharIds,
  onClose,
  onSave,
}: TrackerAddCharactersModalProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');

  const chronicle = activeServer.chronicle === 'essence' ? 'essence' : 'main';
  const coinShortLabel = getCoinShortLabel(chronicle);

  const allCharactersRef = useRef(allCharacters);
  allCharactersRef.current = allCharacters;
  const trackedCharIdsRef = useRef(trackedCharIds);
  trackedCharIdsRef.current = trackedCharIds;

  useEffect(() => {
    if (!open) return;
    const validSet = new Set(allCharactersRef.current.map((c) => c.id));
    setSelectedIds(trackedCharIdsRef.current.filter((id) => validSet.has(id)));
    setSearchQuery('');
  }, [open]);

  const filteredCharacters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allCharacters;
    return allCharacters.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.charClass || '').toLowerCase().includes(q),
    );
  }, [allCharacters, searchQuery]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const initialSet = useMemo(() => new Set(trackedCharIds), [trackedCharIds]);

  const groupsByCharId = useMemo(() => {
    const map = new Map<string, CharacterGroup[]>();
    for (const g of groups) {
      for (const cid of g.characterIds) {
        const list = map.get(cid);
        if (list) list.push(g);
        else map.set(cid, [g]);
      }
    }
    return map;
  }, [groups]);

  if (!open) return null;

  const toggleChar = (charId: string) => {
    setSelectedIds((prev) =>
      prev.includes(charId) ? prev.filter((id) => id !== charId) : [...prev, charId],
    );
  };

  const toggleGroupSelection = (group: CharacterGroup) => {
    const validMembers = group.characterIds.filter((id) =>
      allCharacters.some((c) => c.id === id),
    );
    if (validMembers.length === 0) return;
    const allAlreadySelected = validMembers.every((id) => selectedSet.has(id));
    if (allAlreadySelected) {
      const removeSet = new Set(validMembers);
      setSelectedIds((prev) => prev.filter((id) => !removeSet.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...validMembers])));
    }
  };

  const selectAllVisible = () => {
    setSelectedIds((prev) =>
      Array.from(new Set([...prev, ...filteredCharacters.map((c) => c.id)])),
    );
  };

  const clearAll = () => {
    setSelectedIds([]);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(selectedIds);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tracker-add-chars-title"
    >
      <div className="w-full max-w-lg bg-[#131820] border border-[#263141] rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-5 py-4 border-b border-[#1E2633] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <UserPlus className="w-5 h-5 text-[#D4A14A] shrink-0" />
            <div className="min-w-0">
              <h2
                id="tracker-add-chars-title"
                className="text-base font-display font-semibold text-[#F1F5F9] truncate"
              >
                Персонажи в трекере
              </h2>
              <p className="text-[11px] text-[#7E8B9E] inline-flex items-center gap-1 truncate max-w-full">
                <Monitor className="w-3 h-3 text-[#D4A14A] shrink-0" />
                <span className="truncate">
                  Сохраняется для устройства: <strong className="text-[#CBD5E1]">{deviceName}</strong>
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#8C98AB] hover:text-[#F1F5F9] hover:bg-[#1E2633] rounded-md transition-colors"
            aria-label="Закрыть"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          <p className="text-xs text-[#9BA6B8] leading-relaxed">
            Отметьте персонажей с сервера <strong className="text-[#E6E9EF]">{activeServer.name}</strong>, которых нужно отслеживать на этом компьютере. Остальные персонажи останутся в общем списке и не будут мешать в трекере.
          </p>

          {/* Quick select by Group */}
          {groups.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#8C98AB]">
                <Layers className="w-3.5 h-3.5 text-[#D4A14A]" />
                <span>Быстрый выбор по группе</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {groups.map((g) => {
                  const validMembers = g.characterIds.filter((id) =>
                    allCharacters.some((c) => c.id === id),
                  );
                  const allIn =
                    validMembers.length > 0 &&
                    validMembers.every((id) => selectedSet.has(id));
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => toggleGroupSelection(g)}
                      disabled={validMembers.length === 0}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border transition-colors disabled:opacity-40 ${
                        allIn
                          ? 'bg-[#221D12] border-[#D4A14A] text-[#F3CA7A]'
                          : 'bg-[#0C0F14] border-[#263141] text-[#CBD5E1] hover:border-[#3A4A62]'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: g.colorHex || '#D4A14A' }}
                      />
                      <span className="truncate max-w-[140px]">{g.name}</span>
                      <span className="text-[10px] font-mono text-[#7E8B9E]">
                        ({validMembers.length})
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Search & bulk controls */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Поиск по нику или классу…"
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#0C0F14] border border-[#263141] rounded-md text-[#F1F5F9] placeholder-[#526075] focus:outline-none focus:border-[#D4A14A]"
              />
            </div>
            <div className="flex items-center gap-2 shrink-0 text-[11px]">
              <button
                type="button"
                onClick={selectAllVisible}
                className="text-[#E6B862] hover:underline"
              >
                Выбрать всех
              </button>
              <span className="text-[#3A4658]">·</span>
              <button
                type="button"
                onClick={clearAll}
                className="text-[#8C98AB] hover:text-[#E6E9EF]"
              >
                Очистить
              </button>
            </div>
          </div>

          {/* Character Checklist */}
          {filteredCharacters.length === 0 ? (
            <div className="bg-[#0C0F14] border border-dashed border-[#263141] rounded-md p-6 text-center text-xs text-[#7E8B9E]">
              {allCharacters.length === 0
                ? 'На этом сервере пока нет персонажей.'
                : 'Персонажи по этому запросу не найдены.'}
            </div>
          ) : (
            <div className="max-h-72 overflow-y-auto divide-y divide-[#1A2230] bg-[#0C0F14] border border-[#263141] rounded-md">
              {filteredCharacters.map((ch) => {
                const checked = selectedSet.has(ch.id);
                const wasTracked = initialSet.has(ch.id);
                const charGroups = groupsByCharId.get(ch.id) ?? [];
                return (
                  <label
                    key={ch.id}
                    className={`flex items-center justify-between gap-3 px-3 py-2.5 cursor-pointer transition-colors ${
                      checked ? 'bg-[#19202B]' : 'hover:bg-[#131922]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleChar(ch.id)}
                        className="accent-[#D4A14A] rounded cursor-pointer shrink-0"
                      />
                      <CharacterEmblem character={ch} size="sm" />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-[#F1F5F9] truncate">
                            {ch.name}
                          </span>
                          <span className="text-[10px] font-mono text-[#8C98AB]">
                            Ур. {ch.level}
                          </span>
                          {wasTracked && (
                            <span className="px-1.5 py-0.5 text-[9px] font-medium rounded bg-[#172420] border border-[#25453A] text-[#34D399]">
                              В трекере
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[#7E8B9E]">
                          <span className="truncate max-w-[180px]">
                            {ch.charClass || 'Класс не указан'}
                          </span>
                          {charGroups.map((g) => (
                            <span
                              key={g.id}
                              className="inline-flex items-center gap-1 px-1 py-0.5 rounded bg-[#131820] border border-[#243044] text-[#CBD5E1]"
                            >
                              <span
                                className="w-1.5 h-1.5 rounded-full"
                                style={{ backgroundColor: g.colorHex || '#D4A14A' }}
                              />
                              <span className="truncate max-w-[80px]">{g.name}</span>
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="text-right font-mono tabular-nums text-[10px] shrink-0">
                      <div className="text-[#E6B862]">
                        {formatCompactNumber(ch.tracker?.adena ?? 0)} ад.
                      </div>
                      <div className="text-[#7E8B9E]">
                        {formatExpPercent(ch.tracker?.expPercent ?? 0)} ·{' '}
                        <span className={chronicle === 'essence' ? 'text-[#7DD3FC]' : 'text-[#F3CA7A]'}>
                          {formatCompactNumber(ch.tracker?.coins ?? 0)} {coinShortLabel}
                        </span>
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#1E2633]">
            <span className="inline-flex items-center gap-1.5 text-xs text-[#9BA6B8]">
              <Users className="w-3.5 h-3.5 text-[#D4A14A]" />
              <span>
                Выбрано для этого ПК: <strong className="font-mono text-[#F1F5F9]">{selectedIds.length}</strong> из {allCharacters.length}
              </span>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs font-medium text-[#CBD5E1] bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] rounded-md transition-colors"
              >
                Отмена
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Сохранить ({selectedIds.length})</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
