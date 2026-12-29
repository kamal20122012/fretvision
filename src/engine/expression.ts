// How slurs, slides and bends unfold in time. Shared by the sound (src/audio) and the hand (src/scene/choreo.ts), so
// what you hear and what the finger does are the same movement.
import type { Note, Song, Technique } from '../types';

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
export const smooth = (t: number) => t * t * (3 - 2 * t);

export type SlurKind = 'hammer' | 'pull' | 'slide';
export interface Slur {
  from: Note;
  kind: SlurKind;
}

/**
 * Notes that are not picked because the string is already ringing, with the note they grow out of. A hammer-on,
 * pull-off or slide only works from a note on the same string that is still sounding; without one it has to be picked.
 * The direction decides hammer-on or pull-off, whatever the page's label says.
 */
export function findSlurs(song: Song): Map<number, Slur> {
  const out = new Map<number, Slur>();
  const last = new Map<number, Note>();
  for (const n of song.notes) {
    const from = last.get(n.string);
    last.set(n.string, n);
    const t = n.technique;
    if (!from || from.fret === n.fret || !(t === 'hammer_on' || t === 'pull_off' || t.startsWith('slide'))) continue;
    if (from.technique === 'dead_note' || n.start - (from.start + from.duration) > 0.26) continue;
    const slide = t.startsWith('slide') && from.fret > 0 && n.fret > 0;
    out.set(n.id, { from, kind: slide ? 'slide' : n.fret > from.fret ? 'hammer' : 'pull' });
  }
  return out;
}

/** How long a slide takes. It leaves the first note early and arrives on the beat of the second. */
export function slideSeconds(frets: number, firstNoteSeconds: number) {
  return Math.min(0.055 + 0.03 * Math.abs(frets), 0.3, firstNoteSeconds * 0.5);
}

/** 0..1 bend amount, t seconds into a note lasting dur seconds. A bend takes a hand's time, not a share of the note. */
export function bendCurve(technique: Technique, t: number, dur: number): number {
  if (t < 0) return 0;
  const rise = Math.min(0.24, dur * 0.35);
  const fall = Math.min(0.3, dur * 0.35);
  switch (technique) {
    case 'bend':
      return smooth(clamp01((t - Math.min(0.05, dur * 0.08)) / rise));
    case 'bend_release': {
      const down = Math.max(rise * 1.3, dur * 0.55);
      return t < down ? smooth(clamp01((t - Math.min(0.03, dur * 0.05)) / rise)) : 1 - smooth(clamp01((t - down) / fall));
    }
    case 'prebend_release':
      return 1 - smooth(clamp01((t - dur * 0.25) / fall));
    default:
      return 0;
  }
}
