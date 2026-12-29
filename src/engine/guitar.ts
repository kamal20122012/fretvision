// Physical model of the guitar, in centimetres. The neck runs along +x from the nut (x = 0) to the bridge,
// the fretboard surface is y = 0 and the strings sit just above it. String 6 (low E) is at +z (towards the ceiling
// when played), string 1 (high E) at -z. The fretting hand wraps around from the -z (floor) side.

export const STANDARD_TUNING = [40, 45, 50, 55, 59, 64];
export const NUM_FRETS = 20;
export const SCALE = 64.8; // scale length
export const STRING_HEIGHT = 0.32; // string above fretboard at the frets
export const NUT_SPREAD = 3.6; // low E to high E at the nut
export const BRIDGE_SPREAD = 5.3; // low E to high E at the saddle
export const BOARD_HALF_NUT = 2.2; // half fretboard width at the nut
export const BOARD_HALF_END = 2.85; // half fretboard width at the last fret
export const NECK_DEPTH = 2.3; // fretboard surface to the back of the neck

export const FINGER_COLORS: Record<number, string> = {
  0: '#cfd6e0',
  1: '#4cc3ff',
  2: '#5fe08a',
  3: '#ffb347',
  4: '#b993ff',
};
export const FINGER_NAMES = ['Open', 'Index', 'Middle', 'Ring', 'Pinky'];
export const STRING_NAMES = ['', 'high E', 'B', 'G', 'D', 'A', 'low E'];

/** String height above the fretboard plane along its length (action rises towards the bridge). */
export function stringY(x: number) {
  return 0.3 + (0.1 * Math.max(0, x)) / SCALE;
}

export const BOARD_END = fretX(NUM_FRETS) + 1.0;

/** Distance of fret n from the nut. */
export function fretX(n: number): number {
  return SCALE - SCALE / Math.pow(2, n / 12);
}

/** Where a fingertip presses for fret n: a little behind the fret wire. */
export function pressX(fret: number): number {
  if (fret <= 0) return -0.4;
  const a = fretX(fret - 1);
  const b = fretX(fret);
  return b - (b - a) * 0.28;
}

/** Centre of the space between fret n-1 and n (for inlays and markers). */
export function fretCenterX(fret: number): number {
  if (fret <= 0) return -0.6;
  return (fretX(fret - 1) + fretX(fret)) / 2;
}

/** z coordinate of a string at a given x. */
export function stringZ(string: number, x: number): number {
  const t = Math.max(0, Math.min(1, x / SCALE));
  const spread = NUT_SPREAD + (BRIDGE_SPREAD - NUT_SPREAD) * t;
  return spread / 2 - ((6 - string) / 5) * spread;
}

export function boardHalfWidth(x: number): number {
  const t = Math.max(0, Math.min(1, x / fretX(NUM_FRETS)));
  return BOARD_HALF_NUT + (BOARD_HALF_END - BOARD_HALF_NUT) * t;
}

/** Open-string pitch for a string number (1 = high E) under a tuning given low-string-first. */
export function openMidi(tuning: number[], string: number, capo = 0): number {
  return tuning[6 - string] + capo;
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function midiName(midi: number): string {
  return NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
}

export function tuningName(tuning: number[]): string {
  const std = STANDARD_TUNING.every((m, i) => tuning[i] === m);
  if (std) return 'Standard';
  if (tuning[0] === 38 && tuning.slice(1).every((m, i) => m === STANDARD_TUNING[i + 1])) return 'Drop D';
  return tuning.map((m) => NAMES[m % 12]).join(' ');
}

/** How far a string is pushed sideways for a bend (cm, towards low E is positive). The top four go up, the low two go down. */
export const bendPush = (string: number, semitones: number) => (string <= 4 ? 1 : -1) * semitones * 0.6;
