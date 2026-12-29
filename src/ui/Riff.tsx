// Pictures of a song's opening, drawn from its real notes: a small pitch line for lists, and a strip of tab.
import { useMemo } from 'react';
import type { RawSong } from '../types';
import { FINGER_COLORS } from '../engine/guitar';
import { prepareSong } from '../engine/prepare';

export type RiffNotes = [beat: number, midi: number][];

export function riffOf(raw: RawSong): RiffNotes {
  const bar = (raw.time_signature.beats * 4) / raw.time_signature.beat_unit;
  const at = raw.notes.slice(0, 40).map((n) => [(n.measure - 1) * bar + n.beat - 1, n.midi] as [number, number]);
  const first = at.reduce((m, [b]) => Math.min(m, b), Infinity);
  return at.map(([b, m]) => [b - first, m]);
}

/** The tune's shape: one mark per note, higher notes higher up. */
export function Riff({ notes }: { notes: RiffNotes }) {
  const W = 168;
  const H = 40;
  const shown = notes.slice(0, 40);
  const end = shown.reduce((m, [b]) => Math.max(m, b), 0) || 1;
  const lo = shown.reduce((m, [, p]) => Math.min(m, p), 127);
  const hi = shown.reduce((m, [, p]) => Math.max(m, p), 0);
  const y = (p: number) => H - 5 - ((p - lo) / Math.max(7, hi - lo)) * (H - 10);
  return (
    <svg className="riff" viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden>
      {shown.map(([b, p], i) => (
        <rect key={i} x={1 + (b / end) * (W - 9)} y={y(p) - 2.5} width={7} height={5} rx={2.5} />
      ))}
    </svg>
  );
}

/** The first bars as tab, fingered the way the lesson will show them. */
export function TabStrip({ raw }: { raw: RawSong }) {
  const { notes, bar, end } = useMemo(() => {
    const song = prepareSong({ ...raw, notes: raw.notes.slice(0, 48), sections: [] }, 'strip');
    const from = Math.floor((song.notes[0]?.start ?? 0) / song.beatsPerMeasure) * song.beatsPerMeasure;
    // As many bars as stay readable.
    let bars = 1;
    const count = (b: number) => new Set(song.notes.filter((n) => n.start - from < b * song.beatsPerMeasure).map((n) => n.start)).size;
    while (bars < 4 && count(bars + 1) <= 18 && count(bars + 1) > count(bars)) bars++;
    const span = bars * song.beatsPerMeasure;
    return { notes: song.notes.filter((n) => n.start - from < span - 1e-6).map((n) => ({ ...n, start: n.start - from })), bar: song.beatsPerMeasure, end: span };
  }, [raw]);
  const W = 640;
  const gap = 17;
  const top = 12;
  const x = (b: number) => 18 + (b / end) * (W - 30);
  return (
    <svg className="tabstrip" viewBox={`0 0 ${W} ${top * 2 + gap * 5}`} aria-hidden>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <line key={i} x1={0} x2={W} y1={top + i * gap} y2={top + i * gap} strokeWidth={0.8 + i * 0.22} />
      ))}
      {Array.from({ length: Math.round(end / bar) + 1 }, (_, i) => (
        <line key={`b${i}`} x1={Math.max(1, x(i * bar) - 14)} x2={Math.max(1, x(i * bar) - 14)} y1={top} y2={top + 5 * gap} strokeWidth={1.4} />
      ))}
      {notes.map((n) => {
        const w = n.fret > 9 ? 21 : 16;
        return (
          <g key={n.id}>
            <rect x={x(n.start) - w / 2} y={top + (n.string - 1) * gap - 8} width={w} height={16} rx={8} fill={FINGER_COLORS[n.finger]} />
            <text x={x(n.start)} y={top + (n.string - 1) * gap + 4.2} textAnchor="middle">
              {n.fret}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
