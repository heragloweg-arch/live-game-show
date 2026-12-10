export type SoundName = 'correct' | 'wrong' | 'tick' | 'finish' | 'click' | 'arena_forest' | 'arena_duel' | 'arena_league' | 'arena_room' | 'arena_host' | 'leaf_open' | 'leaf_finish' | 'forest_open' | 'forest_complete' | 'forest_timeout';

type AudioContextWithWebkit = typeof AudioContext & { new (contextOptions?: AudioContextOptions): AudioContext };

const STORAGE_KEY = 'qaddaha_sound_enabled';
let audioContext: AudioContext | null = null;
let masterGain: GainNode | null = null;
let unlockBound = false;

function isEnabled() {
  if (typeof window === 'undefined') return false;
  return window.localStorage.getItem(STORAGE_KEY) !== '0';
}

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  if (audioContext) return audioContext;
  const AudioContextCtor = window.AudioContext || (window as typeof window & { webkitAudioContext?: AudioContextWithWebkit }).webkitAudioContext;
  if (!AudioContextCtor) return null;
  try {
    audioContext = new AudioContextCtor();
    masterGain = audioContext.createGain();
    masterGain.gain.value = 0.82;
    masterGain.connect(audioContext.destination);
    if (!unlockBound) {
      unlockBound = true;
      const unlock = () => {
        if (audioContext?.state === 'suspended') void audioContext.resume();
      };
      ['pointerdown', 'keydown', 'touchstart'].forEach((eventName) => window.addEventListener(eventName, unlock, { once: true, passive: true }));
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && audioContext?.state === 'suspended') void audioContext.resume();
      });
    }
  } catch {
    audioContext = null;
    masterGain = null;
  }
  return audioContext;
}

export function setSoundEnabled(enabled: boolean) {
  if (typeof window !== 'undefined') window.localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0');
}

export function isSoundEnabled() {
  return isEnabled();
}

export function playSound(name: SoundName) {
  if (!isEnabled() || typeof window === 'undefined') return;
  try {
    const ctx = getAudioContext();
    const output = masterGain;
    if (!ctx || !output) return;
    if (ctx.state === 'suspended') void ctx.resume();
    const now = ctx.currentTime;
    const notes: Record<SoundName, { frequencies: number[]; duration: number; gain: number; spacing?: number }> = {
      click: { frequencies: [440], duration: 0.045, gain: 0.035 },
      arena_forest: { frequencies: [261.63, 392, 523.25], duration: 0.13, gain: 0.055, spacing: 0.045 },
      arena_duel: { frequencies: [329.63, 392, 659.25], duration: 0.12, gain: 0.055, spacing: 0.04 },
      arena_league: { frequencies: [293.66, 440, 587.33], duration: 0.14, gain: 0.06, spacing: 0.05 },
      arena_room: { frequencies: [220, 329.63, 440], duration: 0.14, gain: 0.055, spacing: 0.05 },
      arena_host: { frequencies: [349.23, 523.25, 698.46], duration: 0.14, gain: 0.06, spacing: 0.05 },
      tick: { frequencies: [640], duration: 0.06, gain: 0.025 },
      correct: { frequencies: [523.25, 659.25, 783.99], duration: 0.11, gain: 0.07 },
      wrong: { frequencies: [220, 164.81], duration: 0.14, gain: 0.055 },
      finish: { frequencies: [392, 523.25, 659.25, 783.99], duration: 0.16, gain: 0.08, spacing: 0.08 },
      leaf_open: { frequencies: [392, 523.25, 659.25], duration: 0.16, gain: 0.055 },
      leaf_finish: { frequencies: [523.25, 659.25, 783.99, 1046.5], duration: 0.22, gain: 0.075, spacing: 0.08 },
      forest_open: { frequencies: [293.66, 392, 493.88, 587.33], duration: 0.17, gain: 0.06 },
      forest_complete: { frequencies: [392, 493.88, 587.33, 783.99, 987.77], duration: 0.2, gain: 0.075, spacing: 0.08 },
      forest_timeout: { frequencies: [246.94, 196, 164.81], duration: 0.16, gain: 0.05 },
    };
    const note = notes[name];
    const spacing = note.spacing ?? 0.045;
    note.frequencies.forEach((frequency, index) => {
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = now + index * spacing;
      oscillator.type = name === 'wrong' || name.startsWith('leaf_') || name.startsWith('forest_') || name.startsWith('arena_') ? 'sine' : 'triangle';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(note.gain, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + note.duration);
      oscillator.connect(gain).connect(output);
      oscillator.start(start);
      oscillator.stop(start + note.duration + 0.02);
    });
  } catch {
    // الصوت تحسين اختياري ولا يجوز أن يؤثر على اللعب.
  }
}
