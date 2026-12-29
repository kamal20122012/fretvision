// Six steel strings as digital waveguides. A string is one continuous vibration: picking adds energy, and hammer-ons,
// pull-offs and slides change the length of the string while it keeps ringing. No browser APIs here, so the worklet
// (strings.worklet.ts) and the terminal check (scripts/sound-check.ts) run exactly the same code.
import type { Technique } from '../types';
import { bendCurve, smooth } from '../engine/expression';

export type StringEvent =
  | { k: 'pluck'; at: number; s: number; id: number; midi: number; vel: number; dur: number; tech: Technique; bend: number; fret: number }
  /** The string changes length without being picked (`from` = the pitch it was sounding). */
  | { k: 'hammer' | 'pull' | 'arrive'; at: number; s: number; id: number; midi: number; from: number; vel: number; dur: number; tech: Technique; bend: number; fret: number }
  | { k: 'glide'; at: number; s: number; from: number; to: number; dur: number }
  /** The song's open strings, low E first: they ring along with whatever is played. */
  | { k: 'open'; at: number; midi: number[] }
  | { k: 'off'; at: number; s: number; id: number; t60: number };

const SIZE = 4096;
const MASK = SIZE - 1;
const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

/** Decay times (seconds to −60 dB) of a steel string's fundamental and of its partials around 3 kHz. */
const decayLow = (f: number) => 5.4 * Math.pow(82 / f, 0.45);
const decayHigh = (f: number) => 1.15 * Math.pow(82 / f, 0.15);

/** One polarisation of the string: delay line + one-pole loss, tuned for the filter's own delay. */
class Loop {
  buf = new Float32Array(SIZE);
  w = 0;
  lp = 0;
  a = 0;
  g = 0;
  delay = 100;
  old = 100;
  xf = 1; // crossfade from the old length to the new one
  constructor(private sr: number, private detune: number, private sustain: number) {}

  tune(f: number, t60: number, t60hi: number, jump: number) {
    const sr = this.sr;
    const f0 = f * this.detune;
    const w0 = (2 * Math.PI * f0) / sr;
    const w1 = (2 * Math.PI * Math.max(3000, f0 * 2.5)) / sr;
    const g0 = Math.pow(10, -3 / (t60 * this.sustain * f0));
    const g1 = Math.min(g0, Math.pow(10, -3 / (Math.min(t60hi, t60) * f0)));
    const mag = (a: number, w: number) => (1 - a) / Math.sqrt(1 - 2 * a * Math.cos(w) + a * a);
    let lo = 0;
    let hi = 0.97;
    for (let i = 0; i < 18; i++) {
      const m = (lo + hi) / 2;
      if (mag(m, w1) / mag(m, w0) > g1 / g0) lo = m;
      else hi = m;
    }
    this.a = lo;
    this.g = Math.min(0.99999, g0 / mag(lo, w0));
    const phase = Math.atan2(lo * Math.sin(w0), 1 - lo * Math.cos(w0)) / w0;
    const d = Math.max(4, sr / f0 - phase);
    if (jump > 0) {
      this.old = this.xf < 1 ? this.old + (this.delay - this.old) * this.xf : this.delay;
      this.xf = 0;
      this.xfStep = 1 / (jump * sr);
    }
    this.delay = d;
  }
  xfStep = 1;

  private read(d: number) {
    // Third-order Lagrange interpolation between samples.
    const i = Math.floor(d) - 1;
    const x = d - i;
    const p = this.w - i;
    const b = this.buf;
    const y0 = b[p & MASK], y1 = b[(p - 1) & MASK], y2 = b[(p - 2) & MASK], y3 = b[(p - 3) & MASK];
    const x1 = x - 1, x2 = x - 2, x3 = x - 3;
    return (-x1 * x2 * x3 * y0) / 6 + (x * x2 * x3 * y1) / 2 - (x * x1 * x3 * y2) / 2 + (x * x1 * x2 * y3) / 6;
  }

