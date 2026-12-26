import { onSettings, type Settings, settings } from './settings.ts';

/**
 * Sound effects and music, all synthesised with WebAudio: no sound files. The context starts on
 * the first tap or key press (browsers block audio before that). Automated browsers (the e2e
 * tests) stay silent unless the URL has ?sound=1.
 */

export type Sfx =
  | 'click'
  | 'select'
  | 'move'
  | 'melee'
  | 'ranged'
  | 'magic'
  | 'siege'
  | 'hit'
  | 'death'
  | 'build'
  | 'built'
  | 'train'
  | 'spawn'
  | 'harvest'
  | 'demon'
  | 'gate'
  | 'overrun'
  | 'turn'
  | 'win'
  | 'error'
  | 'heal'
  | 'splash';

export type Mood = 'menu' | 'overworld' | 'hell' | 'off';

const enabled = (): boolean => {
  const q = new URLSearchParams(location.search).get('sound');
  if (q === '0') return false;
  if (q === '1') return true;
  return !navigator.webdriver;
};

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let musicBus: GainNode | null = null;
let sfxBus: GainNode | null = null;
let noise: AudioBuffer | null = null;
let mood: Mood = 'off';
let wanted: Mood = 'off';
let musicTimer: ReturnType<typeof setInterval> | null = null;
let nextBeat = 0;
let beat = 0;

function applyVolumes(s: Settings) {
  if (!ctx || !master || !musicBus || !sfxBus) return;
  const t = ctx.currentTime;
  master.gain.setTargetAtTime(s.muted ? 0 : s.master, t, 0.05);
  musicBus.gain.setTargetAtTime(s.music * 0.5, t, 0.2);
  sfxBus.gain.setTargetAtTime(s.sfx, t, 0.05);
}

function start(): void {
  if (ctx || !enabled()) return;
  const AC =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.connect(ctx.destination);
  musicBus = ctx.createGain();
  musicBus.connect(master);
  sfxBus = ctx.createGain();
  sfxBus.connect(master);
  // A second of white noise for hits, crackles and wind.
  noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  applyVolumes(settings());
  setMood(wanted);
}

/** Wire up: start audio on the first gesture, and follow the settings. */
export function initAudio(): void {
  const kick = () => {
    start();
    void ctx?.resume();
  };
  window.addEventListener('pointerdown', kick, { capture: true });
  window.addEventListener('keydown', kick, { capture: true });
  onSettings(applyVolumes);
  // Every button gives a soft click.
  document.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement | null)?.closest('button');
    if (b && !b.disabled) play('click');
  });
}

// ── Building blocks ──

type Tone = {
  type?: OscillatorType;
  freq: number;
  /** Glide to this frequency over the note. */
  to?: number;
  dur: number;
  vol?: number;
  attack?: number;
  at?: number;
  bus?: 'sfx' | 'music';
  filter?: number;
};

function tone(o: Tone): void {
  if (!ctx || !sfxBus || !musicBus) return;
  const t0 = ctx.currentTime + (o.at ?? 0);
  const osc = ctx.createOscillator();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(o.freq, t0);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.to), t0 + o.dur);
  const g = ctx.createGain();
  const a = o.attack ?? 0.005;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(o.vol ?? 0.3, t0 + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
  let node: AudioNode = osc;
  if (o.filter) {
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = o.filter;
    osc.connect(f);
    node = f;
  }
  node.connect(g);
  g.connect(o.bus === 'music' ? musicBus : sfxBus);
  osc.start(t0);
  osc.stop(t0 + o.dur + 0.05);
}

function hiss(o: {
  dur: number;
  vol?: number;
  from?: number;
  to?: number;
  at?: number;
  type?: BiquadFilterType;
}) {
  if (!ctx || !sfxBus || !noise) return;
  const t0 = ctx.currentTime + (o.at ?? 0);
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const f = ctx.createBiquadFilter();
  f.type = o.type ?? 'bandpass';
  f.frequency.setValueAtTime(o.from ?? 1200, t0);
  if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t0 + o.dur);
  f.Q.value = 0.8;
  const g = ctx.createGain();
  g.gain.setValueAtTime(o.vol ?? 0.3, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
  src.connect(f);
  f.connect(g);
  g.connect(sfxBus);
  src.start(t0);
  src.stop(t0 + o.dur + 0.05);
}

// ── Sound effects ──

