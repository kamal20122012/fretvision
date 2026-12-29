// Built-in practice pieces, so the app is useful (and testable) without uploading anything.
// Written as compact rows: measure beat duration string fret [technique] [bendSemitones].
import type { RawNote, RawSong, Technique } from './types';
import { STANDARD_TUNING, openMidi } from './engine/guitar';

function tab(rows: string): RawNote[] {
  return rows
    .trim()
    .split('\n')
    .flatMap((line) => {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 5 || line.trim().startsWith('#')) return [];
      const [m, b, d, s, f, t = 'none', bend = '0'] = parts;
      // Several string:fret pairs in one row ("6:5,5:7,4:7") make a chord.
      const pairs = s.includes(':') ? s.split(',').map((p) => p.split(':').map(Number)) : [[Number(s), Number(f)]];
      return pairs.map(([string, fret]) => ({
        measure: Number(m),
        beat: Number(b),
        duration: Number(d),
        string,
        fret,
        midi: openMidi(STANDARD_TUNING, string, 0) + fret,
        technique: t as Technique,
        bend_semitones: Number(bend),
        tied: false,
      }));
    });
}

const chord = (m: number, b: number, d: number, shape: string, t = 'none') => `${m} ${b} ${d} ${shape} - ${t}`;

function arpeggio(m: number, shape: Record<number, number>): string {
  const strum = chord(m, 1, 1, Object.entries(shape).map(([s, f]) => `${s}:${f}`).join(','));
  const pattern = [3, 2, 1, 2, 3, 2];
  const rows = pattern.map((s, i) => `${m} ${2 + i * 0.5} 0.5 ${s} ${shape[s]}`);
  return [strum, ...rows].join('\n');
}

