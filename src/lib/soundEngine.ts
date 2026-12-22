import type { BuiltInSoundId, CharacterSoundSetting } from '../types';
import { getCustomSoundBlob } from './customAudioDb';

let sharedCtx: AudioContext | null = null;
const objectUrlCache = new Map<string, string>();

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedCtx) {
    sharedCtx = new Ctx();
  }
  return sharedCtx;
}

export function getAudioContextState(): AudioContextState | 'unsupported' {
  const ctx = getAudioContext();
  if (!ctx) return 'unsupported';
  return ctx.state;
}

export async function unlockAudio(): Promise<boolean> {
  const ctx = getAudioContext();
  if (!ctx) return false;
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {
      return false;
    }
  }
  return ctx.state === 'running';
}

function playTone(
  ctx: AudioContext,
  master: GainNode,
  opts: {
    type: OscillatorType;
    freq: number;
    endFreq?: number;
    startOffset: number;
    duration: number;
    gain: number;
    attack?: number;
  },
) {
  const now = ctx.currentTime + opts.startOffset;
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = opts.type;
  osc.frequency.setValueAtTime(opts.freq, now);
  if (opts.endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(20, opts.endFreq),
      now + opts.duration,
    );
  }
  const attack = opts.attack ?? 0.015;
  env.gain.setValueAtTime(0.0001, now);
  env.gain.linearRampToValueAtTime(opts.gain, now + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration);

  osc.connect(env);
  env.connect(master);
  osc.start(now);
  osc.stop(now + opts.duration + 0.05);
}

function synthesizeBuiltIn(sound: BuiltInSoundId, volume01: number) {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  const master = ctx.createGain();
  master.gain.setValueAtTime(Math.max(0, Math.min(1, volume01)), ctx.currentTime);
  master.connect(ctx.destination);

  switch (sound) {
    case 'bell':
      playTone(ctx, master, {
        type: 'sine',
        freq: 587.33,
        startOffset: 0,
        duration: 1.7,
        gain: 0.45,
        attack: 0.008,
      });
      playTone(ctx, master, {
        type: 'triangle',
        freq: 1174.66,
        startOffset: 0,
        duration: 1.1,
        gain: 0.18,
        attack: 0.005,
      });
      playTone(ctx, master, {
        type: 'sine',
        freq: 1760,
        startOffset: 0,
        duration: 0.65,
        gain: 0.09,
        attack: 0.004,
      });
      break;

    case 'horn':
      playTone(ctx, master, {
        type: 'sawtooth',
        freq: 146.83,
        endFreq: 149,
        startOffset: 0,
        duration: 0.6,
        gain: 0.16,
        attack: 0.08,
      });
      playTone(ctx, master, {
        type: 'triangle',
        freq: 220,
        startOffset: 0.55,
        duration: 1.25,
        gain: 0.34,
        attack: 0.09,
      });
      playTone(ctx, master, {
        type: 'sawtooth',
        freq: 293.66,
        startOffset: 0.55,
        duration: 1.2,
        gain: 0.1,
        attack: 0.1,
      });
      break;

    case 'crystal':
      [783.99, 1046.5, 1318.51, 1567.98].forEach((freq, idx) => {
        playTone(ctx, master, {
          type: 'sine',
          freq,
          startOffset: idx * 0.09,
          duration: 0.85,
          gain: 0.22 - idx * 0.025,
          attack: 0.01,
        });
      });
      break;

    case 'chime':
      [523.25, 659.25, 783.99].forEach((freq, idx) => {
        playTone(ctx, master, {
          type: 'sine',
          freq,
          startOffset: idx * 0.14,
          duration: 0.65,
          gain: 0.28,
          attack: 0.012,
        });
      });
      break;

    case 'pulse':
      [0, 0.22, 0.44].forEach((offset, idx) => {
        playTone(ctx, master, {
          type: 'triangle',
          freq: idx === 2 ? 987.77 : 783.99,
          startOffset: offset,
          duration: 0.18,
          gain: 0.34,
          attack: 0.008,
        });
      });
      break;

    case 'alarm':
      [0, 0.28, 0.56, 0.84].forEach((offset, idx) => {
        playTone(ctx, master, {
          type: 'square',
          freq: idx % 2 === 0 ? 880 : 659.25,
          startOffset: offset,
          duration: 0.2,
          gain: 0.16,
          attack: 0.01,
        });
      });
      break;

    case 'harp':
      [392.0, 493.88, 587.33, 783.99, 987.77].forEach((freq, idx) => {
        playTone(ctx, master, {
          type: 'triangle',
          freq,
          startOffset: idx * 0.11,
          duration: 0.9,
          gain: 0.22,
          attack: 0.012,
        });
      });
      break;

    case 'gong':
      playTone(ctx, master, {
        type: 'sine',
        freq: 98,
        endFreq: 92,
        startOffset: 0,
        duration: 2.1,
        gain: 0.5,
        attack: 0.02,
      });
      playTone(ctx, master, {
        type: 'triangle',
        freq: 196,
        endFreq: 189,
        startOffset: 0,
        duration: 1.5,
        gain: 0.2,
        attack: 0.015,
      });
      playTone(ctx, master, {
        type: 'sine',
        freq: 293.66,
        startOffset: 0,
        duration: 1.0,
        gain: 0.08,
        attack: 0.02,
      });
      break;
  }
}

export async function playSound(
  sound: CharacterSoundSetting,
  volumePercent: number,
  fallbackSound: BuiltInSoundId = 'chime',
): Promise<boolean> {
  const volume01 = Math.max(0, Math.min(1, volumePercent / 100));
  if (volume01 <= 0.001) return false;

  if (sound.startsWith('custom:')) {
    const id = sound.slice(7);
    let url = objectUrlCache.get(id);
    if (!url) {
      const blob = await getCustomSoundBlob(id);
      if (blob) {
        url = URL.createObjectURL(blob);
        objectUrlCache.set(id, url);
      }
    }
    if (url) {
      try {
        const audio = new Audio(url);
        audio.volume = volume01;
        await audio.play();
        return true;
      } catch {
        synthesizeBuiltIn(fallbackSound, volume01);
        return false;
      }
    }
    synthesizeBuiltIn(fallbackSound, volume01);
    return true;
  }

  synthesizeBuiltIn(sound as BuiltInSoundId, volume01);
  return true;
}

export async function playSoundSequence(
  items: { sound: CharacterSoundSetting; volumePercent: number }[],
  fallbackSound: BuiltInSoundId = 'chime',
): Promise<void> {
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    await playSound(item.sound, item.volumePercent, fallbackSound);
    if (i < items.length - 1) {
      await new Promise((r) => window.setTimeout(r, 750));
    }
  }
}

export function revokeCachedCustomAudio(id: string) {
  const existing = objectUrlCache.get(id);
  if (existing) {
    URL.revokeObjectURL(existing);
    objectUrlCache.delete(id);
  }
}
