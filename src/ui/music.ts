// Small helpers for talking about tempo, time and hand moves the way a teacher would.
import type { Finger, Note, Shift, Song, TempoUnit } from '../types';
import type { Slur } from '../engine/expression';
import { FINGER_NAMES, STRING_NAMES } from '../engine/guitar';

export const UNIT_SYMBOL: Record<TempoUnit, string> = { quarter: '♩', dotted_quarter: '♩.', eighth: '♪', half: '𝅗𝅥' };

/** "♩. = 46", optionally at a practice speed. */
export function tempoText(song: Song, speed = 1) {
  return `${UNIT_SYMBOL[song.tempoMark.unit]} = ${Math.round(song.tempoMark.value * speed)}`;
}

/** "in 3 bars", "in 2 beats", "now", counting beats the way the bar is felt. */
export function timeUntil(song: Song, beats: number) {
  if (beats <= 0.05) return 'now';
  const bars = beats / song.beatsPerMeasure;
  if (bars >= 1) {
    const n = Math.round(bars);
    return `in ${n} bar${n > 1 ? 's' : ''}`;
  }
  const n = Math.max(1, Math.round(beats / song.pulse));
  return `in ${n} beat${n > 1 ? 's' : ''}`;
}

const finger = (f: Finger) => FINGER_NAMES[f].toLowerCase();

/** "Shift up 5 frets to fret 7 · keep your ring finger on G and slide it". */
export function shiftText(s: Shift) {
  const d = s.to - s.from;
  const head = s.fromRest
    ? `Bring your hand to fret ${s.to}`
    : `Shift ${d > 0 ? 'up' : 'down'} ${Math.abs(d)} fret${Math.abs(d) > 1 ? 's' : ''} to fret ${s.to}`;
  const how = s.guide
    ? `keep your ${finger(s.guide.finger)} finger on the ${STRING_NAMES[s.guide.string]} string and slide it`
    : `${finger(s.lead.finger)} finger lands first, on fret ${s.lead.fret} of the ${STRING_NAMES[s.lead.string]} string`;
  return { head, how: how[0].toUpperCase() + how.slice(1) };
}

export const fingerName = finger;

/** Roman numeral for a hand position (V, VII, XII…). */
export function roman(n: number) {
  const map: [number, string][] = [
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ];
  let out = '';
  for (const [v, r] of map) while (n >= v) (out += r), (n -= v);
  return out;
}

export function bendText(b: number) {
  if (b <= 0.6) return '¼';
  if (b <= 1.2) return '½';
  if (b <= 2.2) return 'full';
  return `${(b / 2).toFixed(1)}×`;
}

/** What the hand is about to do with a note, in the words a teacher would call out. Null for a plain note. */
export function moveName(n: Note, slur?: Slur | null): string | null {
  if (slur) return { hammer: 'Hammer on', pull: 'Pull off', slide: `Slide ${n.fret > slur.from.fret ? 'up' : 'down'}` }[slur.kind];
  const far = { '¼': 'Quarter bend', '½': 'Half bend', full: 'Full bend' }[bendText(n.bend)] ?? 'Big bend';
  switch (n.technique) {
    case 'bend':
      return far;
    case 'bend_release':
      return `${far}, then release`;
    case 'prebend_release':
      return 'Pre-bend, then release';
    case 'vibrato':
      return 'Vibrato';
    case 'palm_mute':
      return 'Palm mute';
    case 'harmonic':
      return 'Harmonic';
    case 'dead_note':
      return 'Dead note';
    default:
      return null;
  }
}
