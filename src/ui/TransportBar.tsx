// Practice controls: timeline with sections and an A–B loop, transport buttons, speed, metronome, count-in.
import { useRef, useState } from 'react';
import type { Song } from '../types';
import { transport } from '../audio/transport';
import { formatTime, useBeat, useTransport } from '../store';
import { tempoText } from './music';

export function Timeline({ song }: { song: Song }) {
  const beat = useBeat(33);
  const { loop } = useTransport();
  const bar = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{
    mode: 'seek' | 'loop';
    from: number;
  } | null>(null);
  const [hover, setHover] = useState<number | null>(null);

  const toBeat = (clientX: number) => {
    const r = bar.current!.getBoundingClientRect();
    const t = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    return t * song.length;
  };
  const snap = (b: number) => Math.round(b / song.beatsPerMeasure) * song.beatsPerMeasure;
  const pct = (b: number) => `${(b / song.length) * 100}%`;

  return (
    <div className="timeline">
      <div
        className="timeline-bar"
        ref={bar}
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          const b = toBeat(e.clientX);
          if (e.shiftKey) {
            setDrag({ mode: 'loop', from: snap(b) });
          } else {
            setDrag({ mode: 'seek', from: b });
            transport.seek(b);
          }
        }}
        onPointerMove={(e) => {
          const b = toBeat(e.clientX);
          setHover(b);
          if (!drag) return;
          if (drag.mode === 'seek') transport.seek(b);
          else {
            const to = snap(b);
            transport.setLoop({
              a: Math.min(drag.from, to),
              b: Math.max(drag.from, to),
            });
          }
        }}
        onPointerUp={() => setDrag(null)}
        onPointerLeave={() => setHover(null)}
      >
        {song.sections.map((s, i) => (
          <div
            key={s.start}
            className={`timeline-section ${i % 2 ? 'odd' : ''} ${beat >= s.start && beat < s.end ? 'on' : ''}`}
            style={{ left: pct(s.start), width: pct(s.end - s.start) }}
            onDoubleClick={() => transport.setLoop({ a: s.start, b: s.end })}
            title={`${s.name}: double-click to loop`}
          >
            <span>{s.name}</span>
          </div>
        ))}
        {Array.from({ length: song.measures - 1 }, (_, i) => (
          <div key={i} className="timeline-tick" style={{ left: pct((i + 1) * song.beatsPerMeasure) }} />
        ))}
        {song.events.map((e) => (
          <div key={e.index} className="timeline-note" style={{ left: pct(e.start) }} />
        ))}
        {loop && <div className="timeline-loop" style={{ left: pct(loop.a), width: pct(loop.b - loop.a) }} />}
        <div className="timeline-done" style={{ width: pct(Math.max(0, beat)) }} />
        <div className="timeline-head" style={{ left: pct(Math.max(0, beat)) }} />
        {hover !== null && (
          <div className="timeline-hover" style={{ left: pct(hover) }}>
            Bar {Math.floor(hover / song.beatsPerMeasure) + 1}
          </div>
        )}
      </div>
    </div>
  );
}

function Icon({ d, size = 18 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d={d} />
    </svg>
  );
}

const I = {
  play: 'M8 5.14v13.72a1 1 0 0 0 1.52.85l10.6-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14z',
  pause: 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z',
  stepBack: 'M6 6h2v12H6zM9.5 12l8.5 6V6z',
  stepFwd: 'M16 6h2v12h-2zM6 18l8.5-6L6 6z',
  barBack: 'M11 18V6l-8.5 6 8.5 6zm.5-6 8.5 6V6l-8.5 6z',
  barFwd: 'M4 18l8.5-6L4 6v12zm9-12v12l8.5-6L13 6z',
  secBack: 'M6 6h2v12H6zm3.5 6 8.5 6V6l-8.5 6zM3 6h2v12H3z',
  secFwd: 'M16 6h2v12h-2zM6 18l8.5-6L6 6zm13-12h2v12h-2z',
  loop: 'M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z',
  metro: 'M12 2 6 22h12L12 2zm0 5.5 3.6 12.5H8.4L12 7.5zM12 11l4-4',
  restart: 'M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z',
};

