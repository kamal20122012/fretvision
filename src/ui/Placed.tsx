// The proof on the landing page: one melody as it is printed for any instrument, and the same notes given a place on the
// guitar. Both are drawn from the built-in lesson that was read from standard notation.
import { useMemo } from 'react';
import type { RawSong } from '../types';
import { prepareSong } from '../engine/prepare';

const STEP = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6]; // semitone → letter (C D E F G A B)
const SHARP = new Set([1, 3, 6, 8, 10]);
/** Diatonic steps above the staff's bottom line (E), guitar music being written an octave up. */
const height = (midi: number) => {
  const m = midi + 12;
  return Math.floor(m / 12) * 7 + STEP[m % 12] - (5 * 7 + 2);
};

export function Placed({ raw }: { raw: RawSong }) {
  const { notes, bar } = useMemo(() => {
    const song = prepareSong(raw, 'placed');
    return { notes: song.notes.filter((n) => n.start < song.beatsPerMeasure * 3), bar: song.beatsPerMeasure };
  }, [raw]);
  const W = 1100;
  const S = 13;
  const G = 21;
  const staff = 96; // bottom line
  const tab = 190; // top line
  const x = (b: number) => 78 + (b / (bar * 3)) * (W - 110);
  const y = (midi: number) => staff - (height(midi) * S) / 2;
  return (
    <svg className="placed" viewBox={`0 0 ${W} ${tab + G * 5 + 14}`} role="img" aria-label="The same melody in standard notation, and as strings and frets">
      {[0, 1, 2, 3, 4].map((i) => (
        <line key={i} x1="0" x2={W} y1={staff - i * S} y2={staff - i * S} />
      ))}
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <line key={i} x1="0" x2={W} y1={tab + i * G} y2={tab + i * G} />
      ))}
      {[1, 2].map((m) => (
        <g key={m}>
          <line x1={x(m * bar) - 20} x2={x(m * bar) - 20} y1={staff} y2={staff - 4 * S} />
          <line x1={x(m * bar) - 20} x2={x(m * bar) - 20} y1={tab} y2={tab + 5 * G} />
        </g>
      ))}
      <text className="clef" x="26" y={staff - S} dy=".33em">
        𝄞
      </text>
      {notes.map((n) => {
        const cx = x(n.start);
        const cy = y(n.midi);
        const h = height(n.midi);
        const down = h >= 4;
        const open = n.duration >= 2;
        const ledgers = [];
        for (let k = -2; k >= h; k -= 2) ledgers.push(k);
        for (let k = 10; k <= h; k += 2) ledgers.push(k);
        const ty = tab + (n.string - 1) * G;
        return (
          <g key={n.id}>
            {ledgers.map((k) => (
              <line key={k} x1={cx - 13} x2={cx + 13} y1={staff - (k * S) / 2} y2={staff - (k * S) / 2} />
            ))}
            {SHARP.has(n.midi % 12) && (
              <text className="sharp" x={cx - 19} y={cy} dy=".34em">
                ♯
              </text>
            )}
            <ellipse className={open ? 'open' : ''} cx={cx} cy={cy} rx="7.6" ry="5.4" transform={`rotate(-20 ${cx} ${cy})`} />
            {n.duration < 4 && <line className="stem" x1={down ? cx - 7 : cx + 7} x2={down ? cx - 7 : cx + 7} y1={cy} y2={down ? cy + 42 : cy - 42} />}
            {n.duration < 1 && <path className="flag" d={down ? `M${cx - 7} ${cy + 42} q12 -8 9 -22` : `M${cx + 7} ${cy - 42} q12 8 9 22`} />}
            {n.duration % 1 === 0.5 && n.duration > 1 && <circle cx={cx + 14} cy={cy - 3} r="2.2" />}
            <rect x={cx - (n.fret > 9 ? 15 : 9)} y={ty - 10} width={n.fret > 9 ? 30 : 18} height="20" />
            <text className="fret" x={cx} y={ty} dy=".36em">
              {n.fret}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
