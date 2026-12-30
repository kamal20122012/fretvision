// The practice transport: one clock for audio, the 3D scene and the tab.
// Time is measured in beats (quarter notes). Scheduling uses the usual lookahead pattern on the AudioContext clock.
import type { Note, NoteEvent, Song } from '../types';
import { findSlurs, slideSeconds, type Slur } from '../engine/expression';
import { GuitarSynth } from './synth';

export interface TransportState {
  playing: boolean;
  speed: number; // 0.25 … 1.5
  loop: { a: number; b: number } | null;
  metronome: boolean;
  countIn: boolean;
  volume: number;
  autoSlowdown: boolean; // gently speed up each loop pass (speed trainer)
  wait: boolean; // the page holds at every note until the learner asks for the next one
}

const LOOKAHEAD = 0.12; // seconds
const STRUM = 0.013; // seconds between the strings of a strummed chord
const TICK_MS = 25;
const PREVIEW_LEAD = 2.5; // beats of page before the first note of a silent preview

class Transport {
  song: Song | null = null;
  state: TransportState = {
    playing: false,
    speed: 1,
    loop: null,
    metronome: false,
    countIn: true,
    volume: 0.9,
    autoSlowdown: false,
    wait: false,
  };

  private ctx: AudioContext | null = null;
  private synth: GuitarSynth | null = null;
  private pausedBeat = 0;
  private anchorTime = 0;
  private anchorBeat = 0;
  private nextEvent = 0;
  private nextClick = 0;
  private timer: number | null = null;
  private listeners = new Set<() => void>();
  // Notes that grow out of a ringing note, the notes they grow out of, and the slides (which set off early).
  private slurs = new Map<number, Slur>();
  private slurredOn = new Set<number>();
  private slides: Note[] = [];
  private nextSlide = 0;
  private starting = false; // play was pressed while the audio thread was still loading
  private loopPasses = 0;
  private countInUntil = 0;
  private countInClick = 0.5; // seconds per count-in click
  // Stepping forward animates the move to the next note in slow motion instead of jumping.
  private glide: { from: number; to: number; t0: number; dur: number } | null = null;
  private glideTimer: number | null = null;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getState = () => this.state;
  private set(patch: Partial<TransportState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  private ensureAudio() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.synth = new GuitarSynth(this.ctx);
      this.synth.setVolume(this.state.volume);
      if (this.song) this.synth.setTuning(this.song.tuning.map((m) => m + this.song!.capo));
      this.synth.loaded.catch((e) => console.error('Sound could not start', e));
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return { ctx: this.ctx, synth: this.synth! };
  }

  /** Silent looping playback for the landing page: no audio, so it runs before any click (browsers keep audio
   * suspended until then). Ends with the next load(). */
  private preview: { t0: number; speed: number } | null = null;
  startPreview(song: Song, speed = 0.85, delay = 0) {
    this.load(song);
    this.preview = { t0: performance.now() + delay * 1000, speed };
  }
  get previewing() {
    return this.preview !== null;
  }

  /** Stop the landing-page preview, but never a song the learner opened since. */
  stopPreview() {
    if (this.preview) this.load(null);
  }

  load(song: Song | null) {
    this.preview = null;
    this.starting = false;
    this.stopClock();
    this.setSong(song);
    this.pausedBeat = 0;
    this.loopPasses = 0;
    this.set({ playing: false, loop: null });
  }

  private setSong(song: Song | null) {
    this.song = song;
    if (song) this.synth?.setTuning(song.tuning.map((m) => m + song.capo));
    this.slurs = song ? findSlurs(song) : new Map();
    this.slurredOn = new Set([...this.slurs.values()].map((s) => s.from.id));
    this.slides = song ? song.notes.filter((n) => this.slurs.get(n.id)?.kind === 'slide') : [];
  }

  /** Get the sound ready ahead of the first play (call from a click, when a lesson opens). */
  warmUp() {
    this.ensureAudio();
  }

  /** Swap in a rebuilt version of the same song (same timeline), keeping the playhead. */
  replace(song: Song) {
    const beat = Math.max(0, this.getBeat());
    this.stopClock();
    this.endGlide();
    this.setSong(song);
    this.pausedBeat = Math.min(beat, song.length);
    this.set({ playing: false });
  }

  /** Does the beat change by itself right now? */
  get moving() {
    return this.state.playing || !!this.preview || !!this.glide;
  }

