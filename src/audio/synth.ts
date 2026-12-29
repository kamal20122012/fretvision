// Plucked-string guitar voice (Karplus-Strong), rendered once per pitch and cached, played through a small
// body EQ + room reverb. Bends, slides and vibrato are pitch automation on the source's detune.
import type { Note } from '../types';

type Variant = 'pick' | 'legato' | 'mute' | 'harmonic';

interface Rendered {
  buffer: AudioBuffer;
  tuneCents: number; // correction for the integer delay line
}

interface Voice {
  src: AudioBufferSourceNode;
  gain: GainNode;
  lfo?: OscillatorNode;
  until: number;
}

export class GuitarSynth {
  readonly ctx: AudioContext;
  private out: GainNode;
  private cache = new Map<string, Rendered>();
  private voices = new Map<number, Voice>(); // by string
  private extra = new Set<Voice>();

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.gain.value = 0.9;

    const body = ctx.createBiquadFilter();
    body.type = 'peaking';
    body.frequency.value = 110;
    body.Q.value = 1.1;
    body.gain.value = 5;
    const air = ctx.createBiquadFilter();
    air.type = 'highshelf';
    air.frequency.value = 4200;
    air.gain.value = -5;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 3;

    const reverb = ctx.createConvolver();
    reverb.buffer = roomImpulse(ctx, 1.6);
    const wet = ctx.createGain();
    wet.gain.value = 0.16;

