// The whole song on six small lines: every note a mark on its own string. Drag along it to go anywhere; a loop is a stretch
// of it, with ends that can be pulled.
import { useMemo, useRef, useState } from 'react';
import type { Song } from '../types';
import { transport } from '../audio/transport';
import { useBeat, useTransport } from '../store';

export function SongLine({ song }: { song: Song }) {
  const beat = Math.max(0, useBeat(33));
  const { loop } = useTransport();
  const box = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ mode: 'seek' | 'new' | 'a' | 'b'; from: number } | null>(null);
  const pct = (b: number) => `${(b / song.length) * 100}%`;
  const at = (x: number) => {
    const r = box.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (x - r.left) / r.width)) * song.length;
  };
  const snap = (b: number) => Math.min(song.length, Math.round(b / song.beatsPerMeasure) * song.beatsPerMeasure);
  const marks = useMemo(() => song.notes.map((n) => `M${((n.start / song.length) * 1000).toFixed(2)} ${n.string * 5}v0.01`).join(''), [song]);
  const bars = useMemo(() => Array.from({ length: Math.max(0, song.measures - 1) }, (_, i) => `M${(((i + 1) * song.beatsPerMeasure) / song.length) * 1000} 5V30`).join(''), [song]);

  const grab = (mode: 'a' | 'b') => (
    <span
      className={`loop-end ${mode}`}
      onPointerDown={(e) => {
        e.stopPropagation();
        box.current!.setPointerCapture(e.pointerId);
        setDrag({ mode, from: 0 });
      }}
    />
  );
  return (
    <div
      className="songline"
      ref={box}
      role="slider"
      aria-label="Place in the song"
      aria-valuemin={1}
      aria-valuemax={song.measures}
      aria-valuenow={Math.min(song.measures, Math.floor(beat / song.beatsPerMeasure) + 1)}
      aria-valuetext={`Bar ${Math.min(song.measures, Math.floor(beat / song.beatsPerMeasure) + 1)} of ${song.measures}`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        const b = at(e.clientX);
        if (e.shiftKey) setDrag({ mode: 'new', from: snap(b) });
        else {
          setDrag({ mode: 'seek', from: b });
          transport.seek(b);
        }
      }}
      onPointerMove={(e) => {
        if (!drag) return;
        const b = at(e.clientX);
        if (drag.mode === 'seek') return transport.seek(b);
        const s = snap(b);
        if (drag.mode === 'new') transport.setLoop({ a: Math.min(drag.from, s), b: Math.max(drag.from, s) });
        else if (loop) transport.setLoop(drag.mode === 'a' ? { a: Math.min(s, loop.b - song.beatsPerMeasure), b: loop.b } : { a: loop.a, b: Math.max(s, loop.a + song.beatsPerMeasure) });
      }}
      onPointerUp={() => setDrag(null)}
      onPointerCancel={() => setDrag(null)}
    >
      <div className="songline-names">
        {song.sections.map((s) => (
          <span key={s.start} style={{ left: pct(s.start), maxWidth: pct(s.end - s.start) }} className={beat >= s.start && beat < s.end ? 'on' : ''}>
            {s.name}
          </span>
        ))}
      </div>
      <div className="songline-page">
        <svg viewBox="0 0 1000 35" preserveAspectRatio="none" aria-hidden>
          <path className="lines" d={[5, 10, 15, 20, 25, 30].map((y) => `M0 ${y}H1000`).join('')} />
          <path className="bars" d={bars} />
          <path className="marks" d={marks} />
        </svg>
        {loop && (
          <div className="loop" style={{ left: pct(loop.a), width: pct(loop.b - loop.a) }}>
            {grab('a')}
            {grab('b')}
          </div>
        )}
        <i className="here" style={{ left: pct(beat) }} />
      </div>
    </div>
  );
}