const RECIPES: Record<Sfx, (at: number) => void> = {
  click: (at) => tone({ type: 'triangle', freq: 880, to: 660, dur: 0.05, vol: 0.08, at }),
  select: (at) => tone({ type: 'triangle', freq: 520, to: 780, dur: 0.09, vol: 0.12, at }),
  move: (at) => hiss({ dur: 0.25, vol: 0.12, from: 500, to: 300, at, type: 'lowpass' }),
  melee: (at) => {
    hiss({ dur: 0.12, vol: 0.35, from: 3000, to: 900, at });
    tone({ type: 'square', freq: 180, to: 90, dur: 0.12, vol: 0.12, at, filter: 1200 });
  },
  ranged: (at) => {
    hiss({ dur: 0.22, vol: 0.18, from: 4000, to: 1500, at, type: 'highpass' });
    tone({ type: 'triangle', freq: 1400, to: 600, dur: 0.18, vol: 0.06, at });
  },
  magic: (at) => {
    tone({ type: 'sine', freq: 660, to: 1320, dur: 0.3, vol: 0.12, at });
    tone({ type: 'sine', freq: 990, to: 1980, dur: 0.3, vol: 0.08, at: at + 0.04 });
  },
  siege: (at) => {
    tone({ type: 'sine', freq: 90, to: 40, dur: 0.5, vol: 0.4, at });
    hiss({ dur: 0.4, vol: 0.3, from: 800, to: 150, at: at + 0.05, type: 'lowpass' });
  },
  hit: (at) => tone({ type: 'square', freq: 220, to: 110, dur: 0.08, vol: 0.1, at, filter: 900 }),
  splash: (at) => hiss({ dur: 0.35, vol: 0.2, from: 1800, to: 400, at }),
  death: (at) => {
    tone({ type: 'sawtooth', freq: 300, to: 60, dur: 0.5, vol: 0.12, at, filter: 800 });
    hiss({ dur: 0.3, vol: 0.12, from: 600, to: 200, at, type: 'lowpass' });
  },
  build: (at) => {
    for (let i = 0; i < 3; i++)
      tone({ type: 'square', freq: 320, to: 260, dur: 0.06, vol: 0.1, at: at + i * 0.12, filter: 1500 });
  },
  built: (at) => {
    tone({ type: 'triangle', freq: 392, dur: 0.18, vol: 0.14, at });
    tone({ type: 'triangle', freq: 523, dur: 0.3, vol: 0.14, at: at + 0.12 });
  },
  train: (at) => {
    tone({ type: 'triangle', freq: 440, dur: 0.1, vol: 0.12, at });
    tone({ type: 'triangle', freq: 660, dur: 0.16, vol: 0.12, at: at + 0.08 });
  },
  heal: (at) => {
    for (let i = 0; i < 3; i++)
      tone({ type: 'sine', freq: 660 + i * 220, dur: 0.25, vol: 0.08, at: at + i * 0.07 });
  },
  spawn: (at) => {
    tone({ type: 'sine', freq: 140, to: 280, dur: 0.35, vol: 0.18, at });
    hiss({ dur: 0.3, vol: 0.1, from: 300, to: 1200, at, type: 'bandpass' });
  },
  harvest: (at) => {
    tone({ type: 'sine', freq: 1046, dur: 0.12, vol: 0.1, at });
    tone({ type: 'sine', freq: 1568, dur: 0.2, vol: 0.08, at: at + 0.06 });
  },
  demon: (at) => {
    tone({ type: 'sawtooth', freq: 70, to: 45, dur: 0.9, vol: 0.25, at, attack: 0.08, filter: 400 });
    tone({ type: 'sawtooth', freq: 73, to: 47, dur: 0.9, vol: 0.2, at, attack: 0.1, filter: 380 });
    hiss({ dur: 0.8, vol: 0.12, from: 400, to: 120, at, type: 'lowpass' });
  },
  gate: (at) => {
    tone({ type: 'square', freq: 110, to: 80, dur: 0.25, vol: 0.18, at, filter: 600 });
    hiss({ dur: 0.2, vol: 0.2, from: 900, to: 300, at, type: 'lowpass' });
  },
  overrun: (at) => {
    RECIPES.demon(at);
    for (let i = 0; i < 4; i++)
      tone({ type: 'sine', freq: 880 + i * 220, dur: 0.2, vol: 0.08, at: at + 0.4 + i * 0.06 });
  },
  turn: (at) => {
    tone({ type: 'triangle', freq: 523, dur: 0.12, vol: 0.1, at });
    tone({ type: 'triangle', freq: 784, dur: 0.22, vol: 0.1, at: at + 0.1 });
  },
  win: (at) => {
    [523, 659, 784, 1046].forEach((f, i) =>
      tone({ type: 'triangle', freq: f, dur: 0.45, vol: 0.14, at: at + i * 0.14 }),
    );
  },
  error: (at) => tone({ type: 'square', freq: 160, to: 120, dur: 0.14, vol: 0.08, at, filter: 700 }),
};

