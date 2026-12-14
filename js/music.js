// @ts-check
// Hintergrundmusik ganz ohne Dateien: ein leiser, langsam wechselnder
// Klangteppich (Akkorde) und vereinzelte Zupftöne aus einer Tonleiter.
// Drei Stimmungen: calm (Aufbau), war (Bedrohung: dunklere Akkorde und ein
// leiser Puls), final (letzte fünf Runden im Perfektionsmodus: Puls schneller).
// Lautstärke im Menü „Einstellungen“ (localStorage `pb_music`, 0 = aus).
import { audioBus, isMuted } from './sound.js';

const KEY = 'pb_music';
let level = 0.35;
try {
  const v = localStorage.getItem(KEY);
  if (v !== null) { const n = parseFloat(v); if (n >= 0 && n <= 1) level = n; }
} catch (e) { /* Standard */ }

/** @typedef {{ chords: number[][], chordLen: number, gap: [number, number], beat: number, scale: number[] }} Mood */
/** @type {Record<string, Mood>} */
const MOODS = {
  // Dm9 – B♭maj7 – Fmaj9 – C6/9: hell, offen, ruhig.
  calm: { chords: [[50, 57, 62, 65, 69], [46, 53, 58, 62, 65], [41, 53, 57, 60, 67], [48, 55, 60, 64, 69]], chordLen: 8, gap: [1.4, 3.4], beat: 0, scale: [62, 64, 65, 69, 72, 74, 76] },
  // Dm – B♭ – Am – Gm: dunkler, Puls in halben Takten.
  war: { chords: [[38, 50, 57, 62, 65], [34, 46, 53, 58, 62], [33, 45, 52, 57, 60], [31, 43, 50, 55, 58]], chordLen: 6, gap: [1, 2.6], beat: 0.8, scale: [62, 65, 67, 69, 72, 74] },
  final: { chords: [[38, 50, 57, 62, 65], [34, 46, 53, 58, 62], [36, 48, 55, 60, 64], [33, 45, 52, 57, 61]], chordLen: 4, gap: [0.6, 1.6], beat: 0.5, scale: [62, 64, 65, 69, 72, 74, 76] }
};

let bus = null;
let gain = null;
let echo = null;
let mood = 'calm';
let chordIx = 0;
let nextChord = 0;
let nextNote = 0;
let nextBeat = 0;
let timer = null;
let duckUntil = 0;

const freq = m => 440 * Math.pow(2, (m - 69) / 12);
const rand = (a, b) => a + Math.random() * (b - a);

function target() {
  return level * (performance.now() < duckUntil ? 0.12 : 1);
}

// Musikweg: eigene Lautstärke und ein leises Echo für die Zupftöne.
function connect() {
  const b = audioBus();
  if (!b) return null;
  if (!bus || bus.ctx !== b.ctx) {
    const c = b.ctx;
    gain = c.createGain();
    gain.gain.value = 0;
    gain.connect(b.out);
    echo = c.createDelay(1);
    echo.delayTime.value = 0.42;
    const fb = c.createGain();
    fb.gain.value = 0.32;
    const wet = c.createGain();
    wet.gain.value = 0.5;
    echo.connect(fb).connect(echo);
    echo.connect(wet).connect(gain);
    bus = b;
    nextChord = nextNote = nextBeat = c.currentTime + 0.2;
  }
  return bus;
}

function pad(c, t, notes, dur) {
  const filter = c.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = mood === 'calm' ? 1100 : 800;
  filter.connect(gain);
  const env = c.createGain();
  env.gain.setValueAtTime(0.0001, t);
  env.gain.exponentialRampToValueAtTime(0.05, t + 2.2);
  env.gain.setValueAtTime(0.05, t + dur - 0.5);
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur + 2.5);
  env.connect(filter);
  for (const m of notes) {
    for (const detune of [-6, 6]) {
      const o = c.createOscillator();
      o.type = detune < 0 ? 'triangle' : 'sine';
      o.frequency.value = freq(m);
      o.detune.value = detune;
      o.connect(env);
      o.start(t);
      o.stop(t + dur + 2.6);
    }
  }
}

function pluck(c, t, m) {
  const o = c.createOscillator();
  o.type = 'sine';
  o.frequency.value = freq(m);
  const o2 = c.createOscillator();
  o2.type = 'triangle';
  o2.frequency.value = freq(m + 12);
  const env = c.createGain();
  env.gain.setValueAtTime(0.0001, t);
  env.gain.exponentialRampToValueAtTime(0.07, t + 0.012);
  env.gain.exponentialRampToValueAtTime(0.0001, t + 1.8);
  const o2g = c.createGain();
  o2g.gain.value = 0.25;
  o.connect(env);
  o2.connect(o2g).connect(env);
  env.connect(gain);
  env.connect(echo);
  o.start(t); o2.start(t);
  o.stop(t + 1.9); o2.stop(t + 1.9);
}

function pulse(c, t) {
  const o = c.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(70, t);
  o.frequency.exponentialRampToValueAtTime(38, t + 0.22);
  const env = c.createGain();
  env.gain.setValueAtTime(0.0001, t);
  env.gain.exponentialRampToValueAtTime(0.13, t + 0.01);
  env.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
  o.connect(env).connect(gain);
  o.start(t);
  o.stop(t + 0.32);
}

function tick() {
  const off = level <= 0 || isMuted();
  if (off) {
    if (gain && bus) gain.gain.setTargetAtTime(0, bus.ctx.currentTime, 0.3);
    return;
  }
  const b = connect();
  if (!b || b.ctx.state !== 'running') return;
  const c = b.ctx;
  const now = c.currentTime;
  gain.gain.setTargetAtTime(target(), now, performance.now() < duckUntil ? 0.15 : 0.6);
  const ahead = now + 0.6;
  const md = MOODS[mood] || MOODS.calm;
  // Nach einer Pause (Tab im Hintergrund) nicht alles nachholen.
  if (nextChord < now - 1) nextChord = nextNote = nextBeat = now + 0.1;
  while (nextChord < ahead) {
    chordIx = (chordIx + 1) % md.chords.length;
    pad(c, nextChord, md.chords[chordIx], md.chordLen);
    nextChord += md.chordLen;
  }
  while (nextNote < ahead) {
    pluck(c, nextNote, md.scale[Math.floor(Math.random() * md.scale.length)]);
    nextNote += rand(md.gap[0], md.gap[1]);
  }
  if (md.beat) {
    if (nextBeat < now) nextBeat = now + 0.05;
    while (nextBeat < ahead) { pulse(c, nextBeat); nextBeat += md.beat; }
  } else nextBeat = now;
}

/** Musik starten (nach einer Nutzeraktion, sonst bleibt der Browser stumm). */
export function startMusic() {
  if (timer) return;
  timer = setInterval(() => { try { tick(); } catch (e) { /* Musik ist Beiwerk */ } }, 200);
}

/** @param {string} m calm, war oder final */
export function setMood(m) {
  if (MOODS[m]) mood = m;
}

export function getMood() {
  return mood;
}

/** Musik für einen Moment fast verstummen lassen (Stille vor dem Höhepunkt). */
export function duck(ms = 2500) {
  duckUntil = performance.now() + ms;
}

export function getMusic() {
  return level;
}

/** @param {number} v 0 (aus) bis 1 */
export function setMusic(v) {
  level = Math.max(0, Math.min(1, v));
  try { localStorage.setItem(KEY, String(level)); } catch (e) { /* egal */ }
}