  get bps() {
    return ((this.song?.tempo ?? 90) * this.state.speed) / 60;
  }

  /** Current position in beats. Negative during the count-in. */
  getBeat = (): number => {
    if (this.preview && this.song) {
      const beats = (Math.max(0, performance.now() - this.preview.t0) / 1000) * (this.song.tempo / 60) * this.preview.speed;
      return (beats % (this.song.length + PREVIEW_LEAD)) - PREVIEW_LEAD;
    }
    if (this.glide) {
      const k = Math.min(1, (performance.now() - this.glide.t0) / this.glide.dur);
      const e = k * k * (3 - 2 * k);
      return this.glide.from + (this.glide.to - this.glide.from) * e;
    }
    if (!this.state.playing || !this.ctx) return this.pausedBeat;
    return this.anchorBeat + Math.max(0, this.ctx.currentTime - this.anchorTime) * this.bps;
  };

  /** Like getBeat, but it approaches the start during the count-in, so the first notes can be seen coming. */
  getVisualBeat = (): number => {
    const left = this.countInLeft();
    return left > 0 ? this.anchorBeat - Math.min(left * this.bps, PREVIEW_LEAD) : this.getBeat();
  };

  /** Pull the page by hand: the beat follows, and notes sound as they are pulled past. */
  scrub(beat: number) {
    if (!this.song) return;
    if (this.preview) {
      this.pausedBeat = Math.max(0, this.getBeat());
      this.preview = null;
    }
    if (this.state.playing) this.pause();
    this.endGlide();
    const from = this.pausedBeat;
    const to = Math.max(0, Math.min(this.song.length, beat));
    this.pausedBeat = to;
    if (to > from) {
      const crossed = this.song.events.filter((e) => e.start > from + 1e-6 && e.start <= to + 1e-6);
      if (crossed.length) this.auditionAt(crossed[crossed.length - 1].start);
    }
    this.listeners.forEach((l) => l());
  }

  play() {
    if (!this.song || this.state.playing) return;
    this.endGlide();
    const { ctx, synth } = this.ensureAudio();
    if (!synth.ready) {
      if (this.starting) return;
      this.starting = true;
      const go = () => {
        if (!this.starting) return;
        this.starting = false;
        this.play();
      };
      void synth.loaded.then(go, () => (this.starting = false));
      return;
    }
    let from = this.pausedBeat;
    if (from >= this.song.length - 0.01) from = this.state.loop?.a ?? 0;
    if (this.state.loop && (from < this.state.loop.a || from >= this.state.loop.b)) from = this.state.loop.a;

    // Count-in: one bar of clicks, counted the way the bar is felt (6/8: 1-2-3-4-5-6, accents on 1 and 4).
    // The playhead waits at `from` meanwhile.
    const song = this.song;
    const clicks = this.state.countIn ? Math.max(1, Math.round(song.beatsPerMeasure / song.click)) : 0;
    const every = song.click / this.bps;
    const start = ctx.currentTime + 0.06 + clicks * every;
    for (let i = 0; i < clicks; i++) synth.click(ctx.currentTime + 0.06 + i * every, this.accentAt(i * song.click));
    this.countInUntil = start;
    this.countInClick = every;

    this.anchor(start, from);
    this.set({ playing: true });
    this.timer = window.setInterval(this.tick, TICK_MS);
    this.tick();
  }

  /** Seconds of count-in left (0 when not counting in). */
  countInLeft = (): number => {
    if (!this.state.playing || !this.ctx) return 0;
    return Math.max(0, this.countInUntil - this.ctx.currentTime);
  };

  /** The count-in number to show now (1-based, counting up), or 0. */
  countInNumber = (): number => {
    const left = this.countInLeft();
    if (left <= 0 || !this.song) return 0;
    const clicks = Math.max(1, Math.round(this.song.beatsPerMeasure / this.song.click));
    return Math.min(clicks, clicks - Math.ceil(left / this.countInClick - 1e-3) + 1);
  };

  /** 2 = downbeat, 1 = main pulse (the dotted quarter in 6/8), 0 = subdivision. */
  accentAt(beatInMeasure: number): 0 | 1 | 2 {
    const song = this.song;
    if (!song) return 1;
    const b = ((beatInMeasure % song.beatsPerMeasure) + song.beatsPerMeasure) % song.beatsPerMeasure;
    if (b < 1e-3 || song.beatsPerMeasure - b < 1e-3) return 2;
    const p = b / song.pulse;
    return Math.abs(p - Math.round(p)) < 1e-3 ? 1 : 0;
  }

