// For any moment in a song: which event is sounding, where the hand is heading, where every fingertip is
// (from the choreography in choreo.ts) and where each string is held down.
import type { NoteEvent, Song } from '../types';
import { buildChoreo, fingerAt, handFretAt, stringPresses, type Choreo, type FingerState, type StringPress } from './choreo';

export { bendAmount } from './choreo';
export type { FingerState, StringPress };

export interface Pose {
  baseFret: number; // hand position (index-finger fret) the hand is at or heading to
  handFret: number; // continuous version, for smooth motion
  fingers: FingerState[]; // [0] unused, 1..4
  strings: StringPress[]; // [0] unused, 1..6
  event: NoteEvent | null;
  next: NoteEvent | null;
}

/** Index of the last event starting at or before `beat`, or -1. */
export function eventAt(song: Song, beat: number): number {
  const evs = song.events;
  let lo = 0;
  let hi = evs.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (evs[mid].start <= beat + 1e-6) (ans = mid), (lo = mid + 1);
    else hi = mid - 1;
  }
  return ans;
}

const cache = new WeakMap<Song, Choreo>();
export function choreoFor(song: Song): Choreo {
  let c = cache.get(song);
  if (!c) cache.set(song, (c = buildChoreo(song)));
  return c;
}

export function computePose(song: Song, beat: number, secPerBeat: number, seconds: number): Pose {
  const evs = song.events;
  const cur = eventAt(song, beat);
  const event = cur >= 0 ? evs[cur] : null;
  const next = evs[cur + 1] ?? null;
  const handFret = handFretAt(song, beat, secPerBeat);
  const ch = choreoFor(song);
  const fingers: FingerState[] = [null as unknown as FingerState];
  for (let f = 1; f <= 4; f++) fingers.push(fingerAt(ch, song, f, beat, secPerBeat, seconds));
  return { baseFret: Math.round(handFret), handFret, fingers, strings: stringPresses(fingers), event, next };
}
