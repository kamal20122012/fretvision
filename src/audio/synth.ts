// The guitar's sound: the string model on the audio thread, through the body, a compressor and a small room.
import type { Note } from '../types';
import { slideSeconds, type Slur } from '../engine/expression';
import { bodyImpulse, type StringEvent } from './strings';
import workletUrl from './strings.worklet.ts?worker&url';

export class GuitarSynth {
  readonly ctx: AudioContext;
  /** Resolves when the audio thread is ready to play. */
  readonly loaded: Promise<void>;
  ready = false;
  private out: GainNode;
  private strings: AudioWorkletNode | null = null;
  private serial = 0;
  private clicks = new Set<OscillatorNode>();

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.gain.value = 0.9;

    const body = ctx.createConvolver();
    body.normalize = false;
    body.buffer = stereo(ctx, bodyImpulse(ctx.sampleRate, 0), bodyImpulse(ctx.sampleRate, 1));
    const rumble = ctx.createBiquadFilter();
    rumble.type = 'highpass';
    rumble.frequency.value = 62;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 2.5;
    comp.attack.value = 0.008;
    comp.release.value = 0.18;
    const room = ctx.createConvolver();
    room.buffer = roomImpulse(ctx, 1.3);
    const wet = ctx.createGain();
    wet.gain.value = 0.14;

    this.out.connect(body).connect(rumble).connect(comp).connect(ctx.destination);
    rumble.connect(room).connect(wet).connect(comp);

    this.loaded = ctx.audioWorklet.addModule(workletUrl).then(() => {
      this.strings = new AudioWorkletNode(ctx, 'guitar-strings', { numberOfInputs: 0, outputChannelCount: [1] });
      this.strings.connect(this.out);
      this.ready = true;
    });
  }

  /** The song's open strings, low E first, capo included. */
  setTuning(midi: number[]) {
    void this.loaded.then(() => this.strings?.port.postMessage([{ k: 'open', at: 0, midi }] satisfies StringEvent[]));
  }

  setVolume(v: number) {
    this.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  /**
   * Schedule a note. `when` is AudioContext time, `dur` seconds. `slur`: the ringing note it grows out of (not
   * picked). `slurredOn`: another note grows out of this one, so it must keep ringing.
   */
  play(n: Note, when: number, dur: number, opts: { slur?: Slur | null; slurredOn?: boolean; vel?: number } = {}) {
    const id = ++this.serial;
    const base = { at: when, s: n.string, id, midi: n.midi, vel: opts.vel ?? 0.8, dur, tech: n.technique, bend: n.bend, fret: n.fret };
    const kind = opts.slur?.kind;
    const events: StringEvent[] = [
      kind ? { ...base, k: kind === 'slide' ? 'arrive' : kind, from: opts.slur!.from.midi } : { ...base, k: 'pluck' },
    ];
    // The note ends when the finger lets go. A string already playing its next note ignores this.
    if (!opts.slurredOn) events.push({ k: 'off', at: when + dur + (n.fret === 0 ? 0.35 : 0.07), s: n.string, id, t60: n.fret === 0 ? 0.5 : 0.22 });
    this.strings?.port.postMessage(events);
  }

  /** The finger sets off towards `to`, to arrive `dur` seconds after `when`. */
  glide(from: Note, to: Note, when: number, dur: number) {
    const e: StringEvent = { k: 'glide', at: when, s: to.string, from: from.midi, to: to.midi, dur };
    this.strings?.port.postMessage([e]);
  }

  /** Play one note on its own (stepping, clicking a note). A slurred note is heard with the note it comes from. */
  audition(n: Note, dur: number, slur: Slur | null) {
    const t = this.ctx.currentTime + 0.01;
    if (!slur) return this.play(n, t, dur);
    const lead = 0.26;
    this.play(slur.from, t, lead, { slurredOn: true });
    if (slur.kind === 'slide') {
      const d = slideSeconds(n.fret - slur.from.fret, lead);
      this.glide(slur.from, n, t + lead - d, d);
    }
    this.play(n, t + lead, dur, { slur });
  }

  stopAll() {
    this.strings?.port.postMessage('flush');
    for (const c of this.clicks) c.stop();
    this.clicks.clear();
  }

  /** Metronome click. level: 2 = downbeat, 1 = main beat, 0 = quiet subdivision. */
  click(when: number, lv: 0 | 1 | 2) {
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
    this.clicks.add(osc);
    osc.onended = () => this.clicks.delete(osc);
  }
}

function stereo(ctx: AudioContext, l: Float32Array<ArrayBuffer>, r: Float32Array<ArrayBuffer>) {
  const buf = ctx.createBuffer(2, l.length, ctx.sampleRate);
  buf.copyToChannel(l, 0);
  buf.copyToChannel(r, 1);
  return buf;
}

/** A small furnished room: the highs die first. */
function roomImpulse(ctx: AudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      lp += (0.5 - 0.42 * t) * (Math.random() * 2 - 1 - lp);
      d[i] = lp * Math.pow(1 - t, 3.4);
    }
  }
  return buf;
}
