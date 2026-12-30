// The song, part by part. Every part is a stretch of the page as long as it lasts, but never narrower than its name. Tap a
// part to play it from its start; pull along the notes to go anywhere; a repeat is a stretch whose ends can be pulled.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as Down } from 'react';
import type { Song } from '../types';
import { transport } from '../audio/transport';
import { useNow, useTransport } from '../store';

export interface Part {
  name: string;
  start: number;
  end: number;
}

/** The song's parts, end to end, with nothing left out. */
export function partsOf(song: Song): Part[] {
  const s = song.sections.filter((x) => x.start < song.length - 1e-3);
  if (!s.length) return [{ name: '', start: 0, end: song.length }];
  const parts = s.map((x, i) => ({ name: x.name, start: x.start, end: s[i + 1]?.start ?? song.length }));
  if (parts[0].start > 1e-3) parts.unshift({ name: 'Start', start: 0, end: parts[0].start });
  return parts;
}
export const partAt = (parts: Part[], beat: number) => Math.max(0, parts.findLastIndex((p) => beat >= p.start - 1e-3));

export function SongLine({ song }: { song: Song }) {
  const { loop } = useTransport();
  const parts = useMemo(() => partsOf(song), [song]);
  const current = useNow(useCallback((b: number) => partAt(parts, b), [parts]));
  const barNo = useNow(useCallback((b: number) => Math.min(song.measures, Math.floor(Math.max(0, b) / song.beatsPerMeasure + 1e-6) + 1), [song]));
  const scroller = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const here = useRef<HTMLElement>(null);
  const edges = useRef<number[]>([0, 1]); // px: where each part begins, and where the last one ends
  const [, measured] = useState(0);
  const [drag, setDrag] = useState<{ mode: 'seek' | 'new' | 'a' | 'b'; from: number } | null>(null);

  const toX = useCallback(
    (beat: number) => {
      const i = partAt(parts, beat);
      const [a, b] = [edges.current[i] ?? 0, edges.current[i + 1] ?? 0];
      return a + Math.max(0, Math.min(1, (beat - parts[i].start) / (parts[i].end - parts[i].start))) * (b - a);
    },
    [parts],
  );
  const toBeat = (clientX: number) => {
    const x = clientX - row.current!.getBoundingClientRect().left;
    const i = Math.max(0, parts.findLastIndex((_, k) => x >= edges.current[k]));
    const [a, b] = [edges.current[i], edges.current[i + 1]];
    return parts[i].start + Math.max(0, Math.min(1, (x - a) / Math.max(1, b - a))) * (parts[i].end - parts[i].start);
  };
  const snap = (b: number) => Math.min(song.length, Math.round(b / song.beatsPerMeasure) * song.beatsPerMeasure);

  useLayoutEffect(() => {
    const el = row.current!;
    const read = () => {
      const kids = [...el.querySelectorAll<HTMLElement>('.part')];
      const last = kids[kids.length - 1];
      edges.current = [...kids.map((k) => k.offsetLeft), last.offsetLeft + last.offsetWidth];
      measured((n) => n + 1);
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [parts]);

  // The playhead is moved directly: nothing else here changes from one frame to the next.
  useEffect(() => {
    let raf = 0;
    let was = NaN;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const x = toX(Math.max(0, transport.getBeat()));
      if (x !== was && here.current) here.current.style.transform = `translateX(${(was = x)}px)`;
    };
    tick();
    return () => cancelAnimationFrame(raf);
  });

  // On a narrow screen the parts run off the side: bring the one being played into view.
  useEffect(() => {
    const s = scroller.current!;
    if (drag || s.scrollWidth <= s.clientWidth + 1) return;
    s.scrollTo({ left: edges.current[current] - 24, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  const go = (p: Part) => {
    if (transport.state.loop) transport.setLoop({ a: p.start, b: p.end }); // the repeat comes along
    transport.seek(p.start);
  };
  const grab = (mode: 'a' | 'b') => (
    <span
      className={`loop-end ${mode}`}
      onPointerDown={(e) => {
        e.stopPropagation();
        row.current!.setPointerCapture(e.pointerId);
        setDrag({ mode, from: 0 });
      }}
    />
  );
  const press = (e: Down) => {
    if (e.button || (e.target as Element).closest('.part-name')) return;
    row.current!.setPointerCapture(e.pointerId);
    const b = toBeat(e.clientX);
    if (e.shiftKey) return setDrag({ mode: 'new', from: snap(b) });
    setDrag({ mode: 'seek', from: b });
    transport.seek(b);
  };
  const pull = (e: Down) => {
    if (!drag) return;
    const b = toBeat(e.clientX);
    if (drag.mode === 'seek') return transport.seek(b);
    const s = snap(b);
    if (drag.mode === 'new') transport.setLoop({ a: Math.min(drag.from, s), b: Math.max(drag.from, s) });
    else if (loop) transport.setLoop(drag.mode === 'a' ? { a: Math.min(s, loop.b - song.beatsPerMeasure), b: loop.b } : { a: loop.a, b: Math.max(s, loop.a + song.beatsPerMeasure) });
  };
  const single = parts.length === 1;

  return (
    <div className={`parts ${single ? 'single' : ''}`} ref={scroller}>
      <div className="parts-row" ref={row} onPointerDown={press} onPointerMove={pull} onPointerUp={() => setDrag(null)} onPointerCancel={() => setDrag(null)}>
        {parts.map((p, i) => (
          <PartView key={p.start} song={song} part={p} on={i === current} named={!single} onGo={() => go(p)} />
        ))}
        {loop && (
          <div className="loop" style={{ left: toX(loop.a), width: (loop.b >= song.length - 1e-3 ? edges.current[parts.length] : toX(loop.b)) - toX(loop.a) }}>
            {grab('a')}
            {grab('b')}
          </div>
        )}
        <i
          className="here"
          ref={here}
          role="slider"
          tabIndex={-1}
          aria-label="Place in the song"
          aria-valuemin={1}
          aria-valuemax={song.measures}
          aria-valuenow={barNo}
          aria-valuetext={`Bar ${barNo} of ${song.measures}`}
        >
          {drag?.mode === 'seek' && <span>Bar {barNo}</span>}
        </i>
      </div>
    </div>
  );
}

function PartView({ song, part, on, named, onGo }: { song: Song; part: Part; on: boolean; named: boolean; onGo: () => void }) {
  const drawing = useMemo(() => {
    const x = (b: number) => (((b - part.start) / (part.end - part.start)) * 1000).toFixed(1);
    const marks = song.notes.filter((n) => n.start >= part.start - 1e-3 && n.start < part.end - 1e-3).map((n) => `M${x(n.start)} ${n.string * 5}v0.01`).join('');
    let bars = '';
    for (let b = (Math.floor(part.start / song.beatsPerMeasure + 1e-6) + 1) * song.beatsPerMeasure; b < part.end - 1e-3; b += song.beatsPerMeasure) bars += `M${x(b)} 5V30`;
    return { marks, bars };
  }, [song, part]);
  return (
    <div className={`part ${on ? 'on' : ''}`} style={{ flexGrow: part.end - part.start }}>
      {named && (
        <button className="part-name" aria-current={on || undefined} title={`Go to ${part.name}`} onClick={onGo}>
          {part.name}
        </button>
      )}
      <svg viewBox="0 0 1000 35" preserveAspectRatio="none" aria-hidden>
        <path className="lines" d="M0 5H1000M0 10H1000M0 15H1000M0 20H1000M0 25H1000M0 30H1000" />
        <path className="bars" d={drawing.bars} />
        <path className="marks" d={drawing.marks} />
      </svg>
    </div>
  );
}
