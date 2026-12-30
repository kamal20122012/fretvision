// The page: six printed lines of tab that run into the six strings (scene/seam.ts keeps them aligned).
//
// The next number to play is a solid disc, and stays that same disc all the way: off the paper, along its own string, into
// the ring that waits on its fret, where it turns into the press of a finger as the note sounds. Only one event crosses at a
// time, each leaving as the one before it sounds, so the order is never in doubt. The event after it is marked on the neck,
// smaller, with a dotted line to it. If either is a bend, slur or slide, that movement is drawn and named before it comes.
import { useEffect, useMemo, useRef, useState, type PointerEvent as Down } from 'react';
import type { Note, NoteEvent, Song } from '../types';
import { fingerPressX } from '../scene/choreo';
import { bendPush, stringZ } from '../engine/guitar';
import { findSlurs } from '../engine/expression';
import { transport } from '../audio/transport';
import { awake } from '../scene/awake';
import { eventAt } from '../scene/pose';
import { lineAt, seam, toDesk, type DeskLayout } from '../scene/seam';
import { bendText, moveName } from './music';

const POOL = 26;
const still = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)');

const wordWidths = new Map<string, number>();

const LONGEST = 1.1; // seconds a number may take to cross

/**
 * When each event leaves the page, in beats: as the event before it sounds, or a moment before its own time if that was long
 * ago. The page moves so that every event is at its edge exactly then.
 */
function crossings(song: Song, speed: number) {
  const most = (LONGEST * song.tempo * speed) / 60;
  const starts = song.events.map((e) => e.start);
  return { starts, leaves: starts.map((s, i) => s - Math.min(most, i ? s - starts[i - 1] : most)) };
}

/** Which beat of the page is at its edge when the song is at `beat`. */
function edgeAt({ starts, leaves }: ReturnType<typeof crossings>, beat: number) {
  const n = starts.length;
  if (!n) return beat;
  if (beat <= leaves[0]) return starts[0] - (leaves[0] - beat);
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (leaves[m] <= beat) lo = m;
    else hi = m - 1;
  }
  if (lo === n - 1) return starts[lo] + beat - leaves[lo];
  return starts[lo] + ((beat - leaves[lo]) / Math.max(1e-6, leaves[lo + 1] - leaves[lo])) * (starts[lo + 1] - starts[lo]);
}

const ease = (t: number) => t * t * (3 - 2 * t);

/** Px per beat, wide enough that quick notes stay apart. */
function spacing(song: Song, gap: number, zoom: number) {
  const steps = song.events.slice(1).map((e, i) => e.start - song.events[i].start).filter((d) => d > 0.01).sort((a, b) => a - b);
  const quick = steps[Math.floor(steps.length * 0.12)] ?? 1;
  return Math.min(210, Math.max(gap * 2.1, (gap * 1.25) / quick)) * zoom;
}

const label = (n: Note) => (n.technique === 'dead_note' ? 'x' : String(n.fret));