  pause() {
    this.starting = false;
    this.endGlide();
    if (!this.state.playing) return;
    this.pausedBeat = Math.max(0, this.getBeat());
    this.stopClock();
    this.set({ playing: false });
  }

  toggle() {
    if (this.state.playing) this.pause();
    else if (this.state.wait) this.step(1);
    else this.play();
  }

  seek(beat: number, audition = false) {
    if (!this.song) return;
    this.endGlide();
    const b = Math.max(0, Math.min(this.song.length, beat));
    if (this.state.playing && this.ctx) {
      this.synth?.stopAll();
      this.anchor(this.ctx.currentTime + 0.03, b);
    } else {
      this.pausedBeat = b;
      this.synth?.stopAll();
      if (audition) this.auditionAt(b);
      this.listeners.forEach((l) => l());
    }
  }

  /** Move to the previous / next note event and play it (paused, note-by-note study). */
  step(dir: 1 | -1) {
    if (!this.song?.events.length) return;
    if (this.state.playing) this.pause();
    this.endGlide();
    const now = this.pausedBeat;
    const evs = this.song.events;
    let target: NoteEvent | undefined;
    const loop = this.state.loop;
    if (dir > 0) target = evs.find((e) => e.start > now + 1e-3 && (!loop || e.start < loop.b - 1e-3)) ?? (loop ? evs.find((e) => e.start >= loop.a - 1e-3) : undefined);
    else target = [...evs].reverse().find((e) => e.start < now - 1e-3);
    if (!target) return;
    const from = this.pausedBeat;
    const gap = target.start - from;
    // Forward to a nearby note: show the move in slow motion (the hand's choreography is a function of the
    // beat, so sweeping the beat replays the lift, travel and landing), then sound the note on arrival.
    if (dir > 0 && gap > 0 && gap <= this.song.beatsPerMeasure * 2) {
      const real = (gap / this.bps) * 1000;
      const dur = Math.max(380, Math.min(1100, real * 1.6));
      this.glide = { from, to: target.start, t0: performance.now(), dur };
      this.synth?.stopAll();
      this.listeners.forEach((l) => l());
      this.glideTimer = window.setTimeout(() => {
        this.glide = null;
        this.glideTimer = null;
        this.pausedBeat = target!.start;
        this.auditionAt(target!.start);
        this.listeners.forEach((l) => l());
      }, dur);
      return;
    }
    this.seek(target.start, true);
  }

  /** Finish a step animation now (jump to its end). */
  private endGlide() {
    if (!this.glide) return;
    this.pausedBeat = this.glide.to;
    this.glide = null;
    if (this.glideTimer !== null) window.clearTimeout(this.glideTimer);
    this.glideTimer = null;
  }

  jumpMeasure(dir: 1 | -1) {
    if (!this.song) return;
    const bpm = this.song.beatsPerMeasure;
    const cur = this.getBeat();
    const m = Math.floor(cur / bpm + 1e-6);
    const target = dir > 0 ? (m + 1) * bpm : Math.abs(cur - m * bpm) < 0.3 * this.bps ? (m - 1) * bpm : m * bpm;
    this.seek(target);
  }

  setLoop(loop: { a: number; b: number } | null) {
    this.loopPasses = 0;
    this.set({ loop: loop && loop.b - loop.a > 0.05 ? loop : null });
    if (loop && this.state.playing) {
      const b = this.getBeat();
      if (b < loop.a || b >= loop.b) this.seek(loop.a);
    }
  }

  setSpeed(speed: number) {
    const s = Math.round(Math.max(0.25, Math.min(1.5, speed)) * 100) / 100;
    if (this.state.playing && this.ctx) {
      const b = this.getBeat();
      this.set({ speed: s });
      this.anchor(Math.max(this.ctx.currentTime, this.anchorTime), b, true);
    } else this.set({ speed: s });
  }

  setOption<K extends 'metronome' | 'countIn' | 'autoSlowdown' | 'wait'>(k: K, v: boolean) {
    if (k === 'wait' && v) this.pause();
    this.set({ [k]: v } as Partial<TransportState>);
  }

  setVolume(v: number) {
    this.synth?.setVolume(v);
    this.set({ volume: v });
  }

  // -----------------------------------------------------------------------------------------

