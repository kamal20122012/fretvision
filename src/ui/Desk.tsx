// The desk: the guitar and the page, joined. The same desk carries the landing page, the home page and the lesson.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Song } from '../types';
import { Stage, type StageOptions } from '../scene/Stage';
import { seam, type DeskLayout } from '../scene/seam';
import { setShown, wake } from '../scene/awake';
import { Sheet } from './Sheet';

export const DESK_OPTIONS: StageOptions = { camera: 'page', ghostHand: false, showHand: true, fingerNumbers: true, showPick: true, fretNumbers: true };

const ABOVE = 96; // px kept clear for the sentence in the free views

function measure(w: number, h: number, joined: boolean, reveal: number, quiet?: boolean): DeskLayout {
  if (!joined) {
    const gap = 19;
    return { w, h, vertical: false, joined, seam: Math.round(w * 0.22), mid: h - gap * 4.2, gap };
  }
  if (w < 700 && h > w * 1.05) {
    const s = h * 0.63;
    return { w, h, vertical: true, joined, seam: Math.round(s * reveal), mid: w * 0.33, gap: Math.min(w / 15, s / 22) };
  }
  const gap = Math.min((w * 0.6) / 30, h / (quiet ? 23 : 16.5));
  // Room for the knuckles above; words go below the lines, and a headline needs more of it than a lesson does.
  const mid = quiet ? Math.max(h * 0.4, gap * 9.6) : Math.min(h - gap * 8.6, Math.max(h * 0.54, gap * 10.6));
  return { w, h, vertical: false, joined, seam: Math.round(w * 0.6 * reveal), mid, gap };
}

interface Props {
  song: Song;
  options?: StageOptions;
  zoom?: number;
  /** Start as a bare page and let the guitar grow out of it, after this many seconds. */
  intro?: number;
  onTap?: (beat: number | null) => void;
  /** A picture of the lesson rather than the lesson: only the notes, and on a phone it lets the page scroll. */
  quiet?: boolean;
  children?: ReactNode;
}

export function Desk({ song, options = DESK_OPTIONS, zoom, intro, onTap, quiet, children }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [reveal, setReveal] = useState(intro === undefined ? 1 : 0);
  const joined = options.camera === 'page';

  useLayoutEffect(() => {
    const el = box.current!;
    const read = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    const io = new IntersectionObserver(([e]) => setShown(e.isIntersecting));
    io.observe(el);
    return () => {
      ro.disconnect();
      io.disconnect();
      setShown(true);
    };
  }, []);

  useEffect(() => {
    if (intro === undefined) return;
    let raf = 0;
    const t0 = performance.now() + intro * 1000;
    const tick = () => {
      const t = Math.min(1, Math.max(0, (performance.now() - t0) / 1900));
      setReveal(t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [intro]);

  const layout = useMemo(() => measure(size.w, size.h, joined, reveal, quiet), [size, joined, reveal, quiet]);
  useEffect(() => wake(), [layout, song, zoom]);
  const top = joined ? 0 : ABOVE;
  if (size.w) {
    seam.layout = layout;
    seam.top = top;
  }
  const cut = `linear-gradient(${layout.vertical ? 180 : 90}deg, #000 ${layout.seam - (layout.vertical ? 26 : 44)}px, transparent ${layout.seam - 4}px)${layout.vertical ? '' : ', linear-gradient(0deg, transparent, #000 90px)'}`;

  return (
    <div className={`desk ${joined ? 'joined' : 'free'} ${layout.vertical ? 'vertical' : ''}`} ref={box} style={{ ['--seam' as string]: `${layout.seam}px`, ['--mid' as string]: `${layout.mid}px`, ['--gap' as string]: `${layout.gap}px` }}>
      {size.w > 0 && (
        <>
          <Sheet song={song} layout={layout} zoom={zoom} onTap={onTap} quiet={quiet} />
          <div className="desk-guitar" style={joined ? { maskImage: cut, WebkitMaskImage: cut, maskComposite: 'intersect' } : { top, bottom: 19 * 8, maskImage: 'linear-gradient(0deg, transparent, #000 70px)', WebkitMaskImage: 'linear-gradient(0deg, transparent, #000 70px)' }}>
            <Stage options={options} />
          </div>
        </>
      )}
      {children}
    </div>
  );
}
