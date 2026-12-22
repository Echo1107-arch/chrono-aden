import { Pencil, Plus, Trash2, Volume2, VolumeX } from 'lucide-react';
import { CharacterEmblem } from '../components/CharacterEmblem';
import { resolveSoundLabel } from '../lib/format';
import type { Character, CustomAudioMeta, TimerItem } from '../types';

interface CharactersViewProps {
  characters: Character[];
  timers: TimerItem[];
  customSounds: CustomAudioMeta[];
  onAddCharacter: () => void;
  onEditCharacter: (character: Character) => void;
  onDeleteCharacter: (charId: string) => void;
  onToggleMute: (charId: string) => void;
  onTestSound: (character: Character) => void;
  onVolumeChange: (charId: string, volume: number) => void;
}

export function CharactersView({
  characters,
  timers,
  customSounds,
  onAddCharacter,
  onEditCharacter,
  onDeleteCharacter,
  onToggleMute,
  onTestSound,
  onVolumeChange,
}: CharactersViewProps) {
  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <p className="text-sm text-[#9BA6B8] max-w-2xl">
          Настройте отдельный звуковой сигнал и громкость для каждого окна или твина. При срабатывании общего таймера можно проигрывать очередь сигналов всех активных персонажей.
        </p>
        <button
          type="button"
          onClick={onAddCharacter}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Добавить персонажа</span>
        </button>
      </div>

      {characters.length === 0 ? (
        <div className="border border-dashed border-[#2A3546] rounded-lg bg-[#131820]/60 p-10 text-center">
          <p className="text-sm text-[#CBD5E1]">Список персонажей пуст.</p>
          <p className="text-xs text-[#8C98AB] mt-1">
            Создайте профили ваших персонажей для раздельных звуков и фильтрации таймеров.
          </p>
          <button
            type="button"
            onClick={onAddCharacter}
            className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Добавить первого персонажа</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {characters.map((ch) => {
            const assignedTimers = timers.filter(
              (t) => t.scope === 'global' || t.characterIds.includes(ch.id),
            );
            const activeCount = assignedTimers.filter((t) => t.status === 'active').length;
            const soundLabel = resolveSoundLabel(ch.soundPreset, customSounds);

            return (
              <article
                key={ch.id}
                className="bg-[#131820] border border-[#232C3A] rounded-lg p-5 flex flex-col gap-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <CharacterEmblem character={ch} size="lg" />
                    <div className="min-w-0">
                      <h3 className="text-base font-display font-semibold text-[#F1F5F9] truncate">
                        {ch.name}
                      </h3>
                      <p className="text-xs text-[#8C98AB] truncate">
                        {ch.charClass || 'Класс не указан'}
                      </p>
                      <p className="text-xs text-[#6F7E94] mt-0.5 truncate">
                        {ch.server || 'Сервер'} · Ур. {ch.level}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onToggleMute(ch.id)}
                    className={`p-2 rounded-md border transition-colors shrink-0 ${
                      ch.muted
                        ? 'bg-[#2B171A] border-[#5B252B] text-[#F87171]'
                        : 'bg-[#172420] border-[#25453A] text-[#34D399]'
                    }`}
                    title={ch.muted ? 'Звук отключён — включить' : 'Звук включён — заглушить'}
                    aria-label={ch.muted ? 'Включить звук' : 'Отключить звук'}
                  >
                    {ch.muted ? (
                      <VolumeX className="w-4 h-4" />
                    ) : (
                      <Volume2 className="w-4 h-4" />
                    )}
                  </button>
                </div>

                {ch.notes && (
                  <p className="text-xs text-[#9BA6B8] leading-relaxed">{ch.notes}</p>
                )}

                <div className="pt-3 border-t border-[#1E2633] space-y-3">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#8C98AB]">Сигнал:</span>
                    <span className="text-[#E6E9EF] font-medium truncate">{soundLabel}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-[#8C98AB] whitespace-nowrap">Громкость</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={ch.volume}
                      onChange={(e) => onVolumeChange(ch.id, Number(e.target.value))}
                      className="flex-1 accent-[#D4A14A]"
                    />
                    <span className="text-xs font-mono tabular-nums text-[#E6E9EF] w-8 text-right">
                      {ch.volume}%
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-[#8C98AB]">
                    <span>Активных таймеров</span>
                    <span className="font-mono tabular-nums text-[#E6E9EF]">{activeCount}</span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-3 border-t border-[#1E2633]">
                  <button
                    type="button"
                    onClick={() => onTestSound(ch)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#1A212C] hover:bg-[#232D3C] border border-[#2C3748] text-[#E6E9EF] rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    <Volume2 className="w-3.5 h-3.5 text-[#D4A14A]" />
                    <span>Тест звука</span>
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onEditCharacter(ch)}
                      className="p-1.5 text-[#8C98AB] hover:text-[#F1F5F9] hover:bg-[#232D3C] rounded transition-colors"
                      title="Редактировать"
                      aria-label="Редактировать персонажа"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteCharacter(ch.id)}
                      className="p-1.5 text-[#8C98AB] hover:text-[#F87171] hover:bg-[#2A171B] rounded transition-colors"
                      title="Удалить"
                      aria-label="Удалить персонажа"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
