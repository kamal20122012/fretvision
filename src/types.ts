// Shared data model. The server returns a RawSong (what Claude read off the page);
// the client turns it into a Song (absolute beat times, every note placed on a string and fret).

export const TECHNIQUES = [
  'none',
  'hammer_on',
  'pull_off',
  'slide_up',
  'slide_down',
  'bend',
  'bend_release',
  'prebend_release',
  'vibrato',
  'palm_mute',
  'harmonic',
  'dead_note',
] as const;
export type Technique = (typeof TECHNIQUES)[number];

export const SOURCE_KINDS = [
  'guitar_tab',
  'guitar_standard_notation',
  'tab_and_notation',
  'other_instrument_notation',
  'chord_chart',
] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

/** One note as read from the page. Times are in the measure grid; string/fret are optional hints. */
export interface RawNote {
  measure: number; // 1-based, in played order (repeats unrolled)
  beat: number; // 1-based position inside the measure, in quarter notes (1, 1.5, 2.25 …)
  duration: number; // quarter notes
  midi: number; // sounding pitch
  string: number; // 1 = high E … 6 = low E, 0 = not given on the page
  fret: number; // -1 = not given on the page
  technique: Technique;
  bend_semitones: number; // for bends: 1 = half step, 2 = full step
  tied: boolean; // continuation of the previous note at this pitch (not re-picked)
}

export interface RawSection {
  name: string;
  start_measure: number;
  end_measure: number;
}

export const TEMPO_UNITS = ['quarter', 'dotted_quarter', 'eighth', 'half'] as const;
export type TempoUnit = (typeof TEMPO_UNITS)[number];

export interface RawSong {
  title: string;
  artist: string;
  tempo: number;
  tempo_unit?: TempoUnit; // which note value the BPM counts (older saved songs don't have it)
  tempo_scale?: number; // the learner's correction (×2, ÷2), stored with the song
  time_signature: { beats: number; beat_unit: number };
  tuning: number[]; // 6 MIDI numbers, low E string first
  capo: number;
  source_kind: SourceKind;
  sections: RawSection[];
  notes: RawNote[];
  warnings: string[];
}

export type Finger = 0 | 1 | 2 | 3 | 4; // 0 = open string, 1 index … 4 pinky

/** A note placed on the instrument, in absolute time (beats from the start, quarter note = 1). */
export interface Note {
  id: number;
  start: number;
  duration: number;
  midi: number;
  string: number; // 1 = high E … 6 = low E
  fret: number; // relative to the capo
  finger: Finger;
  barre: boolean;
  technique: Technique;
  bend: number;
  tied: boolean;
  event: number; // index into Song.events
}

/** Notes that start together: a single note, a double stop or a chord. */
export interface NoteEvent {
  index: number;
  start: number;
  end: number;
  notes: Note[];
  handFret: number; // fret under the index finger (hand position), 1-based
}

export interface Section {
  name: string;
  start: number; // beats
  end: number; // beats
  startMeasure: number;
  endMeasure: number;
}

/** A change of hand position, and how to make it. */
export interface Shift {
  event: number; // the event that needs the new position
  at: number; // its start (beats)
  fromEvent: number; // the last fretted event at the old position
  from: number; // old hand position (index-finger fret)
  to: number; // new hand position
  guide: { finger: Finger; string: number } | null; // a finger that stays on its string and slides
  lead: { finger: Finger; string: number; fret: number }; // the first finger to land at the new position
  fromRest: boolean; // the hand was free (open strings or the start), not fretting at the old position
}

export interface Song {
  id: string;
  title: string;
  artist: string;
  tempo: number; // quarter notes per minute (what the clock runs on)
  tempoMark: { value: number; unit: TempoUnit }; // the tempo as a musician counts it (e.g. ♩. = 46)
  pulse: number; // quarter notes per felt beat (1.5 in 6/8, 1 in 4/4, 2 in 2/2)
  click: number; // quarter notes per metronome click (0.5 in 6/8: counts 1-2-3-4-5-6)
  beatsPerMeasure: number; // in quarter notes
  timeSignature: [number, number];
  tuning: number[]; // low E string first
  capo: number;
  sourceKind: SourceKind;
  notes: Note[];
  events: NoteEvent[];
  sections: Section[];
  shifts: Shift[];
  measures: number;
  length: number; // beats
  warnings: string[];
  raw: RawSong;
  createdAt: number;
}
