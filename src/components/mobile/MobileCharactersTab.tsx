import { useMemo, useState } from 'react';
import {
  Coins,
  Crown,
  FolderPlus,
  Pencil,
  Plus,
  Users,
} from 'lucide-react';
import { COIN_SHORT_LABELS } from '../../constants';
import {
  type BoostThresholds,
  formatCountdown,
  getBoostUrgency,
  getCharacterBoost,
} from '../../lib/format';
import { formatCompactNumber } from '../../lib/tracker';
import type { Character, CharacterGroup, ServerProfile } from '../../types';

interface MobileCharactersTabProps {
  nowMs: number;
  activeServer: ServerProfile;
  characters: Character[];
  groups: CharacterGroup[];
  boostThresholds: BoostThresholds;
  onAddCharacter: () => void;
  onEditCharacter: (char: Character) => void;
  onCreateGroup: () => void;
  onEditGroup: (group: CharacterGroup) => void;
}

export function MobileCharactersTab({
  nowMs,
  activeServer,
  characters,
  groups,
  boostThresholds,
  onAddCharacter,
  onEditCharacter,
  onCreateGroup,
  onEditGroup,
}: MobileCharactersTabProps) {
  const [selectedGroupId, setSelectedGroupId] = useState<string>('all');

  const chronicle = activeServer.chronicle ?? 'main';
  const coinLabel = COIN_SHORT_LABELS[chronicle];

  const groupCards = useMemo(() => {
    return groups.map((g) => {
      const idSet = new Set(g.characterIds);
      const members = characters.filter((c) => idSet.has(c.id));
      let adena = 0;
      let coins = 0;
      for (const m of members) {
        adena += m.tracker?.adena ?? 0;
        coins += m.tracker?.coins ?? 0;
      }
      return { group: g, count: members.length, adena, coins };
    });
  }, [groups, characters]);

  const activeGroup = useMemo(
    () =>
      selectedGroupId === 'all'
        ? null
        : groups.find((g) => g.id === selectedGroupId) ?? null,
    [groups, selectedGroupId],
  );

  const visibleCharacters = useMemo(() => {
    if (!activeGroup) return characters;
    const idSet = new Set(activeGroup.characterIds);
    return characters.filter((c) => idSet.has(c.id));
  }, [characters, activeGroup]);

  const totals = useMemo(() => {
    let adena = 0;
    let coins = 0;
    for (const c of visibleCharacters) {
      adena += c.tracker?.adena ?? 0;
      coins += c.tracker?.coins ?? 0;
    }
    return { adena, coins };
  }, [visibleCharacters]);

  return (
    <div className="space-y-4">
      {/* Top actions */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onAddCharacter}
          className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3.5 text-xs font-semibold text-[#111317] bg-[#D4A14A] active:bg-[#E2B361] rounded-xl transition-colors whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>Добавить персонажа</span>
        </button>
        <button
          type="button"
          onClick={onCreateGroup}
          className="min-h-[44px] px-3.5 inline-flex items-center justify-center gap-1.5 text-xs font-medium bg-[#131820] active:bg-[#1E2634] border border-[#242F40] text-[#E6E9EF] rounded-xl transition-colors whitespace-nowrap shrink-0"
        >
          <FolderPlus className="w-4 h-4 text-[#D4A14A]" />
          <span>Группа</span>
        </button>
      </div>

      {/* Horizontal groups strip with total resources */}
      {groupCards.length > 0 && (
        <div className="flex items-stretch gap-2 overflow-x-auto pb-1 -mx-4 px-4">
          <button
            type="button"
            onClick={() => setSelectedGroupId('all')}
            className={`min-h-[54px] px-3.5 py-2 rounded-xl border text-left transition-colors shrink-0 ${
              selectedGroupId === 'all'
                ? 'bg-[#1D2432] border-[#D4A14A]/50 text-[#F1F5F9]'
                : 'bg-[#131820] border-[#222B3A] text-[#9BA6B8]'
            }`}
          >
            <p className="text-xs font-semibold whitespace-nowrap">Все персонажи</p>
            <p className="text-[11px] font-mono tabular-nums text-[#7E8B9E] mt-0.5">
              {characters.length} перс.
            </p>
          </button>

          {groupCards.map(({ group, count, adena, coins }) => {
            const active = selectedGroupId === group.id;
            return (
              <div
                key={group.id}
                className={`min-h-[54px] px-3 py-2 rounded-xl border flex items-center gap-2 shrink-0 ${
                  active
                    ? 'bg-[#1D2432] border-[#D4A14A]/50'
                    : 'bg-[#131820] border-[#222B3A]'
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    setSelectedGroupId((prev) => (prev === group.id ? 'all' : group.id))
                  }
                  className="text-left min-w-0"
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
                <button
                  type="button"
                  onClick={() => onEditGroup(group)}
                  className="p-2 text-[#8C98AB] active:text-[#F1F5F9]"
                  aria-label={`Изменить группу ${group.name}`}
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Totals strip */}
      <div className="grid grid-cols-2 gap-3">
        <div className="bg-[#131820] border border-[#222B3A] rounded-2xl p-3.5">
          <div className="flex items-center justify-between text-xs text-[#8C98AB]">
            <span>Адена</span>
            <Coins className="w-3.5 h-3.5 text-[#D4A14A]" />
          </div>
          <p className="text-lg font-mono font-semibold tabular-nums text-[#F4D08A] mt-1">
            {formatCompactNumber(totals.adena)}
          </p>
        </div>
        <div className="bg-[#131820] border border-[#222B3A] rounded-2xl p-3.5">
          <div className="flex items-center justify-between text-xs text-[#8C98AB]">
            <span className="truncate">{coinLabel}</span>
            <Coins className="w-3.5 h-3.5 text-[#60A5FA]" />
          </div>
          <p className="text-lg font-mono font-semibold tabular-nums text-[#93C5FD] mt-1">
            {formatCompactNumber(totals.coins)}
          </p>
        </div>
      </div>

      {/* Character cards */}
      {visibleCharacters.length === 0 ? (
        <div className="bg-[#131820] border border-[#222B3A] rounded-2xl p-6 text-center space-y-2">
          <Users className="w-8 h-8 text-[#5E6A7D] mx-auto" />
          <p className="text-sm font-medium text-[#CBD5E1]">Персонажей пока нет</p>
          <p className="text-xs text-[#7E8B9E]">
            Добавьте персонажа вручную или войдите в «Облако» для синхронизации с ПК.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {visibleCharacters.map((ch) => {
            const paUrgency = getBoostUrgency(ch.premiumAccount, nowMs, boostThresholds);
            const paRem =
              ch.premiumAccount?.active && ch.premiumAccount.expiresAtMs != null
                ? ch.premiumAccount.expiresAtMs - nowMs
                : null;
            const serverBonuses = activeServer.bonusDefinitions ?? [];
            const activeBonuses = serverBonuses
              .map((def) => ({
                def,
                boost: getCharacterBoost(ch, def.id),
                urgency: getBoostUrgency(getCharacterBoost(ch, def.id), nowMs, boostThresholds),
              }))
              .filter((b) => b.boost?.active);

            const adena = ch.tracker?.adena ?? 0;
            const coins = ch.tracker?.coins ?? 0;
            const expPct = ch.tracker?.expPercent ?? 0;

            return (
              <article
                key={ch.id}
                onClick={() => onEditCharacter(ch)}
                className="bg-[#131820] border border-[#222B3A] active:border-[#D4A14A]/50 rounded-2xl p-4 space-y-3 transition-colors cursor-pointer"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className="w-10 h-10 rounded-xl flex items-center justify-center text-sm font-display font-bold text-[#0C0F14] shrink-0"
                      style={{ backgroundColor: ch.colorHex || '#D4A14A' }}
                    >
                      {ch.name.slice(0, 2).toUpperCase()}
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-[15px] font-semibold text-[#F1F5F9] truncate">
                        {ch.name}
                      </h3>
                      <p className="text-xs text-[#8C98AB] truncate">
                        Ур. {ch.level} · {ch.charClass || 'Класс не указан'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onEditCharacter(ch);
                    }}
                    className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center text-[#8C98AB] rounded-xl bg-[#1A212D] shrink-0"
                    aria-label={`Редактировать ${ch.name}`}
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                </div>

                {/* EXP + Resources row */}
                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#1C2432] text-xs">
                  <div>
                    <p className="text-[11px] text-[#7E8B9E]">Опыт</p>
                    <p className="font-mono tabular-nums text-[#E6E9EF] font-medium">
                      {expPct.toFixed(2)}%
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#7E8B9E]">Адена</p>
                    <p className="font-mono tabular-nums text-[#F4D08A] font-medium">
                      {formatCompactNumber(adena)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#7E8B9E] truncate">{coinLabel}</p>
                    <p className="font-mono tabular-nums text-[#93C5FD] font-medium">
                      {formatCompactNumber(coins)}
                    </p>
                  </div>
                </div>

                {/* PA & Bonuses status line */}
                {(ch.premiumAccount?.active || activeBonuses.length > 0) && (
                  <div className="pt-2 border-t border-[#1C2432] space-y-1 text-xs">
                    {ch.premiumAccount?.active && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[#CBD5E1]">
                          <Crown className="w-3.5 h-3.5 text-[#D4A14A]" />
                          <span>Премиум</span>
                        </span>
                        <span
                          className={`font-mono tabular-nums ${
                            paUrgency === 'expired' || paUrgency === 'critical'
                              ? 'text-[#F87171]'
                              : paUrgency === 'urgent' || paUrgency === 'warning'
                                ? 'text-[#E6B862]'
                                : 'text-[#6EE7B7]'
                          }`}
                        >
                          {paRem === null
                            ? 'Активен'
                            : paRem <= 0
                              ? 'Истёк'
                              : formatCountdown(paRem)}
                        </span>
                      </div>
                    )}
                    {activeBonuses.map(({ def, boost, urgency }) => {
                      const rem =
                        boost?.expiresAtMs != null ? boost.expiresAtMs - nowMs : null;
                      return (
                        <div
                          key={def.id}
                          className="flex items-center justify-between gap-2"
                        >
                          <span className="text-[#9BA6B8] truncate">{def.label}</span>
                          <span
                            className={`font-mono tabular-nums shrink-0 ${
                              urgency === 'expired' || urgency === 'critical'
                                ? 'text-[#F87171]'
                                : urgency === 'urgent' || urgency === 'warning'
                                  ? 'text-[#E6B862]'
                                  : 'text-[#CBD5E1]'
                            }`}
                          >
                            {rem === null
                              ? 'Активен'
                              : rem <= 0
                                ? 'Истёк'
                                : formatCountdown(rem)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
