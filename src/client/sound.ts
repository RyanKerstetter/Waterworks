// Small synthesized sound effects (no audio files needed).

let ctx: AudioContext | null = null;
let unlocked = false;
let muted = localStorage.getItem('waterworks.muted') === '1';

export const isMuted = () => muted;

export function toggleMute(): boolean {
  muted = !muted;
  localStorage.setItem('waterworks.muted', muted ? '1' : '0');
  return muted;
}

function audio(): AudioContext | null {
  if (!unlocked) return null;
  try {
    if (!ctx) ctx = new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** Browsers only allow audio after a user gesture. */
export function unlockAudio() {
  const go = () => {
    unlocked = true;
    audio();
    window.removeEventListener('pointerdown', go);
    window.removeEventListener('keydown', go);
  };
  window.addEventListener('pointerdown', go);
  window.addEventListener('keydown', go);
}

function tone(freq: number, dur: number, type: OscillatorType, gain: number, slideTo?: number, delay = 0) {
  if (muted) return;
  const a = audio();
  if (!a) return;
  const t0 = a.currentTime + delay;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(a.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.05);
}

export const sfx = {
  drip: () => tone(1500, 0.16, 'sine', 0.16, 420),
  clank: () => {
    tone(196, 0.14, 'square', 0.05);
    tone(311, 0.1, 'square', 0.035, undefined, 0.012);
  },
  tick: () => tone(900, 0.04, 'triangle', 0.05),
  leak: () => {
    tone(1200, 0.4, 'sawtooth', 0.035, 180);
    tone(700, 0.3, 'sine', 0.06, 1400, 0.05);
  },
  wrench: () => {
    tone(420, 0.08, 'square', 0.05);
    tone(520, 0.08, 'square', 0.05, undefined, 0.09);
    tone(640, 0.12, 'square', 0.05, undefined, 0.18);
  },
  turn: () => {
    tone(660, 0.12, 'triangle', 0.12);
    tone(990, 0.18, 'triangle', 0.1, undefined, 0.1);
  },
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.28, 'triangle', 0.12, undefined, i * 0.12)),
  error: () => tone(170, 0.18, 'square', 0.05),
  chat: () => tone(1250, 0.07, 'sine', 0.05),
};
