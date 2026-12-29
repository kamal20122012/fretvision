// Scrolling guitar tab synced to the playhead: fret numbers coloured by finger, technique marks (h, p, slides,
// bend arrows, vibrato, P.M.), rhythm bars, measure and section labels. Click a note to jump to it.
import { useEffect, useMemo, useRef } from 'react';
import type { Note, Song } from '../types';
import { FINGER_COLORS, midiName } from '../engine/guitar';
import { transport } from '../audio/transport';
import { bendText } from '../scene/Markers';
import { fingerName, roman, shiftText } from './music';

const LINE = 17;
const TOP = 58;
const PLAYHEAD = 0.26;

export function TabView({ song, zoom }: { song: Song; zoom: number }) {
  const ppb = 64 * zoom;
  const strip = useRef<SVGGElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const width = song.length * ppb + 200;
  const height = TOP + LINE * 5 + 46;

  // Scroll every frame without React re-renders; highlight sounding notes.
  useEffect(() => {
    let raf = 0;
    let lastActive = '';
    const tick = () => {
      const beat = transport.getBeat();
      const w = wrap.current?.clientWidth ?? 800;
      if (strip.current) strip.current.setAttribute('transform', `translate(${w * PLAYHEAD - beat * ppb},0)`);
      const active = song.notes
        .filter((n) => beat >= n.start - 1e-3 && beat < n.start + n.duration)
        .map((n) => n.id)
        .join(',');
      if (active !== lastActive && strip.current) {
        strip.current.querySelectorAll('.tab-note.on').forEach((el) => el.classList.remove('on'));
        for (const id of active ? active.split(',') : []) strip.current.querySelector(`[data-id="${id}"]`)?.classList.add('on');
        lastActive = active;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [song, ppb]);

  const prevOnString = useMemo(() => {
    const map = new Map<number, Note>();
    const last = new Map<number, Note>();
    for (const n of song.notes) {
      const p = last.get(n.string);
      if (p) map.set(n.id, p);
      last.set(n.string, n);
    }
    return map;
  }, [song]);

  const y = (s: number) => TOP + (s - 1) * LINE;
  const measures = Array.from({ length: song.measures + 1 }, (_, i) => i);

  return (
    <div className="tab-wrap" ref={wrap}>
      <svg className="tab" height={height} width="100%">
        <g ref={strip}>
          {/* Staff lines */}
          {[1, 2, 3, 4, 5, 6].map((s) => (
            <line key={s} x1={0} x2={width} y1={y(s)} y2={y(s)} className="tab-line" />
          ))}
          {/* Beats + measures */}
          {Array.from({ length: Math.ceil(song.length) + 1 }, (_, b) => (
            <line key={`b${b}`} x1={b * ppb} x2={b * ppb} y1={y(6) + 12} y2={y(6) + 16} className="tab-beat" />
          ))}
          {measures.map((m) => (
            <g key={`m${m}`}>
              <line x1={m * song.beatsPerMeasure * ppb} x2={m * song.beatsPerMeasure * ppb} y1={y(1)} y2={y(6)} className="tab-bar" />
              {m < song.measures && (
                <text x={m * song.beatsPerMeasure * ppb + 4} y={y(1) - 8} className="tab-measure">
                  {m + 1}
                </text>
              )}
            </g>
          ))}
          {song.sections.map((s) => (
            <text key={s.start} x={s.start * ppb + 22} y={12} className="tab-section">
              {s.name}
            </text>
          ))}

          {/* Position shifts: where the hand moves, and the finger that guides it */}
          {song.shifts.map((s, i) => {
            const x = s.at * ppb + 12;
            const info = shiftText(s);
            // Close together, the labels shorten to the position, then give way to the next one.
            const room = Math.min((song.shifts[i + 1]?.at ?? Infinity) - s.at, s.at - (song.shifts[i - 1]?.at ?? -Infinity)) * ppb;
            const guide = s.guide && room > 110 ? ` ${fingerName(s.guide.finger)} slides` : '';
            if (room < 34 && i % 2) return null;
            return (
              <g key={`s${s.event}`} className="tab-shift">
                <title>{`${info.head}: ${info.how}`}</title>
                <text x={x} y={27} textAnchor="middle">
                  {s.to > s.from ? '↗' : '↘'} {roman(s.to)}
                  {guide}
                </text>
              </g>
            );
          })}

          {/* Notes */}
          {song.notes.map((n) => {
            const x = n.start * ppb + 12;
            const color = FINGER_COLORS[n.finger];
            const label = n.technique === 'dead_note' ? 'x' : n.technique === 'harmonic' ? `<${n.fret}>` : String(n.fret);
            const w = 8 + label.length * 7;
            const prev = prevOnString.get(n.id);
            const px = prev ? prev.start * ppb + 12 : 0;
            return (
              <g
                key={n.id}
                data-id={n.id}
                className="tab-note"
                onClick={() => transport.seek(n.start, true)}
                style={{ ['--c' as string]: color }}
              >
                {(n.technique === 'hammer_on' || n.technique === 'pull_off') && prev && (
                  <g className="tab-tech">
                    <path d={`M ${px + 4} ${y(n.string) - 9} Q ${(px + x) / 2 + 2} ${y(n.string) - 22} ${x} ${y(n.string) - 9}`} />
                    <text x={(px + x) / 2 + 2} y={y(n.string) - 19} textAnchor="middle">
                      {n.technique === 'hammer_on' ? 'h' : 'p'}
                    </text>
                  </g>
                )}
                {n.technique.startsWith('slide') && prev && (
                  <g className="tab-tech">
                    <line
                      x1={px + 10}
                      x2={x - 8}
                      y1={y(n.string) + (n.technique === 'slide_up' ? 5 : -5)}
                      y2={y(n.string) + (n.technique === 'slide_up' ? -5 : 5)}
                    />
                  </g>
                )}
                <rect x={x - w / 2} y={y(n.string) - 8} width={w} height={16} rx={4} className="tab-chip" />
                <text x={x} y={y(n.string) + 4.5} textAnchor="middle" className="tab-fret">
                  {label}
                </text>
                {n.bend > 0 && (
                  <g className="tab-tech">
                    <path
                      d={
                        n.technique === 'bend_release'
                          ? `M ${x + 8} ${y(n.string)} Q ${x + 18} ${y(n.string)} ${x + 18} ${y(1) - 14} Q ${x + 18} ${y(n.string) - 2} ${x + 30} ${y(n.string)}`
                          : `M ${x + 8} ${y(n.string)} Q ${x + 20} ${y(n.string)} ${x + 20} ${y(1) - 14}`
                      }
                      fill="none"
                    />
                    <text x={x + 20} y={y(1) - 18} textAnchor="middle">
                      {bendText(n.bend)}
                    </text>
                  </g>
                )}
                {n.technique === 'vibrato' && (
                  <text x={x + 10} y={y(n.string) - 9} className="tab-tech-text">
                    ~~~
                  </text>
                )}
                {n.technique === 'palm_mute' && (
                  <text x={x} y={y(6) + 30} textAnchor="middle" className="tab-tech-text">
                    P.M.
                  </text>
                )}
                {/* Rhythm: a bar as long as the note */}
                <rect x={x - 3} y={y(6) + 20} width={Math.max(3, n.duration * ppb - 6)} height={3} rx={1.5} className="tab-dur" />
              </g>
            );
          })}
        </g>
      </svg>
      <div className="tab-playhead" style={{ left: `${PLAYHEAD * 100}%` }} />
      <div className="tab-strings">
        {[5, 4, 3, 2, 1, 0].map((k, i) => midiName(song.tuning[k]).replace(/-?\d+$/, '')).map((s, i) => (i === 0 ? s.toLowerCase() : s)).map((s, i) => (
          <span key={i} style={{ top: TOP + i * LINE - 7 }}>
            {s}
          </span>
        ))}
      </div>
    </div>
  );
}