/** Play a sound effect, optionally a little later (to stagger a burst of events). */
export function play(name: Sfx, delay = 0): void {
  if (!ctx || settings().muted || settings().sfx <= 0) return;
  RECIPES[name](Math.max(0, delay));
}

/**
 * Play a burst of effects in order, spaced out so they don't pile up, and with repeats of the
 * same sound capped (ten units moving at once is one footstep, not ten).
 */
export function playAll(names: (Sfx | null)[], gap = 0.09): void {
  const seen = new Map<Sfx, number>();
  let i = 0;
  for (const n of names) {
    if (!n) continue;
    const k = seen.get(n) ?? 0;
    if (k >= 2) continue;
    seen.set(n, k + 1);
    play(n, Math.min(i * gap, 1.2));
    i++;
  }
}

// ── Music ──
// A slow generative loop per mood: a pad chord that changes every two bars and a sparse
// melody picked from the mood's scale. Scheduled a little ahead on the audio clock.

type Theme = {
  bpm: number;
  chords: number[][];
  scale: number[];
  pad: OscillatorType;
  lead: OscillatorType;
  pulse?: boolean;
};
const THEMES: Record<Exclude<Mood, 'off'>, Theme> = {
  // D dorian, warm and open.
  overworld: {
    bpm: 76,
    chords: [
      [146.8, 220, 293.7],
      [130.8, 196, 261.6],
      [174.6, 220, 261.6],
      [146.8, 196, 246.9],
    ],
    scale: [293.7, 329.6, 349.2, 392, 440, 493.9, 523.3, 587.3],
    pad: 'triangle',
    lead: 'sine',
  },
  // E phrygian over a low drone, with a heartbeat.
  hell: {
    bpm: 60,
    chords: [
      [82.4, 123.5, 164.8],
      [87.3, 130.8, 174.6],
      [82.4, 123.5, 155.6],
      [77.8, 116.5, 155.6],
    ],
    scale: [164.8, 174.6, 196, 220, 246.9, 261.6, 293.7],
    pad: 'sawtooth',
    lead: 'triangle',
    pulse: true,
  },
  menu: {
    bpm: 66,
    chords: [
      [130.8, 196, 329.6],
      [110, 164.8, 261.6],
      [116.5, 174.6, 293.7],
      [98, 146.8, 246.9],
    ],
    scale: [261.6, 293.7, 329.6, 392, 440, 523.3],
    pad: 'triangle',
    lead: 'sine',
  },
};

function scheduleMusic() {
  if (!ctx || mood === 'off') return;
  const th = THEMES[mood];
  const spb = 60 / th.bpm;
  while (nextBeat < ctx.currentTime + 0.4) {
    const at = nextBeat - ctx.currentTime;
    const bar = Math.floor(beat / 4);
    if (beat % 8 === 0) {
      const chord = th.chords[Math.floor(bar / 2) % th.chords.length]!;
      for (const f of chord)
        tone({
          type: th.pad,
          freq: f,
          dur: spb * 8.5,
          vol: 0.05,
          attack: spb * 1.5,
          at,
          bus: 'music',
          filter: mood === 'hell' ? 500 : 1400,
        });
    }
    if (th.pulse && beat % 2 === 0) {
      tone({ type: 'sine', freq: 55, to: 40, dur: 0.25, vol: 0.18, at, bus: 'music' });
      tone({ type: 'sine', freq: 55, to: 40, dur: 0.2, vol: 0.12, at: at + 0.22, bus: 'music' });
    }
    // A sparse melody: a note on some beats, never two leaps in a row.
    if (Math.random() < (mood === 'hell' ? 0.25 : 0.4)) {
      const f = th.scale[Math.floor(Math.random() * th.scale.length)]!;
      tone({
        type: th.lead,
        freq: f,
        dur: spb * (Math.random() < 0.3 ? 2 : 1.2),
        vol: 0.045,
        attack: 0.04,
        at,
        bus: 'music',
        filter: 2500,
      });
    }
    nextBeat += spb;
    beat++;
  }
}

/** Change the music to suit what's on screen (a slow crossfade: the old notes ring out). */
export function setMood(m: Mood): void {
  wanted = m;
  if (!ctx || m === mood) return;
  mood = m;
  beat = 0;
  nextBeat = ctx.currentTime + 0.1;
  if (musicTimer) clearInterval(musicTimer);
  musicTimer = m === 'off' ? null : setInterval(scheduleMusic, 120);
}
