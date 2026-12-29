// Checks the string model without a browser: tuning, how slurs carry the ring, slide timing, decay, clipping.
// Usage: npx tsx scripts/sound-check.ts             all the checks
//        npx tsx scripts/sound-check.ts <folder> <demo 0-3>   writes that demo as a WAV file to listen to
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEMOS } from '../src/demos';
import { prepareSong } from '../src/engine/prepare';
import { findSlurs, slideSeconds } from '../src/engine/expression';
import { bodyImpulse, StringSet, type StringEvent } from '../src/audio/strings';
import type { Technique } from '../src/types';

const SR = 44100;
const dir = process.argv[2];
let failed = 0;
const check = (label: string, ok: boolean, detail: string) => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}  (${detail})`);
};

function render(events: StringEvent[], seconds: number) {
  const set = new StringSet(SR);
  set.push(events);
  const out = new Float32Array(Math.ceil(seconds * SR));
  for (let i = 0; i < out.length; i += 128) set.render(out.subarray(i, Math.min(out.length, i + 128)), i / SR);
  return out;
}
const rms = (x: Float32Array, a: number, b: number) => {
  let e = 0;
  const i0 = Math.round(a * SR), i1 = Math.round(b * SR);
  for (let i = i0; i < i1; i++) e += x[i] * x[i];
  return Math.sqrt(e / (i1 - i0));
};
const db = (v: number) => 20 * Math.log10(v + 1e-12);
/** Pitch near an expected frequency, by autocorrelation, in cents off it. */
function cents(x: Float32Array, at: number, midi: number, win = 0.12) {
  const f = 440 * 2 ** ((midi - 69) / 12);
  const i0 = Math.round(at * SR), n = Math.round(win * SR);
  const corr = (lag: number) => {
    let s = 0, a = 0, b = 0;
    for (let i = 0; i < n; i++) (s += x[i0 + i] * x[i0 + i + lag]), (a += x[i0 + i] ** 2), (b += x[i0 + i + lag] ** 2);
    return s / Math.sqrt(a * b + 1e-20);
  };
  const periods = Math.max(1, Math.round((0.02 * f)));
  const P = (SR / f) * periods;
  let best = 0, arg = 0;
  const span = Math.min(0.05, 0.4 / periods); // never as far as the neighbouring period
  for (let l = Math.floor(P * (1 - span)); l <= P * (1 + span); l++) { const c = corr(l); if (c > best) (best = c), (arg = l); }
  const y0 = corr(arg - 1), y2 = corr(arg + 1);
  const lag = arg + (0.5 * (y0 - y2)) / (y0 - 2 * best + y2);
  return 1200 * Math.log2(P / lag);
}
const note = (k: 'pluck' | 'hammer' | 'pull' | 'arrive', at: number, midi: number, from = 0, tech: Technique = 'none', bend = 0, dur = 1, s = 3) =>
  ({ k, at, s, id: at * 1000, midi, from, vel: 0.8, dur, tech, bend, fret: 5 }) as StringEvent;

// Tuning over the whole neck.
if (!dir) {
const off: [number, number][] = [];
for (let m = 40; m <= 84; m += 2) off.push([m, cents(render([note('pluck', 0, m)], 0.7), 0.25, m)]);
const worst = off.reduce((a, b) => (Math.abs(b[1]) > Math.abs(a[1]) ? b : a));
check('in tune from low E to fret 20', Math.abs(worst[1]) < 4, `worst ${worst[1].toFixed(1)} cents at MIDI ${worst[0]}`);
if (process.env.VERBOSE) console.log(off.map(([m, c]) => `${m}:${c.toFixed(1)}`).join(' '));

// Level: even across the neck, no runaway.
const levels = [40, 52, 64, 76, 84].map((m) => db(rms(render([note('pluck', 0, m)], 1), 0.02, 0.3)));
check('level is even across the neck', Math.max(...levels) - Math.min(...levels) < 14, levels.map((l) => l.toFixed(1)).join(' ') + ' dB');

// Slurs: the string never stops ringing, and the slurred note is softer than a picked one but clearly there.
for (const [k, a, b] of [['hammer', 60, 62], ['pull', 62, 60], ['pull', 64, 60]] as const) {
  const x = render([note('pluck', 0, a), note(k, 0.4, b, a)], 1.2);
  const before = db(rms(x, 0.34, 0.395)), at = Math.min(...[0.4, 0.405, 0.41, 0.42].map((t) => db(rms(x, t, t + 0.012)))), after = db(rms(x, 0.42, 0.5)), pick = db(rms(x, 0.02, 0.1));
  check(`${k} ${a}→${b}: no gap in the sound`, at > before - 7, `before ${before.toFixed(1)}, at the slur ${at.toFixed(1)} dB`);
  check(`${k} ${a}→${b}: softer than the pick, still clear`, after < pick - 1 && after > pick - 14, `${(after - pick).toFixed(1)} dB from picked`);
  const c = cents(x, 0.5, b);
  check(`${k} ${a}→${b}: lands in tune`, Math.abs(c) < 5, `${c.toFixed(1)} cents`);
}

// Slide: on the way before the beat, at pitch on the beat.
{
  const d = slideSeconds(4, 0.6);
  const x = render([note('pluck', 0, 57), { k: 'glide', at: 0.6 - d, s: 3, from: 57, to: 61, dur: d }, note('arrive', 0.6, 61, 57)], 1.4);
  const c = cents(x, 0.605, 61, 0.05);
  check('slide arrives at pitch on the beat', Math.abs(c) < 12, `${c.toFixed(1)} cents, takes ${(d * 1000).toFixed(0)} ms`);
  check('slide keeps ringing', db(rms(x, 0.62, 0.7)) > db(rms(x, 0.3, 0.4)) - 9, `${(db(rms(x, 0.62, 0.7)) - db(rms(x, 0.3, 0.4))).toFixed(1)} dB`);
}
// Bend reaches its pitch.
{
  const x = render([note('pluck', 0, 62, 0, 'bend', 2, 1.2)], 1.4);
  const c = cents(x, 0.45, 64);
  check('full bend reaches two semitones', Math.abs(c) < 6, `${c.toFixed(1)} cents`);
}
// A slur with nothing ringing is picked instead of being silent (after a seek or a loop).
check('slur from silence is still heard', db(rms(render([note('hammer', 0, 62, 60)], 0.4), 0.02, 0.2)) > -40, 'after a seek');
{
  const T = (m: number, s = 3) => { const x = render([note('pluck', 0, m, 0, 'none', 0, 9, s)], 4); const a = db(rms(x, 0.1, 0.2)), b = db(rms(x, 1.1, 1.2)); return 60 / Math.max(0.1, a - b); };
  const lo = T(40, 6), hi = T(76, 1);
  check('low strings ring longer than high ones', lo > hi && lo > 2 && hi > 0.7, `T60 ${lo.toFixed(1)} s and ${hi.toFixed(1)} s`);
}

}
function songEvents(i: number) {
  const song = prepareSong(DEMOS[i], 'x');
  const spb = 60 / song.tempo;
  const slurs = findSlurs(song);
  const on = new Set([...slurs.values()].map((s) => s.from.id));
  const ev: StringEvent[] = [];
  let id = 0;
  for (const n of song.notes) {
    const sl = slurs.get(n.id);
    const base = { at: n.start * spb, s: n.string, id: ++id, midi: n.midi, vel: 0.8, dur: n.duration * spb, tech: n.technique, bend: n.bend, fret: n.fret };
    ev.push(sl ? { ...base, k: sl.kind === 'slide' ? 'arrive' : sl.kind, from: sl.from.midi } : { ...base, k: 'pluck' });
    if (sl?.kind === 'slide') { const d = slideSeconds(n.fret - sl.from.fret, (n.start - sl.from.start) * spb); ev.push({ k: 'glide', at: n.start * spb - d, s: n.string, from: sl.from.midi, to: n.midi, dur: d }); }
    if (!on.has(n.id)) ev.push({ k: 'off', at: (n.start + n.duration) * spb + (n.fret ? 0.07 : 0.35), s: n.string, id, t60: n.fret ? 0.22 : 0.5 });
  }
  return { ev, seconds: Math.min(dir ? 14 : 24, song.length * spb + 1.5), slurs, title: song.title };
}
for (let i = 0; i < DEMOS.length; i++) {
  if (dir && Number(process.argv[3] ?? 0) !== i) continue;
  const { ev, seconds, slurs, title } = songEvents(i);
  const t0 = performance.now();
  const dry = render(ev, seconds);
  const cpu = (performance.now() - t0) / 10 / seconds;
  let peak = 0;
  for (const v of dry) peak = Math.max(peak, Math.abs(v));
  check(`${title}: stable`, Number.isFinite(peak) && peak < 6, `peak ${peak.toFixed(2)}, ${slurs.size} slurs, ${cpu.toFixed(1)}% of one core`);
  if (dir) {
    const ir = bodyImpulse(SR, 0);
    const wet = new Float32Array(dry.length);
    for (let n = 0; n < dry.length; n++) { const v = dry[n]; if (Math.abs(v) > 1e-6) for (let j = 0; j < 6000 && n + j < wet.length; j++) wet[n + j] += v * ir[j]; }
    let p = 0;
    for (const v of wet) p = Math.max(p, Math.abs(v));
    const b = Buffer.alloc(44 + wet.length * 2);
    b.write('RIFF', 0); b.writeUInt32LE(36 + wet.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
    b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(wet.length * 2, 40);
    wet.forEach((v, k) => b.writeInt16LE(Math.round((v / p) * 29000), 44 + k * 2));
    writeFileSync(join(dir, `${title.toLowerCase().replace(/[^a-z]+/g, '-')}.wav`), b);
    check(`${title}: does not clip`, p < 1.4, `peak ${p.toFixed(2)} before the compressor`);
  }
}
process.exit(failed ? 1 : 0);