  tick(input: number, keep: number) {
    let x = this.read(this.delay);
    if (this.xf < 1) {
      x = this.read(this.old) * (1 - this.xf) + x * this.xf;
      this.xf += this.xfStep;
    }
    this.lp += (1 - this.a) * (x - this.lp);
    const y = this.lp * this.g;
    this.buf[this.w & MASK] = y * keep + input;
    this.w = (this.w + 1) & MASK;
    return y;
  }
}

const CTRL = 16; // samples between pitch updates

export class GuitarString {
  private a: Loop;
  private b: Loop;
  private t = 0; // samples since the note began
  private midi = 60;
  private bend = 0;
  private hard = 0; // how hard it was picked: a hard-picked string starts a few cents sharp and settles
  private dur = 1;
  private tech: Technique = 'none';
  private glide: { from: number; to: number; t: number; len: number } | null = null;
  private low = 1; // decay times now, seconds
  private high = 1;
  private cur = 0; // pitch the loops are tuned to
  private env = 0;
  private silent = true;
  id = 0;
  // Excitation being fed in: one period of the pulse a released string sends to the bridge.
  private exN = 0;
  private exI = 0;
  private exSplit = 0;
  private exAmp = 0;
  private exCut = 0.5;
  private exLp = 0;
  private exLp2 = 0;
  private keep = 1;
  private noise = 0;
  private noiseK = 0;
  private hp = 0;
  private seed: number;

  constructor(private sr: number, private s: number) {
    this.a = new Loop(sr, 1, 1);
    this.b = new Loop(sr, 1.00035, 1.5);
    this.seed = 1234 + s * 777;
  }

  private rnd() {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 2147483648 - 1;
  }

  private setPitch(midi: number, jump = 0) {
    this.cur = midi;
    const f = hz(midi);
    this.a.tune(f, this.low, this.high, jump);
    this.b.tune(f, this.low, this.high, jump);
  }

  /** `where`: the point along the string that is displaced, 0..0.5. `cut`: how sharp the pulse is, Hz. */
  private excite(amp: number, where: number, cut: number, keep: number) {
    this.exN = Math.round(this.sr / hz(this.cur));
    this.exI = 0;
    this.exSplit = Math.max(2, Math.round(this.exN * where));
    this.exAmp = amp * Math.pow(hz(this.cur) / 147, 0.28); // thin strings carry less energy: keep the top audible
    this.exCut = 1 - Math.exp((-2 * Math.PI * cut) / this.sr);
    this.keep = keep;
    this.silent = false;
  }

  /** Whether the string is being played, rather than free to ring along. */
  get busy() {
    return !this.silent && this.env > 0.0015;
  }

  handle(e: Exclude<StringEvent, { k: 'open' }>) {
    if (e.k === 'off') {
      if (e.id !== this.id) return; // the string has moved on to another note
      this.low = e.t60;
      this.high = e.t60 * 0.6;
      this.setPitch(this.cur);
      return;
    }
    if (e.k === 'glide') {
      if (!this.silent) this.glide = { from: e.from, to: e.to, t: 0, len: Math.max(1, e.dur * this.sr) };
      return;
    }
    const ringing = !this.silent && this.env > 0.004;
    this.id = e.id;
    this.t = 0;
    this.midi = e.midi;
    this.bend = e.bend;
    this.tech = e.tech;
    this.dur = e.dur;
    this.glide = null;
    this.hard = e.k === 'pluck' ? e.vel : 0;
    const f = hz(e.midi);
    this.low = decayLow(f);
    this.high = decayHigh(f) * (this.s >= 4 && e.fret > 0 ? 0.75 : 1); // fretted wound strings are duller
    const wander = 1 + 0.06 * this.rnd();

    if (e.k === 'pluck' || !ringing) {
      const soft = e.k !== 'pluck' ? 0.7 : 1;
      let where = 0.17 * wander;
      let cut = (2600 + 3200 * e.vel) * wander * soft;
      let amp = e.vel * soft;
      if (e.tech === 'palm_mute') (this.low = 0.42), (this.high = 0.09), (cut = 1500), (where = 0.09), (amp *= 1.25);
      if (e.tech === 'dead_note') (this.low = 0.07), (this.high = 0.04), (cut = 2200), (amp *= 0.8);
      if (e.tech === 'harmonic') (this.low *= 1.15), (this.high *= 0.5), (cut = 1300), (where = 0.4), (amp *= 0.6);
      this.setPitch(e.midi + e.bend * bendCurve(e.tech, 0, e.dur), 0.002);
      this.excite(amp, where, cut, 0.12);
      this.noise = 0.05 * e.vel; // the pick scraping off the string
      this.noiseK = Math.exp(-1 / (0.0028 * this.sr));
      return;
    }
    if (e.k === 'hammer') {
      // The fingertip lands on the fret: the ringing string is shorter from now on, plus a round tap.
      this.setPitch(e.midi, 0.003);
      this.excite(0.5 * e.vel, 0.26, 1500 * wander, 0.86);
      this.noise = 0.012;
      this.noiseK = Math.exp(-1 / (0.004 * this.sr));
    } else if (e.k === 'pull') {
      // The finger flicks off sideways: it plucks the string where it was fretted.
      const where = Math.min(0.4, Math.max(0.06, 1 - Math.pow(2, -Math.abs(e.from - e.midi) / 12)));
      this.setPitch(e.midi, 0.003);
      this.excite(0.62 * e.vel, where, 2300 * wander, 0.7);
      this.noise = 0.018;
      this.noiseK = Math.exp(-1 / (0.003 * this.sr));
    } else {
      // A slide arriving: already at pitch, the finger just settles behind the fret.
      this.setPitch(e.midi, Math.abs(this.cur - e.midi) > 0.05 ? 0.003 : 0);
      this.excite(0.1 * e.vel, 0.3, 1200, 0.98);
    }
  }