  /** Tie `beat` to AudioContext `time`. With `keepCursor`, notes already scheduled are not scheduled again. */
  private anchor(time: number, beat: number, keepCursor = false) {
    this.anchorTime = time;
    this.anchorBeat = beat;
    if (keepCursor) return;
    const evs = this.song?.events ?? [];
    this.nextEvent = evs.findIndex((e) => e.start >= beat - 1e-4);
    if (this.nextEvent < 0) this.nextEvent = evs.length;
    this.nextSlide = this.slides.findIndex((n) => n.start > beat + 1e-4);
    if (this.nextSlide < 0) this.nextSlide = this.slides.length;
    const c = this.song?.click ?? 1;
    this.nextClick = Math.ceil(beat / c - 1e-4) * c;
  }

  private stopClock() {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    this.synth?.stopAll();
  }

  private timeOf(beat: number) {
    return this.anchorTime + (beat - this.anchorBeat) / this.bps;
  }

  private tick = () => {
    const song = this.song;
    const ctx = this.ctx;
    const synth = this.synth;
    if (!song || !ctx || !synth || !this.state.playing) return;

    const now = this.getBeat();
    const loop = this.state.loop;
    const end = loop ? loop.b : song.length;

    if (now >= end) {
      if (loop) {
        this.loopPasses++;
        if (this.state.autoSlowdown && this.state.speed < 1) {
          this.set({ speed: Math.min(1, Math.round((this.state.speed + 0.05) * 100) / 100) });
        }
        synth.stopAll();
        this.anchor(ctx.currentTime + 0.02, loop.a);
      } else {
        this.pausedBeat = song.length;
        this.stopClock();
        this.set({ playing: false });
      }
      return;
    }

    const horizon = now + LOOKAHEAD * this.bps;
    const evs = song.events;
    while (this.nextEvent < evs.length && evs[this.nextEvent].start < Math.min(horizon, end)) {
      const ev = evs[this.nextEvent++];
      const when = Math.max(ctx.currentTime, this.timeOf(ev.start));
      // Beats lean a little, as a player's hand does; chords are strummed from the low strings up.
      const vel = [0.7, 0.8, 0.92][this.accentAt(ev.start)];
      const picked = ev.notes.filter((n) => !this.slurs.has(n.id)).sort((x, y) => y.string - x.string);
      const gap = picked.length > 2 ? STRUM : picked.length === 2 ? STRUM / 3 : 0;
      for (const n of ev.notes) {
        const slur = this.slurs.get(n.id);
        // No hand picks two notes alike: each is a few milliseconds and a few percent its own (the same every time).
        const own = Math.sin(n.id * 127.1 + 11.7) * 0.5 + Math.sin(n.id * 311.7) * 0.5;
        const at = when + (slur ? 0 : picked.indexOf(n) * gap * (1 + 0.25 * own) + 0.002 * (1 + own));
        synth.play(n, at, n.duration / this.bps, { slur, slurredOn: this.slurredOn.has(n.id), vel: vel * (1 + 0.08 * own) * (picked.length > 2 ? 0.75 : 1) });
      }
    }
    // Slides leave the first note early, so they are scheduled by when they set off.
    while (this.nextSlide < this.slides.length) {
      const n = this.slides[this.nextSlide];
      const { from } = this.slurs.get(n.id)!;
      const d = slideSeconds(n.fret - from.fret, (n.start - from.start) / this.bps);
      if (n.start >= end || n.start - d * this.bps >= horizon) break;
      this.nextSlide++;
      synth.glide(from, n, Math.max(ctx.currentTime, this.timeOf(n.start) - d), d);
    }

    if (this.state.metronome) {
      while (this.nextClick < Math.min(horizon, end) - 1e-6) {
        const b = this.nextClick;
        this.nextClick += song.click;
        synth.click(Math.max(ctx.currentTime, this.timeOf(b)), this.accentAt(b));
      }
    } else this.nextClick = Math.ceil(horizon / song.click) * song.click;
  };

  private auditionAt(beat: number) {
    const song = this.song;
    if (!song) return;
    const ev = song.events.find((e) => Math.abs(e.start - beat) < 1e-3);
    if (!ev) return;
    const { synth } = this.ensureAudio();
    for (const n of ev.notes) synth.audition(n, Math.max(0.35, n.duration / this.bps), this.slurs.get(n.id) ?? null);
  }
}

export const transport = new Transport();

if (import.meta.env.DEV) (window as unknown as { fv: unknown }).fv = { transport };
