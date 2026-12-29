// Songs that arrive from outside the app's own reader (the MCP connector, where the user's own Claude or ChatGPT
// does the reading): a compact one-line-per-note format that is cheap for a chat model to write, and a check that
// whatever arrives is a song the app can play.
import { SOURCE_KINDS, TECHNIQUES, TEMPO_UNITS, type RawNote, type RawSong, type Technique } from '../types.js';

export { STANDARD_TUNING } from '../engine/guitar.js';

export const NOTES_TEXT_HELP = `One note per line: measure beat duration midi string fret [technique] [bend_semitones] [tied]
- measure: 1-based, in played order (repeats unrolled). beat: 1-based position in the measure in quarter notes (1, 1.5, 2.25 …).
- duration in quarter notes (eighth 0.5, sixteenth 0.25, dotted quarter 1.5, triplet eighth 0.3333). midi: sounding pitch.
- string 1 = high E … 6 = low E and fret as printed in tab; write "0 -1" when the page has no tab (the app picks fingerings).
- technique: one of ${TECHNIQUES.join(', ')} (default none). bend_semitones: 1 = half, 2 = full (default 0). Add "tied" for a tie continuation.
- Notes of a chord share measure and beat, one line each. Example:
  1 1 0.5 64 1 0
  1 1.5 0.5 67 1 3 hammer_on
  2 1 2 52 4 2 none 0
  2 1 2 59 2 0`;

/** Parse the compact notes format. Throws with the line number on a malformed line. */
export function parseNotesText(text: string): RawNote[] {
  const notes: RawNote[] = [];
  text.split('\n').forEach((line, i) => {
    const t = line.trim();
    if (!t || t.startsWith('#')) return;
    const p = t.split(/[\s,]+/);
    if (p.length < 6) throw new Error(`notes_text line ${i + 1}: expected at least 6 values, got "${t}"`);
    const [m, b, d, midi, s, f] = p.slice(0, 6).map(Number);
    let technique: Technique = 'none';
    let bend = 0;
    let tied = false;
    for (const extra of p.slice(6)) {
      if ((TECHNIQUES as readonly string[]).includes(extra)) technique = extra as Technique;
      else if (/^tied?$|^true$/i.test(extra)) tied = true;
      else if (Number.isFinite(Number(extra))) bend = Number(extra);
      else throw new Error(`notes_text line ${i + 1}: unknown value "${extra}"`);
    }
    if (![m, b, d, midi, s, f].every(Number.isFinite)) throw new Error(`notes_text line ${i + 1}: not a number in "${t}"`);
    notes.push({ measure: m, beat: b, duration: d, midi, string: s, fret: f, technique, bend_semitones: bend, tied });
  });
  return notes;
}

/** Problems that would stop the app from playing a song (empty list = fine). */
export function songProblems(song: RawSong): string[] {
  const out: string[] = [];
  if (!song.title?.trim()) out.push('title is empty');
  if (!(song.tempo > 10 && song.tempo < 400)) out.push(`tempo ${song.tempo} is outside 10–400`);
  if (!TEMPO_UNITS.includes(song.tempo_unit ?? 'quarter')) out.push(`tempo_unit "${song.tempo_unit}" is not one of ${TEMPO_UNITS.join(', ')}`);
  if (!SOURCE_KINDS.includes(song.source_kind)) out.push(`source_kind "${song.source_kind}" is not one of ${SOURCE_KINDS.join(', ')}`);
  const ts = song.time_signature;
  if (!ts || !(ts.beats >= 1 && ts.beats <= 16) || ![1, 2, 4, 8, 16].includes(ts.beat_unit)) out.push('time_signature is invalid');
  if (!Array.isArray(song.tuning) || song.tuning.length !== 6 || !song.tuning.every((n) => n >= 20 && n <= 80)) out.push('tuning must be six MIDI numbers, low string first');
  if (!(song.capo >= 0 && song.capo <= 12)) out.push('capo must be 0–12');
  if (!song.notes.length) out.push('there are no notes');
  if (song.notes.length > 5000) out.push(`${song.notes.length} notes is too many (max 5000); send fewer measures`);
  song.notes.forEach((n, i) => {
    if (out.length > 12) return;
    const where = `note ${i + 1} (measure ${n.measure} beat ${n.beat})`;
    if (!(n.measure >= 1) || !(n.beat >= 1) || !(n.duration > 0)) out.push(`${where}: measure, beat and duration must be ≥ 1, ≥ 1, > 0`);
    if (!(n.midi >= 20 && n.midi <= 100)) out.push(`${where}: midi ${n.midi} is out of range`);
    if (!(n.string >= 0 && n.string <= 6)) out.push(`${where}: string must be 0–6`);
    if (!(n.fret >= -1 && n.fret <= 24)) out.push(`${where}: fret must be -1–24`);
    if (!TECHNIQUES.includes(n.technique)) out.push(`${where}: unknown technique "${n.technique}"`);
  });
  return out;
}