  /** Stop now (pause, seek). What comes next has to be picked. */
  mute() {
    this.low = 0.05;
    this.high = 0.03;
    this.glide = null;
    this.silent = true;
    this.id = -1;
    if (this.cur) this.setPitch(this.cur);
  }

  private control() {
    const sec = this.t / this.sr;
    let p = this.midi;
    if (this.glide) {
      const g = this.glide;
      g.t += CTRL;
      const k = Math.min(1, g.t / g.len);
      const frets = Math.abs(g.to - g.from);
      const pos = smooth(k) * frets;
      // Over frets the pitch climbs in steps, softened because the finger is wide.
      const whole = Math.floor(pos);
      const step = whole + smooth(Math.max(0, Math.min(1, (pos - whole - 0.2) / 0.6)));
      p = g.from + Math.sign(g.to - g.from) * (k >= 1 ? frets : step);
      // Skin on the winding: louder the faster the finger moves, almost nothing on the plain strings.
      const speed = 6 * k * (1 - k);
      this.noise = Math.max(this.noise, (this.s >= 4 ? 0.011 : 0.0025) * speed);
      this.noiseK = Math.exp(-1 / (0.006 * this.sr));
    } else {
      if (this.hard) p += 0.075 * this.hard * this.hard * Math.exp(-sec / 0.07);
      if (this.bend) p += this.bend * bendCurve(this.tech, sec, this.dur);
      if (this.tech === 'vibrato' && sec > 0.12) {
        // Fretted vibrato pushes the string, so the pitch only ever goes up from the note.
        p += 0.34 * Math.min(1, (sec - 0.12) / 0.3) * (0.5 - 0.5 * Math.cos(2 * Math.PI * 5.4 * (sec - 0.12)));
      }
    }
    if (Math.abs(p - this.cur) > 5e-4) this.setPitch(p);
  }

  tick(): number {
    if (this.t % CTRL === 0) this.control();
    this.t++;
    let x = 0;
    let keep = 1;
    if (this.exI < this.exN) {
      const where = this.exSplit / this.exN;
      x = (this.exI < this.exSplit ? 1 - where : -where) * this.exAmp;
      keep = this.keep;
      this.exI++;
    }
    this.exLp += this.exCut * (x - this.exLp);
    this.exLp2 += this.exCut * (this.exLp - this.exLp2);
    let scrape = 0;
    if (this.noise > 1e-5) {
      const n = this.rnd() * this.noise;
      this.hp += 0.25 * (n - this.hp);
      scrape = n - this.hp;
      this.noise *= this.noiseK;
    }
    const input = this.exLp2 + scrape;
    const y = this.a.tick(input, keep) * 0.72 + this.b.tick(input, keep) * 0.28;
    this.env += 0.002 * (Math.abs(y) - this.env);
    return y + scrape * 0.5;
  }
}