export const DEMOS: RawSong[] = [
  {
    title: 'Blues Bend Workout',
    artist: 'FretVision exercise',
    tempo: 76,
    time_signature: { beats: 4, beat_unit: 4 },
    tuning: STANDARD_TUNING,
    capo: 0,
    source_kind: 'guitar_tab',
    sections: [
      { name: 'Hammer-ons & a full bend', start_measure: 1, end_measure: 1 },
      { name: 'Pull-offs & bend-release', start_measure: 2, end_measure: 2 },
      { name: 'Slides & B-string bend', start_measure: 3, end_measure: 3 },
      { name: 'Turnaround', start_measure: 4, end_measure: 4 },
    ],
    warnings: [],
    notes: tab(`
      1 1   0.5 4 5
      1 1.5 0.5 4 7 hammer_on
      1 2   0.5 3 5
      1 2.5 0.5 3 7 hammer_on
      1 3   1   3 7 bend 2
      1 4   0.5 2 5
      1 4.5 0.5 2 8 hammer_on
      2 1   0.5 1 8
      2 1.5 0.5 1 5 pull_off
      2 2   0.5 2 8
      2 2.5 0.5 2 5 pull_off
      2 3   1   3 7 bend_release 2
      2 4   1   3 5 vibrato
      3 1   0.5 3 7
      3 1.5 0.5 3 9 slide_up
      3 2   1   2 10 bend 2
      3 3   0.5 1 8
      3 3.5 0.5 2 10
      3 4   0.5 3 9
      3 4.5 0.5 3 7 slide_down
      4 1   0.5 4 7
      4 1.5 0.5 4 5 pull_off
      4 2   0.5 5 7
      4 2.5 0.5 5 5 pull_off
      ${chord(4, 3, 2, '6:5,5:7,4:7', 'vibrato')}
    `),
  },
  {
    title: 'Campfire Changes',
    artist: 'FretVision exercise',
    tempo: 84,
    time_signature: { beats: 4, beat_unit: 4 },
    tuning: STANDARD_TUNING,
    capo: 0,
    source_kind: 'guitar_tab',
    sections: [
      { name: 'C to Am', start_measure: 1, end_measure: 2 },
      { name: 'F barre to G', start_measure: 3, end_measure: 4 },
    ],
    warnings: [],
    notes: tab(
      [
        arpeggio(1, { 5: 3, 4: 2, 3: 0, 2: 1, 1: 0 }),
        arpeggio(2, { 5: 0, 4: 2, 3: 2, 2: 1, 1: 0 }),
        arpeggio(3, { 6: 1, 5: 3, 4: 3, 3: 2, 2: 1, 1: 1 }),
        arpeggio(4, { 6: 3, 5: 2, 4: 0, 3: 0, 2: 0, 1: 3 }),
      ].join('\n'),
    ),
  },
  {
    title: 'Ode to Joy (from notation)',
    artist: 'Ludwig van Beethoven',
    tempo: 100,
    time_signature: { beats: 4, beat_unit: 4 },
    tuning: STANDARD_TUNING,
    capo: 0,
    source_kind: 'other_instrument_notation',
    sections: [
      { name: 'Phrase 1', start_measure: 1, end_measure: 4 },
      { name: 'Phrase 2', start_measure: 5, end_measure: 8 },
    ],
    warnings: ['No tab on this one: the app chose every string, fret and finger itself.'],
    notes: melody([
      // measure: [midi, duration] pairs
      [[64, 1], [64, 1], [65, 1], [67, 1]],
      [[67, 1], [65, 1], [64, 1], [62, 1]],
      [[60, 1], [60, 1], [62, 1], [64, 1]],
      [[64, 1.5], [62, 0.5], [62, 2]],
      [[64, 1], [64, 1], [65, 1], [67, 1]],
      [[67, 1], [65, 1], [64, 1], [62, 1]],
      [[60, 1], [60, 1], [62, 1], [64, 1]],
      [[62, 1.5], [60, 0.5], [60, 2]],
    ]),
  },
  {
    title: 'Flight of the Bumblebee (opening)',
    artist: 'Nikolai Rimsky-Korsakov',
    tempo: 120,
    time_signature: { beats: 2, beat_unit: 4 },
    tuning: STANDARD_TUNING,
    capo: 0,
    source_kind: 'other_instrument_notation',
    sections: [
      { name: 'Buzz in (high)', start_measure: 1, end_measure: 4 },
      { name: 'Buzz in (octave down)', start_measure: 5, end_measure: 8 },
      { name: 'Theme on A', start_measure: 9, end_measure: 12 },
      { name: 'Climb and land', start_measure: 13, end_measure: 17 },
    ],
    warnings: [
      'Opening only, written as a single-line melody an octave below the violin part. The app chose every string, fret and finger.',
      'Bars 13-17 are a short climb to finish the excerpt, not the rest of the piece. Upload a score of the full piece to practise all of it.',
      'The original runs at about ♩ = 150-170. It is set to 120 here; slow it down with the speed slider to learn it.',
    ],
    notes: melody(bumblebee()),
  },
];

/** Flight of the Bumblebee (Rimsky-Korsakov, 1900; public domain): sixteenth-note chromatic runs, 2/4. */
function bumblebee(): [number, number][][] {
  const bar = (...midi: number[]) => midi.map((m): [number, number] => [m, 0.25]);
  const down = (top: number) => bar(top, top - 1, top - 2, top - 3, top - 4, top + 1, top, top - 1);
  const back = (top: number) => bar(top, top - 1, top - 2, top - 3, top - 4, top - 3, top - 2, top - 1);
  const turn = (a: number) => bar(a, a + 1, a, a - 1, a, a + 3, a + 2, a + 1);
  return [
    down(76), back(76), down(76), back(76), // E5 down the chromatic scale and back
    down(64), back(64), down(64), back(64), // the same an octave lower
    down(69), back(69), down(69), back(69), // the theme on A
    turn(69), turn(69),
    bar(69, 70, 69, 68, 69, 70, 71, 72),
    bar(73, 74, 75, 76, 75, 74, 73, 72),
    [[69, 2]],
  ];
}

function melody(measures: [number, number][][]): RawNote[] {
  return measures.flatMap((m, mi) => {
    let beat = 1;
    return m.map(([midi, duration]) => {
      const n: RawNote = { measure: mi + 1, beat, duration, midi, string: 0, fret: -1, technique: 'none', bend_semitones: 0, tied: false };
      beat += duration;
      return n;
    });
  });
}