export function TransportBar({ song }: { song: Song }) {
  const st = useTransport();
  const beat = useBeat(50);
  const bpm = song.beatsPerMeasure;
  const measure = Math.floor(Math.max(0, beat) / bpm + 1e-6) + 1;
  const clicksPerBar = Math.max(1, Math.round(bpm / song.click));
  const perPulse = Math.max(1, Math.round(song.pulse / song.click));
  const beatIn = Math.floor((Math.max(0, beat) - (measure - 1) * bpm) / song.click + 1e-6) + 1;
  const spb = 60 / (song.tempo * st.speed);
  const section = song.sections.findIndex((s) => beat >= s.start && beat < s.end);

  const gotoSection = (dir: 1 | -1) => {
    const cur = section < 0 ? 0 : section;
    const s = song.sections[cur];
    const target = dir < 0 && s && beat - s.start > 1 ? cur : Math.max(0, Math.min(song.sections.length - 1, cur + dir));
    const sec = song.sections[target];
    if (!sec) return;
    if (st.loop) transport.setLoop({ a: sec.start, b: sec.end });
    transport.seek(sec.start);
  };

  return (
    <div className="transport">
      <Timeline song={song} />
      <div className="transport-row">
        <div className="transport-left">
          <div className="transport-pos">
            <div className="pos-big">
              Bar <b>{measure}</b>
              <span className="pos-beat">
                {Array.from({ length: clicksPerBar }, (_, i) => (
                  <i
                    key={i}
                    className={`${i % perPulse === 0 ? 'pulse' : 'sub'} ${i > 0 && i % perPulse === 0 && perPulse > 1 ? 'gap' : ''} ${
                      i + 1 === beatIn && st.playing ? 'on' : i + 1 === beatIn ? 'cur' : ''
                    }`}
                  />
                ))}
              </span>
            </div>
            <div className="pos-small">
              {formatTime(Math.max(0, beat) * spb)} / {formatTime(song.length * spb)}
            </div>
          </div>

          <div className="transport-practice">
            <button
              className={`toggle ${st.loop ? 'on' : ''}`}
              title="Loop the current section (L). Shift-drag on the timeline to loop any bars."
              onClick={() => {
                if (st.loop) transport.setLoop(null);
                else {
                  const s = song.sections[Math.max(0, section)] ?? {
                    start: 0,
                    end: song.length,
                  };
                  transport.setLoop({ a: s.start, b: s.end });
                }
              }}
            >
              <Icon d={I.loop} size={16} /> Loop
            </button>
            <button
              className={`toggle ${st.metronome ? 'on' : ''}`}
              title="Metronome (M)"
              onClick={() => transport.setOption('metronome', !st.metronome)}
            >
              <Icon d={I.metro} size={16} /> Click
            </button>
            <button
              className={`toggle ${st.countIn ? 'on' : ''}`}
              title="One bar of clicks before playing"
              onClick={() => transport.setOption('countIn', !st.countIn)}
            >
              Count-in
            </button>
            <button
              className={`toggle ${st.autoSlowdown ? 'on' : ''}`}
              title="Speed trainer: each loop pass plays 5% faster, up to 100%"
              onClick={() => transport.setOption('autoSlowdown', !st.autoSlowdown)}
            >
              Trainer
            </button>
          </div>
        </div>

        <div className="transport-buttons">
          <button
            className="tbtn"
            title="Back to start of section (Shift+←… or Home)"
            aria-label="Back to start of section (Shift+←… or Home)"
            onClick={() => gotoSection(-1)}
          >
            <Icon d={I.secBack} />
          </button>
          <button className="tbtn" title="Back one bar (Shift+←)" aria-label="Back one bar (Shift+←)" onClick={() => transport.jumpMeasure(-1)}>
            <Icon d={I.barBack} />
          </button>
          <button className="tbtn" title="Previous note (←)" aria-label="Previous note (←)" onClick={() => transport.step(-1)}>
            <Icon d={I.stepBack} />
          </button>
          <button className="tbtn play" title="Play / pause (Space)" aria-label="Play / pause (Space)" onClick={() => transport.toggle()}>
            <Icon d={st.playing ? I.pause : I.play} size={26} />
          </button>
          <button className="tbtn" title="Next note (→)" aria-label="Next note (→)" onClick={() => transport.step(1)}>
            <Icon d={I.stepFwd} />
          </button>
          <button className="tbtn" title="Forward one bar (Shift+→)" aria-label="Forward one bar (Shift+→)" onClick={() => transport.jumpMeasure(1)}>
            <Icon d={I.barFwd} />
          </button>
          <button className="tbtn" title="Next section" aria-label="Next section" onClick={() => gotoSection(1)}>
            <Icon d={I.secFwd} />
          </button>
        </div>

        <div className="transport-opts">
          <div className="speed">
            <label className="speed-label" htmlFor="speed">
              Speed
            </label>
            <input
              id="speed"
              type="range"
              min={0.25}
              max={1.5}
              step={0.05}
              value={st.speed}
              onChange={(e) => transport.setSpeed(Number(e.target.value))}
            />
            <span className="speed-val">{Math.round(st.speed * 100)}%</span>
            <span className="speed-bpm">{tempoText(song, st.speed)}</span>
            <div className="chips">
              {[0.5, 0.75, 1].map((s) => (
                <button key={s} className={`chip ${Math.abs(st.speed - s) < 0.01 ? 'on' : ''}`} onClick={() => transport.setSpeed(s)}>
                  {s * 100}%
                </button>
              ))}
            </div>
          </div>
          <span className="volume-wrap" title="Volume">
            <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
              <path d="M4 9v6h4l5 4V5L8 9H4zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4z" fill="currentColor" />
            </svg>
            <input
              aria-label="Volume"
              className="volume"
              type="range"
              min={0}
              max={1.2}
              step={0.05}
              value={st.volume}
              title="Volume"
              onChange={(e) => transport.setVolume(Number(e.target.value))}
            />
          </span>
        </div>
      </div>
    </div>
  );
}
