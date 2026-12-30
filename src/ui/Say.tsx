// What a teacher beside you would say about this moment, in one sentence.
import type { Note, NoteEvent, Song } from '../types';
import { FINGER_NAMES, STRING_NAMES } from '../engine/guitar';
import { eventAt } from '../scene/pose';
import { transport } from '../audio/transport';
import { useCallback } from 'react';
import { useNow, useTransport } from '../store';
import { findSlurs, type Slur } from '../engine/expression';
import { moveName, shiftText } from './music';

const HOW: Record<string, string> = {
  bend: 'Push the string towards the ceiling. The fingers behind it help.',
  bend_release: 'Bend up, hold it, then let the string come back without lifting. Pick only once.',
  prebend_release: 'Bend before you pick, then let it down slowly.',
  hammer_on: "Don't pick. Bring the finger down hard, right behind the fret.",
  pull_off: 'Pick this one: there is no ringing note to pull off from.',
  slide_up: 'Keep pressing and glide up. Pick only the first note.',
  slide_down: 'Keep pressing and glide down. Pick only the first note.',
  vibrato: 'Rock the string a little, from the wrist.',
  palm_mute: 'Rest the side of your picking hand on the strings by the bridge.',
  harmonic: 'Touch the string right above the fret, pick, then lift.',
  dead_note: 'Lay the finger on the string without pressing.',
};
const known = new WeakMap<Song, Map<number, Slur>>();
function slursOf(song: Song) {
  if (!known.has(song)) known.set(song, findSlurs(song));
  return known.get(song)!;
}
const name = (n: Note) => FINGER_NAMES[n.finger];
const withFinger = (n: Note) => (n.finger === 4 ? 'Pinky' : `${name(n)} finger`);

/** How to make the move. A pull-off is made by the finger that leaves, not the one that stays. */
function howTo(n: Note, slur?: Slur) {
  if (slur?.kind === 'pull') {
    const leaves = `Don't pick. Flick the ${withFinger(slur.from).toLowerCase()} off fret ${slur.from.fret} so it plucks the string.`;
    return n.fret > 0 ? `${leaves} Have the ${withFinger(n).toLowerCase()} waiting on fret ${n.fret}.` : `${leaves} The open string rings.`;
  }
  if (slur?.kind === 'slide') return `Keep pressing and glide from fret ${slur.from.fret} to ${n.fret}. Don't pick again.`;
  return HOW[n.technique] ?? '';
}

function sentence(e: NoteEvent) {
  const down = e.notes.filter((n) => n.fret > 0).sort((a, b) => a.finger - b.finger || b.string - a.string);
  if (!down.length) return e.notes.length === 1 ? `Open ${STRING_NAMES[e.notes[0].string]} string` : 'Open strings';
  const n = down[0];
  if (down.length === 1) return `${withFinger(n)}, fret ${n.fret}, ${STRING_NAMES[n.string]} string`;
  if (down.some((x) => x.barre)) return `Lay the index finger flat across fret ${down.find((x) => x.barre)!.fret}`;
  return down.map((x) => `${name(x)} ${x.fret} on ${STRING_NAMES[x.string]}`).join(', ');
}

const countingIn = () => transport.countInNumber();
const AHEAD = 2.6; // seconds of warning before a move

/** Which event to call out while the music runs (the next bend, slur, slide or shift, until it is done), and how far off. */
function coming(song: Song, beat: number): string {
  const slurs = slursOf(song);
  const i = eventAt(song, beat + 1e-4);
  for (let k = Math.max(0, i); k < song.events.length; k++) {
    const e = song.events[k];
    const away = (e.start - beat) / transport.bps;
    if (away > AHEAD) return '';
    if (-away > 0.2 && !e.notes.some((n) => n.bend > 0 && beat < n.start + n.duration * 0.7)) continue;
    if (e.notes.some((x) => moveName(x, slurs.get(x.id))) || song.shifts.some((s) => s.event === e.index)) return `${k} ${Math.max(0, k - i)}`;
  }
  return '';
}

function Coming({ song }: { song: Song }) {
  const now = useNow(useCallback((beat: number) => coming(song, beat), [song]));
  if (!now) return null;
  const [k, off] = now.split(' ').map(Number);
  const e = song.events[k];
  const slurs = slursOf(song);
  const n = e.notes.find((x) => moveName(x, slurs.get(x.id)));
  const shift = song.shifts.find((s) => s.event === e.index);
  const slur = n && slurs.get(n.id);
  return (
    <p className="say">
      <b>
        <em className={off ? '' : 'on'}>{off === 0 ? 'Now' : off === 1 ? 'Next' : `In ${off} notes`}</em> {n ? moveName(n, slur) : shiftText(shift!).head}
      </b>
      <span>{n ? (slur?.kind === 'pull' ? howTo(n, slur) : `${sentence({ ...e, notes: [n] })}. ${howTo(n, slur)}`) : `${shiftText(shift!).how}.`}</span>
    </p>
  );
}

export function Say({ song }: { song: Song }) {
  const i = useNow(useCallback((beat: number) => eventAt(song, beat + 1e-4), [song]));
  const counting = useNow(countingIn);
  const { playing, wait } = useTransport();
  if (playing) return counting > 0 ? null : <Coming song={song} />;
  // While the page waits, talk about what to do now; at the very start, about the first note.
  const e = song.events[Math.max(0, i)];
  if (!e) return null;
  const special = e.notes.find((n) => HOW[n.technique]);
  const next = song.events[i + 1];
  const after = next?.notes.find((n) => moveName(n, slursOf(song).get(n.id)));
  const shift = next && song.shifts.find((s) => s.event === next.index);
  const how = special ? howTo(special, slursOf(song).get(special.id)) : '';
  const then = after ? `Next: ${moveName(after, slursOf(song).get(after.id))!.toLowerCase()} ${slursOf(song).get(after.id)?.kind === 'pull' ? 'to' : `with the ${withFinger(after).toLowerCase()},`} fret ${after.fret}.` : shift ? `Next: ${shiftText(shift).head.toLowerCase()}.` : '';
  return (
    <p className="say" aria-live={wait ? 'polite' : 'off'}>
      <b>{sentence(e)}</b>
      {how && <span>{how}</span>}
      {then && <span className="then">{then}</span>}
    </p>
  );
}

/** The count-in, written on the empty bar before the first one. */
export function CountIn() {
  const n = useNow(countingIn);
  return n > 0 ? <div className="countin">{n}</div> : null;
}
