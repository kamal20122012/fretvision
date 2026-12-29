// The opening of a song as it is printed: a full-width strip of its real first notes on six lines.
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { prepareSong } from '../engine/prepare';
import type { RawSong } from '../types';

/** As much of a song as a strip needs. */
export type Opening = Pick<RawSong, 'notes' | 'time_signature' | 'tuning' | 'capo'>;

function place(o: Opening): [beat: number, string: number, fret: number][] {
  if (!o.notes.length) return [];
  const song = prepareSong({ title: '', artist: '', tempo: 100, source_kind: 'guitar_tab', warnings: [], ...o, notes: o.notes.slice(0, 40), sections: [] }, 'strip');
  const first = song.notes[0]?.start ?? 0;
  return song.notes.map((n) => [n.start - first, n.string, n.fret]);
}

const PAD = 14;
const G = 11;

export function Strip({ of }: { of: Opening }) {
  const notes = useMemo(() => place(of), [of]);
  const bar = (of.time_signature.beats * 4) / of.time_signature.beat_unit;
  const svg = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(1000);
  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(svg.current!);
    return () => ro.disconnect();
  }, []);
  // Even spacing by time: wide enough to fill the line, but never so tight that two numbers touch.
  const marks = useMemo(() => {
    const beats = [...new Set(notes.map((n) => n[0]))].sort((a, b) => a - b);
    const steps = beats.slice(1).map((b, i) => b - beats[i]);
    const quick = steps.length ? [...steps].sort((a, b) => a - b)[Math.floor(steps.length * 0.15)] : 1;
    const span = (beats[beats.length - 1] ?? 0) + quick;
    const ppb = Math.max(21 / Math.max(0.05, quick), Math.min((width - 24) / span, 64 / Math.max(0.05, quick)));
    return { ppb, bars: Array.from({ length: Math.ceil(span / bar - 0.01) }, (_, i) => (i + 1) * bar) };
  }, [notes, bar, width]);
  const x = (b: number) => 18 + b * marks.ppb;
  return (
    <svg ref={svg} className="strip" height={PAD * 2 + G * 5} width="100%" aria-hidden>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <line key={i} x1="0" x2="100%" y1={PAD + i * G} y2={PAD + i * G} />
      ))}
      {marks.bars.map((b) => (
        <line key={b} className="b" x1={x(b) - 11} x2={x(b) - 11} y1={PAD} y2={PAD + 5 * G} />
      ))}
      {notes.map(([b, s, f], i) => {
        const w = f > 9 ? 17 : 10;
        const y = PAD + (s - 1) * G;
        return (
          <g key={i}>
            <rect x={x(b) - w / 2} y={y - 6} width={w} height={12} />
            <text x={x(b)} y={y} dy=".36em">
              {f}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