/**
 * The strings nobody is playing. The bridge shakes them all, and each answers only the notes it has a partial in
 * common with: the soft halo around a real guitar. They listen to the played strings and never drive them.
 */
class Halo {
  private loops: Loop[];
  private hush = [0, 0, 0, 0, 0, 0];
  constructor(sr: number) {
    this.loops = [1, 2, 3, 4, 5, 6].map(() => new Loop(sr, 1.0002, 1));
    this.tune([40, 45, 50, 55, 59, 64]);
  }
  tune(low: number[]) {
    this.loops.forEach((l, i) => l.tune(hz(low[5 - i] ?? 50), 2.6, 0.7, 0));
  }
  tick(input: number, strings: GuitarString[], check: boolean) {
    let y = 0;
    for (let i = 0; i < 6; i++) {
      if (check) this.hush[i] = strings[i].busy ? 1 : 0;
      y += this.loops[i].tick(this.hush[i] ? 0 : input, this.hush[i] ? 0.6 : 1);
    }
    return y;
  }
  stop() {
    for (const l of this.loops) l.buf.fill(0);
  }
}

/** All six strings and the events waiting for them. Times are in seconds on the caller's clock. */
export class StringSet {
  private strings: GuitarString[];
  private queue: StringEvent[] = [];
  private halo: Halo;
  constructor(private sr: number) {
    this.strings = [1, 2, 3, 4, 5, 6].map((s) => new GuitarString(sr, s));
    this.halo = new Halo(sr);
  }
  push(events: StringEvent[]) {
    this.queue.push(...events);
    this.queue.sort((a, b) => a.at - b.at);
  }
  flush() {
    this.queue.length = 0;
    this.strings.forEach((s) => s.mute());
    this.halo.stop();
  }
  render(out: Float32Array, time: number) {
    for (let i = 0; i < out.length; i++) {
      const now = time + i / this.sr;
      while (this.queue.length && this.queue[0].at <= now) {
        const e = this.queue.shift()!;
        if (e.k === 'open') this.halo.tune(e.midi);
        else this.strings[e.s - 1]?.handle(e);
      }
      let y = 0;
      for (const s of this.strings) y += s.tick();
      out[i] = y + this.halo.tick(y * 0.006, this.strings, i % 64 === 0);
    }
  }
}

/**
 * The guitar's body: air and top-plate resonances that ring when the bridge shakes them, then a dense wash of small
 * modes. Convolved with the strings' output.
 */
export function bodyImpulse(sr: number, side: 0 | 1): Float32Array<ArrayBuffer> {
  const len = Math.floor(sr * 0.35);
  const out = new Float32Array(len);
  let seed = 99 + side;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  // frequency, level, seconds to −60 dB
  const modes: [number, number, number][] = [
    [101, 0.03, 0.32], [192, 0.034, 0.26], [228, 0.02, 0.22], [281, 0.014, 0.2], [376, 0.02, 0.17], [436, 0.012, 0.16],
    [552, 0.016, 0.13], [660, 0.012, 0.12], [810, 0.012, 0.1], [985, 0.011, 0.09],
  ];
  for (let f = 1150; f < 6500; f *= 1.055 + 0.03 * rnd()) modes.push([f, 0.011 * Math.pow(1150 / f, 0.35) * (0.6 + 0.8 * rnd()), 0.075 * Math.pow(1150 / f, 0.4)]);
  for (const [f, amp, t60] of modes) {
    const ff = f * (1 + (side ? 0.004 : -0.004));
    const w = (2 * Math.PI * ff) / sr;
    const k = Math.pow(10, -3 / (t60 * sr));
    const sign = f > 1000 && rnd() > 0.5 ? -1 : 1;
    let e = amp * sign * (44100 / sr);
    for (let i = 0; i < len; i++, e *= k) out[i] += e * Math.sin(w * i);
  }
  out[0] += 0.55; // the string itself
  for (let i = 0; i < len; i++) out[i] *= 0.08; // a full strum stays just under full scale
  return out;
}
