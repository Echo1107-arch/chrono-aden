import { useState } from 'react';
import { CREST_OPTIONS } from '../constants';
import type { Character } from '../types';

interface CharacterEmblemProps {
  character: Pick<Character, 'name' | 'colorHex' | 'crest'>;
  size?: 'xs' | 'sm' | 'md' | 'lg';
}

const SIZE_MAP = {
  xs: 'w-6 h-6 text-[10px] rounded',
  sm: 'w-8 h-8 text-xs rounded-md',
  md: 'w-11 h-11 text-sm rounded-lg',
  lg: 'w-14 h-14 text-base rounded-lg',
};

export function CharacterEmblem({ character, size = 'md' }: CharacterEmblemProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const crestOption = CREST_OPTIONS.find((c) => c.key === character.crest);
  const showImage = Boolean(crestOption?.imageSrc && !imgFailed && character.crest !== 'monogram');
  const initial = (character.name.trim()[0] || '?').toUpperCase();

  if (showImage && crestOption?.imageSrc) {
    return (
      <div
        className={`${SIZE_MAP[size]} shrink-0 overflow-hidden bg-[#1A212C] border border-[#2C3647] relative`}
        title={character.name}
      >
        <img
          src={crestOption.imageSrc}
          alt={character.name}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
        <span
          className="absolute bottom-0 inset-x-0 h-[2px]"
          style={{ backgroundColor: character.colorHex }}
          aria-hidden="true"
        />
      </div>
    );
  }

  return (
    <div
      className={`${SIZE_MAP[size]} shrink-0 flex items-center justify-center font-display font-bold border border-[#2C3647] bg-[#1A212C] select-none`}
      style={{
        color: character.colorHex,
        borderColor: `${character.colorHex}55`,
      }}
      title={character.name}
    >
      {initial}
    </div>
  );
}