export function Sheet({ song, layout: l, zoom = 1, onTap, quiet }: { song: Song; layout: DeskLayout; zoom?: number; onTap?: (beat: number | null) => void; quiet?: boolean }) {
  const ppb = spacing(song, l.gap, zoom);
  const strip = useRef<SVGGElement>(null);
  const chips = useRef<(SVGGElement | null)[]>([]);
  const rings = useRef<(SVGGElement | null)[]>([]);
  const wakes = useRef<(SVGLineElement | null)[]>([]);
  const route = useRef<SVGPathElement>(null);
  const guides = useRef<(SVGGElement | null)[]>([]);
  const slurs = useMemo(() => findSlurs(song), [song]);
  const plan = useRef<{ song: Song; speed: number; at: ReturnType<typeof crossings> } | null>(null);
  const edge = (beat: number) => {
    if (!l.joined) return beat;
    const speed = transport.state.speed;
    if (plan.current?.song !== song || plan.current.speed !== speed) plan.current = { song, speed, at: crossings(song, speed) };
    return edgeAt(plan.current.at, beat);
  };
  const [bar, setBar] = useState(0);
  const length = (l.vertical ? l.h : l.w) - l.seam;
  const shownBars = Math.ceil(length / (ppb * song.beatsPerMeasure)) + 2;
  const back = l.joined ? 0 : Math.ceil(l.seam / (ppb * song.beatsPerMeasure)) + 1;

  /** Page coordinates: u along the lines, v across them (v from lineAt, or from `above`). */
  const xy = (u: number, v: number): [number, number] => (l.vertical ? [v, u] : [u, v]);
  const above = (s: number, px: number) => lineAt(l, s) + (l.vertical ? px : -px);
  const P = (u: number, v: number) => xy(u, v).map((n) => n.toFixed(1)).join(' ');

  useEffect(() => {
    let raf = 0;
    let gone = -2;
    const big = l.joined ? 1 : Math.max(1, 14 / (l.gap * 0.5)); // the free views have no lines to fit between
    const r = l.gap * 0.5 * big;
    let fresh = 3; // frames to draw after a render, whatever the clock says
    // Everything that has to be read from the page is read once, here: reading inside the loop would lay the page out again
    // on every frame.
    const printed = [...(strip.current?.querySelectorAll<SVGGElement>('[data-e]') ?? [])].map((g) => ({ g, e: Number(g.dataset.e) }));
    const names = [...(strip.current?.querySelectorAll<SVGTextElement>('.sheet-section') ?? [])].map((t) => ({ t, u: Number(t.dataset.u), w: t.getComputedTextLength() }));
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (fresh > 0) fresh--;
      else if (!awake()) return;
      const beat = transport.getVisualBeat();
      const at = edge(beat);
      const shift = l.seam - at * ppb;
      strip.current?.setAttribute('transform', l.vertical ? `translate(0 ${shift})` : `translate(${shift} 0)`);
      setBar(Math.max(0, Math.floor(at / song.beatsPerMeasure + 1e-6) - back));

      // The name of the part being played holds at the edge of the page until the next one pushes it off.
      names.forEach(({ t, u, w }, i) => {
        const room = names[i + 1] ? names[i + 1].u - u - w - 24 : Infinity;
        const hold = Math.max(0, l.seam + 12 - shift - u);
        t.setAttribute('transform', `translate(${hold} 0)`);
        t.style.opacity = hold > room ? '0' : '1';
      });

      const evs = song.events;
      const next = eventAt(song, beat + 1e-4) + 1;
      // The printed number is the disc once its turn comes, so the page itself lets go of it.
      const letGo = l.joined ? next : -1;
      if (gone !== letGo) {
        gone = letGo;
        for (const { g, e } of printed) g.style.visibility = e <= gone ? 'hidden' : '';
      }

      let used = 0;
      let ringed = 0;
      let waked = 0;
      const put = (n: Note, u: number, v: number, size: number, opacity: number, look: 'next' | 'later' | 'now') => {
        const g = chips.current[used++];
        if (!g) return;
        g.style.display = '';
        g.setAttribute('transform', `translate(${xy(u, v).join(' ')}) scale(${size * big})`);
        g.style.opacity = String(opacity);
        if (g.dataset.look !== look) g.dataset.look = look;
        const t = g.lastElementChild!;
        if (t.textContent !== label(n)) t.textContent = label(n);
      };
      // Where the fingertip presses: just behind the fret wire.
      const placeX = (n: Note) => (n.fret === 0 ? -0.35 : fingerPressX(n.fret, n.finger));
      const spot = (n: Note): [number, number] => {
        const x3 = placeX(n);
        const z = stringZ(n.string, Math.max(0, x3));
        let [x, y] = toDesk(x3, 0.3, z);
        if (!l.joined) {
          // Seen at an angle a disc would hide the finger: it stands beside the fingertip, on the low E side.
          const [qx, qy] = toDesk(x3, 0.3, z + 1);
          const d = Math.hypot(qx - x, qy - y) || 1;
          x += ((qx - x) / d) * r * 1.3;
          y += ((qy - y) / d) * r * 1.3;
        }
        const [u, v] = l.vertical ? [y, x] : [x, y];
        return [Math.max(r + 8, u), v];
      };

      // The one after next, and the way there (an open string needs no hand, so no line leads to it).
      const [e, then] = [evs[next], evs[next + 1]];
      const middle = (x?: NoteEvent) => {
        const pts = x?.notes.filter((n) => n.fret > 0).map(spot) ?? [];
        return pts.length ? ([0, 1].map((i) => pts.reduce((t, p) => t + p[i], 0) / pts.length) as [number, number]) : null;
      };
      const [m1, m2] = [middle(e), middle(then)];
      const far = m1 && m2 ? Math.hypot(m2[0] - m1[0], m2[1] - m1[1]) : 0;
      const linked = then?.notes.some((n) => slurs.has(n.id)); // the slur's own drawing shows the way
      if (m1 && m2 && far > r * 2.4 && !linked) {
        const cut = (from: [number, number], to: [number, number], px: number) => P(from[0] + ((to[0] - from[0]) * px) / far, from[1] + ((to[1] - from[1]) * px) / far);
        route.current?.setAttribute('d', `M${cut(m1, m2, r * 1.7)} L${cut(m2, m1, r * 0.8)}`);
      } else route.current?.setAttribute('d', '');
      for (const n of then?.notes ?? []) if (!e.notes.some((x) => x.string === n.string && x.fret === n.fret)) put(n, ...spot(n), 0.72, 0.95, 'later');

      // Bends, slurs and slides, drawn as the movement itself: under the strings' own side of the ring, where no finger is.
      const tags: [number, number][] = [];
      const guide = (slot: number, ev: NoteEvent | undefined, look: string, only?: 'bend') => {
        const g = guides.current[slot];
        if (!g) return;
        const n = ev?.notes.find((x) => moveName(x, slurs.get(x.id)) && (!only || x.bend > 0));
        if (!n) return void (g.style.display = 'none');
        g.style.display = '';
        g.dataset.look = look;
        const slur = slurs.get(n.id);
        const [path, goal, tag] = [g.children[0], g.children[1], g.children[2]] as [SVGPathElement, SVGCircleElement, SVGGElement];
        const [bx, by] = xy(...spot(n));
        // Which way low E lies on the screen, whatever the view.
        const x3 = placeX(n);
        const z = stringZ(n.string, Math.max(0, x3));
        const [ox, oy] = toDesk(x3, 0.3, z);
        const [qx, qy] = toDesk(x3, 0.3, z + 1);
        const cm = Math.hypot(qx - ox, qy - oy) || 1;
        const [dx, dy] = [(qx - ox) / cm, (qy - oy) / cm];
        let d = '';
        let side = 1; // which side of the string the name stands on
        let [tx, ty] = [bx + dx * r * 3.1, by + dy * r * 3.1];
        goal.style.display = 'none';
        if (n.bend > 0) {
          const push = bendPush(n.string, n.bend) * cm;
          const way = Math.sign(push);
          side = way;
          const [gx, gy] = [bx + dx * push, by + dy * push];
          goal.style.display = '';
          goal.setAttribute('cx', String(gx));
          goal.setAttribute('cy', String(gy));
          goal.setAttribute('r', String(r * 0.55));
          d = `M${bx} ${by} L${gx} ${gy}`;
          path.style.markerStart = n.technique === 'bend' ? '' : 'url(#tip)';
          [tx, ty] = [gx + dx * way * r * 2, gy + dy * way * r * 2];
        } else if (slur) {
          path.style.markerStart = '';
          const [ax, ay] = xy(...spot(slur.from));
          const span = Math.hypot(bx - ax, by - ay);
          const start = slur.kind === 'slide' ? 1.25 : 1.2;
          const bow = slur.kind === 'slide' ? 0 : Math.min(r * 3, span * 0.25 + r);
          const [sx, sy, ex, ey] = [ax + dx * r * start, ay + dy * r * start, bx + dx * r * 1.75, by + dy * r * 1.75];
          const [mx, my] = [(sx + ex) / 2 + dx * bow, (sy + ey) / 2 + dy * bow];
          const lean = 0.3; // the name leans towards the note it belongs to
          d = `M${sx} ${sy} Q${mx} ${my} ${ex} ${ey}`;
          if (slur.kind === 'pull') {
            // Nothing travels in a pull-off. The upper finger flicks sideways off the string: that is the arrow.
            const [nx, ny] = [(ax - bx) / (span || 1), (ay - by) / (span || 1)];
            const at = (n2: number, d2: number) => `${ax + nx * r * n2 + dx * r * d2} ${ay + ny * r * n2 + dy * r * d2}`;
            d += ` M${at(1.2, 0.9)} Q${at(2.1, 0.2)} ${at(2.1, -2)}`;
          }
          [tx, ty] = [mx + (ex - sx) * lean + dx * r * (slur.kind === 'slide' ? 1.4 : 0.8), my + (ey - sy) * lean + dy * r * (slur.kind === 'slide' ? 1.4 : 0.8)];
        }
        path.setAttribute('d', d);
        const text = tag.lastElementChild as SVGTextElement;
        const word = moveName(n, slur)!;
        if (text.textContent !== word) text.textContent = word;
        let w = wordWidths.get(word);
        if (!w) wordWidths.set(word, (w = text.getComputedTextLength() + 20));
        const box = tag.firstElementChild!;
        box.setAttribute('x', String(-w / 2));
        box.setAttribute('width', String(w));
        if (l.vertical) tx += dx * side * (w / 2 - r * 0.6); // beside it on an upright neck, never over the ring
        tx = Math.max(w / 2 + 6, Math.min(l.w - w / 2 - 6, tx));
        for (const [ox2, oy2] of tags) if (Math.abs(ox2 - tx) < 130 && Math.abs(oy2 - ty) < 30) ty = oy2 + 32;
        tags.push([tx, ty]);
        tag.setAttribute('transform', `translate(${tx} ${ty})`);
      };
      const last = evs[next - 1];
      const bending = !!last && beat < last.start + Math.max(...last.notes.map((n) => n.duration));
      guide(0, bending ? last : undefined, 'now', 'bend');
      guide(1, e, 'next');
      guide(2, bending && last.notes.some((n) => n.bend > 0) ? undefined : then, 'later'); // one thing at a time while a bend is held

      // What has just sounded: the disc becomes the press. An open string has no finger to show, so it stays while it rings.
      const running = transport.state.playing || transport.previewing;
      for (let k = Math.max(0, next - 3); k < next; k++)
        for (const n of evs[k].notes) {
          const age = ((beat - n.start) * 60) / (song.tempo * transport.state.speed);
          const same = e?.notes.some((x) => x.string === n.string && x.fret === n.fret);
          // A flash as it sounds, then a small blue number for as long as it is the note being played.
          if (running && age < 0.25) put(n, ...spot(n), 1.25 - age * 2.1, 1, 'now');
          else if (k === next - 1 && !same && beat < n.start + n.duration) put(n, ...spot(n), 0.72, 1, 'now');
        }

      // The next one.
      if (e) {
        const leave = l.joined ? plan.current!.at.leaves[next] : e.start - Math.max(1, song.pulse);
        const p = Math.max(0, Math.min(1, (beat - leave) / Math.max(1e-6, e.start - leave)));
        // It is there a little early and rests in its ring, so the place can be read before the beat.
        const q = still && still.matches ? (p > 0 ? 1 : 0) : ease(Math.min(1, p / 0.82));
        for (const n of e.notes) {
          const [u, v] = spot(n);
          const [cx, cy] = xy(u, v);
          const ring = rings.current[ringed++];
          if (ring) {
            ring.style.display = '';
            // The ring says its fret from the start: the number in flight passes over frets that are not its own.
            ring.setAttribute('transform', `translate(${cx} ${cy})`);
            ring.firstElementChild!.setAttribute('r', String(r * (1.65 - 0.3 * p)));
            const t = ring.lastElementChild!;
            if (t.textContent !== label(n)) t.textContent = label(n);
            // The same note again: the ring itself is what is sounding now.
            const again = evs[next - 1]?.notes.some((x) => x.string === n.string && x.fret === n.fret && beat < x.start + x.duration);
            ring.dataset.look = again ? 'now' : '';
          }
          if (!l.joined) {
            put(n, u, v, 1, 1, 'next');
            continue;
          }
          const line = lineAt(l, n.string);
          const from = l.seam + (e.start - Math.min(at, e.start)) * ppb;
          const cu = from + (u - from) * q;
          const cv = line + (v - line) * q;
          const wake = wakes.current[waked++];
          if (wake) {
            const [x1, y1] = xy(from, line);
            const [x2, y2] = xy(cu, cv);
            wake.style.display = q > 0 ? '' : 'none';
            wake.setAttribute('x1', String(x1));
            wake.setAttribute('y1', String(y1));
            wake.setAttribute('x2', String(x2));
            wake.setAttribute('y2', String(y2));
            wake.style.opacity = String(1 - Math.max(0, (p - 0.7) / 0.3));
          }
          put(n, cu, cv, 1, 1, 'next');
        }
      }
      for (let i = used; i < POOL; i++) if (chips.current[i]) chips.current[i]!.style.display = 'none';
      for (let i = ringed; i < 6; i++) if (rings.current[i]) rings.current[i]!.style.display = 'none';
      for (let i = waked; i < 6; i++) if (wakes.current[i]) wakes.current[i]!.style.display = 'none';
    };
    tick();
    return () => cancelAnimationFrame(raf);
  });

  // Pull the page: the hand follows, and the notes sound as they go by. A tap is passed on.
  const pull = useRef<{ at: number; beat: number; moved: boolean; onPage: number | null } | null>(null);
  const along = (e: Down) => {
    const b = (e.currentTarget as Element).getBoundingClientRect();
    return l.vertical ? e.clientY - b.top : e.clientX - b.left;
  };
  const down = (e: Down) => {
    if (e.button) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const at = along(e);
    const beat = Math.max(0, transport.getBeat());
    pull.current = { at, beat, moved: false, onPage: at > l.seam || !l.joined ? edge(beat) + (at - l.seam) / ppb : null };
  };
  const move = (e: Down) => {
    const p = pull.current;
    if (!p) return;
    const d = along(e) - p.at;
    if (!p.moved && Math.abs(d) < 5) return;
    p.moved = true;
    transport.scrub(p.beat - d / ppb);
  };
  const done = () => {
    const p = pull.current;
    pull.current = null;
    if (p && !p.moved) onTap?.(p.onPage);
  };

  const strings = [1, 2, 3, 4, 5, 6];
  const end = l.vertical ? l.h : l.w;
  const widths = [0, 0.034, 0.042, 0.054, 0.066, 0.078, 0.092].map((r) => Math.max(1.6, r * 2 * seam.k));
  const from = l.joined ? Math.max(0, l.seam - 120) : 0;
  const prev = useMemo(() => {
    const map = new Map<number, Note>();
    const last: (Note | undefined)[] = [];
    for (const n of song.notes) {
      if (last[n.string]) map.set(n.id, last[n.string]!);
      last[n.string] = n;
    }
    return map;
  }, [song]);
  const a = bar * song.beatsPerMeasure;
  const z = (bar + back + shownBars) * song.beatsPerMeasure;
  const seen = song.notes.filter((n) => n.start >= a - 1e-3 && n.start < z);
  const num = l.gap * 0.76;

  return (
    <>
      <svg className="sheet-lines" aria-hidden>
        <defs>
          {strings.map((s) => {
            const [x1, y1] = xy(l.seam - 40, 0);
            const [x2, y2] = xy(l.seam + 70, 0);
            return (
              <linearGradient key={s} id={`line${s}`} gradientUnits="userSpaceOnUse" x1={x1} y1={y1} x2={x2} y2={y2}>
                <stop offset="0" stopColor={s >= 4 ? '#a56a34' : '#8a929c'} />
                <stop offset="1" stopColor="#15171f" />
              </linearGradient>
            );
          })}
        </defs>
        {strings.map((s) => {
          const v = lineAt(l, s);
          const w = l.joined && l.seam > 60 ? widths[s] / 2 : 0.6;
          const t = 0.6;
          return <path key={s} fill={l.joined && l.seam > 60 ? `url(#line${s})` : '#15171f'} d={`M${P(from, v - w)} L${P(l.seam - 30, v - w)} L${P(l.seam + 60, v - t)} L${P(end, v - t)} L${P(end, v + t)} L${P(l.seam + 60, v + t)} L${P(l.seam - 30, v + w)} L${P(from, v + w)} Z`} />;
        })}
      </svg>

      <svg className={`sheet ${quiet ? 'quiet' : ''}`} onPointerDown={down} onPointerMove={move} onPointerUp={done} onPointerCancel={() => (pull.current = null)}>
        <defs>
          <linearGradient id="edge" gradientUnits="userSpaceOnUse" x1={xy(l.seam - 6, 0)[0]} y1={xy(l.seam - 6, 0)[1]} x2={xy(l.seam + 4, 0)[0]} y2={xy(l.seam + 4, 0)[1]}>
            <stop offset="0" stopColor="#000" />
            <stop offset="1" stopColor="#fff" />
          </linearGradient>
          <mask id="page" maskUnits="userSpaceOnUse" x="0" y="0" width={l.w} height={l.h}>
            {l.vertical ? <rect x="0" y={l.joined ? l.seam - 6 : 0} width={l.w} height={end} fill={l.joined ? "url(#edge)" : "#fff"} /> : <rect x={l.joined ? l.seam - 6 : 0} y="0" width={end} height={l.h} fill={l.joined ? "url(#edge)" : "#fff"} />}
          </mask>
        </defs>
        {l.joined ? <rect className="sheet-grab" width="100%" height="100%" /> : <rect className="sheet-grab" x="0" y={l.mid - l.gap * 4.6} width="100%" height={l.gap * 9} />}
        <g mask="url(#page)">
          <g ref={strip}>
            {Array.from({ length: back + shownBars + 1 }, (_, i) => bar + i)
              .filter((m) => m <= song.measures)
              .map((m) => {
                const u = m * song.beatsPerMeasure * ppb - l.gap * 0.85;
                const [x1, y1] = xy(u, lineAt(l, 1));
                const [x2, y2] = xy(u, lineAt(l, 6));
                const [tx, ty] = xy(u, above(1, l.gap * 0.62));
                return (
                  <g key={m}>
                    <line x1={x1} y1={y1} x2={x2} y2={y2} className="sheet-bar" />
                    {m < song.measures && (
                      <text x={tx} y={ty} className="sheet-no" dy={l.vertical ? '.35em' : 0}>
                        {m + 1}
                      </text>
                    )}
                  </g>
                );
              })}
            {!quiet && l.joined && !l.vertical && song.sections
              .filter((s) => s.end > a + 1e-3 && s.start < z)
              .map((s) => {
                const [x, y] = xy(s.start * ppb - l.gap * 0.85, above(1, l.gap * (l.vertical ? 1.5 : 2.5)));
                return (
                  <text key={s.start} data-u={s.start * ppb - l.gap * 0.85} x={x} y={y} className="sheet-section" dy={l.vertical ? '.35em' : 0}>
                    {s.name}
                  </text>
                );
              })}
            {seen.map((n) => {
              const u = n.start * ppb;
              const [x, y] = xy(u, lineAt(l, n.string));
              const p = prev.get(n.id);
              const pu = p ? p.start * ppb : 0;
              const text = label(n);
              const w = num * (0.46 + 0.56 * text.length);
              const o = l.gap * 0.5;
              return (
                <g key={n.id} data-e={n.event}>
                  {(n.technique === 'hammer_on' || n.technique === 'pull_off') && p && (
                    <path className="sheet-mark" d={`M${P(pu + 4, above(n.string, o))} Q${P((pu + u) / 2, above(n.string, o + l.gap * 0.55))} ${P(u - 2, above(n.string, o))}`} />
                  )}
                  {n.technique.startsWith('slide') && p && (
                    <path className="sheet-mark" d={`M${P(pu + w * 0.75, above(n.string, n.technique === 'slide_up' ? -4 : 4))} L${P(u - w * 0.75, above(n.string, n.technique === 'slide_up' ? 4 : -4))}`} />
                  )}
                  {p && slurs.has(n.id) && (
                    <text className="sheet-small" x={xy((pu + u) / 2, above(n.string, o + l.gap * 0.42))[0]} y={xy((pu + u) / 2, above(n.string, o + l.gap * 0.42))[1]} dy={l.vertical ? '.35em' : 0} style={l.vertical ? { textAnchor: 'start' } : undefined}>
                      {l.vertical ? { hammer: 'h', pull: 'p', slide: 'sl' }[slurs.get(n.id)!.kind] : slurs.get(n.id)!.kind}
                    </text>
                  )}
                  <rect className="sheet-gap" x={x - w / 2} y={y - num * 0.55} width={w} height={num * 1.1} />
                  <text x={x} y={y} dy=".36em" fontSize={num} className="sheet-note">
                    {text}
                  </text>
                  {n.bend > 0 && (
                    <>
                      <path className="sheet-mark" d={`M${P(u + w * 0.6, lineAt(l, n.string))} Q${P(u + w * 1.15, lineAt(l, n.string))} ${P(u + w * 1.15, above(1, l.gap * 0.5))} ${n.technique === 'bend_release' ? `Q${P(u + w * 1.2, lineAt(l, n.string))} ${P(u + w * 1.8, lineAt(l, n.string))}` : ''}`} />
                      <text className="sheet-small" x={xy(u + w * 1.15, above(1, l.gap * 0.85))[0]} y={xy(u + w * 1.15, above(1, l.gap * 0.85))[1]} dy={l.vertical ? '.35em' : 0}>
                        {bendText(n.bend)}
                      </text>
                    </>
                  )}
                  {n.technique === 'vibrato' && (
                    <path className="sheet-mark" d={`M${P(u + w * 0.5, above(n.string, o))} ${[1, 2, 3, 4].map((i) => `Q${P(u + w * 0.5 + i * 8 - 4, above(n.string, o + (i % 2 ? 5 : -5)))} ${P(u + w * 0.5 + i * 8, above(n.string, o))}`).join(' ')}`} />
                  )}
                </g>
              );
            })}
          </g>
        </g>
        {!l.joined && <line className="sheet-now" x1={l.seam} x2={l.seam} y1={lineAt(l, 1) - l.gap} y2={lineAt(l, 6) + l.gap} />}
        <defs>
          <marker id="tip" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4.2" markerHeight="4.2" orient="auto-start-reverse">
            <path d="M0 0 L10 5 L0 10 Z" />
          </marker>
        </defs>
        <path ref={route} className="sheet-route" />
        {Array.from({ length: 6 }, (_, i) => (
          <line key={i} ref={(e) => void (wakes.current[i] = e)} className="sheet-wake" style={{ display: 'none' }} />
        ))}
        {Array.from({ length: 6 }, (_, i) => (
          <g key={i} ref={(e) => void (rings.current[i] = e)} className="sheet-ring" style={{ display: 'none' }}>
            <circle />
            <text dy=".36em" fontSize={num} />
          </g>
        ))}
        {[0, 1, 2].map((i) => (
          <g key={i} ref={(e) => void (guides.current[i] = e)} className="sheet-guide" style={{ display: 'none' }}>
            <path markerEnd="url(#tip)" />
            <circle />
            <g>
              <rect y="-14" height="28" rx="5" />
              <text dy=".35em" />
            </g>
          </g>
        ))}
        {Array.from({ length: POOL }, (_, i) => (
          <g key={i} ref={(e) => void (chips.current[i] = e)} className="sheet-chip" style={{ display: 'none' }}>
            <circle r={l.gap * 0.5} />
            <text dy=".36em" fontSize={num * 0.94} />
          </g>
        ))}
      </svg>
    </>
  );
}