    this.out.connect(body).connect(air).connect(comp).connect(ctx.destination);
    air.connect(reverb).connect(wet).connect(comp);
  }

  setVolume(v: number) {
    this.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  private render(midi: number, variant: Variant): Rendered {
    const key = `${midi}:${variant}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const sr = this.ctx.sampleRate;
    const freq = 440 * Math.pow(2, (midi - 69) / 12);

    if (variant === 'harmonic') {
      const len = Math.floor(sr * 2.5);
      const buf = this.ctx.createBuffer(1, len, sr);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        d[i] = (Math.sin(2 * Math.PI * freq * t) * 0.8 + Math.sin(4 * Math.PI * freq * t) * 0.12) * Math.exp(-t * 2.2) * Math.min(1, t * 400) * 0.45;
      }
      const r = { buffer: buf, tuneCents: 0 };
      this.cache.set(key, r);
      return r;
    }

    const N = Math.max(2, Math.round(sr / freq - 0.5));
    const actual = sr / (N + 0.5);
    const tuneCents = 1200 * Math.log2(freq / actual);
    const seconds = variant === 'mute' ? 0.5 : midi < 52 ? 4 : 3;
    const len = Math.floor(sr * seconds);
    const buf = this.ctx.createBuffer(1, len, sr);
    const y = buf.getChannelData(0);

    // Excitation: filtered noise, with a comb notch for the pick position.
    const bright = variant === 'pick' ? 0.55 : variant === 'legato' ? 0.18 : 0.3;
    const ex = new Float32Array(N);
    let lp = 0;
    for (let i = 0; i < N; i++) {
      lp += bright * (Math.random() * 2 - 1 - lp);
      ex[i] = lp;
    }
    const pickPos = Math.max(1, Math.floor(N * 0.16));
    for (let i = N - 1; i >= pickPos; i--) ex[i] -= ex[i - pickPos] * 0.9;

    const t60 = variant === 'mute' ? 0.12 : Math.max(1.1, 5.5 - (midi - 40) * 0.08);
    const g = Math.pow(0.001, 1 / (t60 * freq));
    const damp = variant === 'mute' ? 0.35 : 0.5;
    for (let i = 0; i < len; i++) {
      const a = i >= N ? y[i - N] : 0;
      const b = i >= N + 1 ? y[i - N - 1] : 0;
      y[i] = (i < N ? ex[i] : 0) + g * (damp * a + (1 - damp) * b) * (i >= N ? 1 : 0);
    }
    // DC removal + normalise.
    let prevX = 0;
    let prevY = 0;
    let peak = 0;
    for (let i = 0; i < len; i++) {
      const x = y[i];
      const o = x - prevX + 0.995 * prevY;
      prevX = x;
      prevY = o;
      y[i] = o;
      peak = Math.max(peak, Math.abs(o));
    }
    const norm = peak > 0 ? 0.5 / peak : 1;
    for (let i = 0; i < len; i++) y[i] *= norm;

    const r = { buffer: buf, tuneCents };
    this.cache.set(key, r);
    return r;
  }

  /** Warm the cache for a song's pitches so the first play doesn't stutter. */
  prepare(notes: Note[]) {
    for (const n of notes) this.render(n.midi, variantOf(n));
  }

  /**
   * Schedule a note. `when` is AudioContext time, `dur` seconds, `prevMidi` the pitch last played on this
   * string (for slides).
   */
  play(n: Note, when: number, dur: number, prevMidi: number | null) {
    const ctx = this.ctx;
    const variant = variantOf(n);
    const { buffer, tuneCents } = this.render(n.midi, variant);

    // A new note on a string stops whatever that string was doing.
    const old = this.voices.get(n.string);
    if (old && old.until > when) this.release(old, when, 0.012);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const gain = ctx.createGain();
    const vel = variant === 'legato' ? 0.75 : n.technique === 'dead_note' ? 0.5 : 0.95;
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(vel, when + 0.003);
    src.connect(gain).connect(this.out);

    const d = src.detune;
    d.setValueAtTime(tuneCents, when);
    const cents = (c: number) => tuneCents + c;
    const b = n.bend * 100;
    switch (n.technique) {
      case 'bend':
        d.setValueAtTime(cents(0), when + Math.min(0.06, dur * 0.1));
        d.linearRampToValueAtTime(cents(b), when + Math.min(0.32, dur * 0.4));
        break;
      case 'bend_release':
        d.setValueAtTime(cents(0), when + 0.03);
        d.linearRampToValueAtTime(cents(b), when + dur * 0.3);
        d.setValueAtTime(cents(b), when + dur * 0.6);
        d.linearRampToValueAtTime(cents(0), when + dur * 0.9);
        break;
      case 'prebend_release':
        d.setValueAtTime(cents(b), when);
        d.setValueAtTime(cents(b), when + dur * 0.25);
        d.linearRampToValueAtTime(cents(0), when + dur * 0.7);
        break;
      case 'slide_up':
      case 'slide_down':
        if (prevMidi !== null && prevMidi !== n.midi) {
          d.setValueAtTime(cents((prevMidi - n.midi) * 100), when);
          d.linearRampToValueAtTime(cents(0), when + Math.min(0.14, dur * 0.45));
        }
        break;
    }

    let lfo: OscillatorNode | undefined;
    if (n.technique === 'vibrato') {
      lfo = ctx.createOscillator();
      lfo.frequency.value = 5.6;
      const depth = ctx.createGain();
      depth.gain.setValueAtTime(0, when);
      depth.gain.linearRampToValueAtTime(28, when + Math.min(0.4, dur * 0.5));
      lfo.connect(depth).connect(d);
      lfo.start(when);
    }

    const ring = n.technique === 'dead_note' ? 0.05 : n.technique === 'palm_mute' ? Math.min(dur, 0.25) : dur + 0.35;
    const voice: Voice = { src, gain, lfo, until: when + ring };
    src.start(when);
    this.release(voice, when + ring, n.technique === 'palm_mute' || n.technique === 'dead_note' ? 0.03 : 0.12);
    this.voices.set(n.string, voice);
    src.onended = () => {
      if (this.voices.get(n.string) === voice) this.voices.delete(n.string);
    };
  }

  private release(v: Voice, at: number, fade: number) {
    const t = Math.max(at, this.ctx.currentTime);
    v.gain.gain.cancelScheduledValues(t);
    v.gain.gain.setTargetAtTime(0, t, fade / 3);
    try {
      v.src.stop(t + fade + 0.05);
      v.lfo?.stop(t + fade + 0.05);
    } catch {
      /* already stopped */
    }
    v.until = t;
  }

  stopAll() {
    const now = this.ctx.currentTime;
    for (const v of [...this.voices.values(), ...this.extra]) this.release(v, now, 0.02);
    this.voices.clear();
    this.extra.clear();
  }

  /** Metronome click. level: 2 = downbeat, 1 = main beat, 0 = quiet subdivision. */
  click(when: number, level: 0 | 1 | 2 | boolean) {
    const lv = level === true ? 2 : level === false ? 1 : level;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.frequency.value = lv === 2 ? 1760 : lv === 1 ? 1180 : 980;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(lv === 2 ? 0.32 : lv === 1 ? 0.2 : 0.09, when + 0.001);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
    osc.connect(g).connect(ctx.destination);
    osc.start(when);
    osc.stop(when + 0.06);
  }
}

function variantOf(n: Note): Variant {
  if (n.technique === 'harmonic') return 'harmonic';
  if (n.technique === 'palm_mute' || n.technique === 'dead_note') return 'mute';
  if (n.technique === 'hammer_on' || n.technique === 'pull_off') return 'legato';
  return 'pick';
}

function roomImpulse(ctx: AudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
  }
  return buf;
}
