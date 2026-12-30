// The lesson: the desk, one sentence, and a few words to press.
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { RawSong, Song } from '../types';
import { transport } from '../audio/transport';
import { CAMERA_PRESETS, type CameraPreset, type StageOptions } from '../scene/Stage';
import { useNow, useTransport } from '../store';
import { Desk, DESK_OPTIONS } from './Desk';
import { CountIn, Say } from './Say';
import { partAt, partsOf, SongLine } from './SongLine';
import { Speed } from './Speed';
import { More } from './More';

const OPTS_KEY = 'fretvision.view.v2';
const CAMERAS = Object.keys(CAMERA_PRESETS) as CameraPreset[];

/** Repeat the part being played. A song in one piece repeats the bar instead. */
function toggleLoop(song: Song) {
  if (transport.state.loop) return transport.setLoop(null);
  const b = Math.max(0, transport.getBeat());
  const parts = partsOf(song);
  const p = parts[partAt(parts, b)];
  const bar = Math.min(song.measures - 1, Math.floor(b / song.beatsPerMeasure + 1e-6)) * song.beatsPerMeasure;
  transport.setLoop(parts.length > 1 ? { a: p.start, b: p.end } : { a: bar, b: bar + song.beatsPerMeasure });
}

function Bar({ song }: { song: Song }) {
  const n = useNow(useCallback((beat: number) => Math.min(song.measures, Math.floor(Math.max(0, beat) / song.beatsPerMeasure + 1e-6) + 1), [song]));
  return (
    <span className="lesson-bar">
      Bar {n} of {song.measures}
    </span>
  );
}

const ICONS = {
  back: 'M14.5 5.5 8 12l6.5 6.5',
  on: 'M9.5 5.5 16 12l-6.5 6.5',
  repeat: 'M4 12V9.5A3.5 3.5 0 0 1 7.5 6H19m-3-3 3 3-3 3M20 12v2.5a3.5 3.5 0 0 1-3.5 3.5H5m3 3-3-3 3-3',
  wait: 'M8 5v14M16 5v14',
};
const Icon = ({ of }: { of: keyof typeof ICONS }) => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden>
    <path d={ICONS[of]} />
  </svg>
);

export function Player({ song, onBack, onUpdate }: { song: Song; onBack: () => void; onUpdate: (raw: RawSong) => void }) {
  const [options, setOptions] = useState<StageOptions>(() => {
    try {
      return { ...DESK_OPTIONS, ...JSON.parse(localStorage.getItem(OPTS_KEY) ?? '{}') };
    } catch {
      return DESK_OPTIONS;
    }
  });
  const [zoom, setZoom] = useState(1);
  const [more, setMore] = useState(false);
  const st = useTransport();
  const whole = useMemo(() => partsOf(song).length === 1, [song]);
  useEffect(() => localStorage.setItem(OPTS_KEY, JSON.stringify(options)), [options]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === ' ' && t.closest('button, [role=switch]') && !t.closest('.lesson-foot')) return;
      const s = transport.state;
      const act: Record<string, () => void> = {
        ' ': () => transport.toggle(),
        ArrowRight: () => (e.shiftKey ? transport.jumpMeasure(1) : transport.step(1)),
        ArrowLeft: () => (e.shiftKey ? transport.jumpMeasure(-1) : transport.step(-1)),
        Home: () => transport.seek(s.loop?.a ?? 0),
        l: () => toggleLoop(song),
        w: () => transport.setOption('wait', !s.wait),
        m: () => transport.setOption('metronome', !s.metronome),
        '-': () => transport.setSpeed(s.speed - 0.05),
        '+': () => transport.setSpeed(s.speed + 0.05),
        '=': () => transport.setSpeed(s.speed + 0.05),
        h: () => setOptions((o) => ({ ...o, ghostHand: !o.ghostHand })),
      };
      CAMERAS.forEach((camera, i) => (act[String(i + 1)] = () => setOptions((o) => ({ ...o, camera }))));
      const run = act[e.key.length === 1 ? e.key.toLowerCase() : e.key];
      if (!run) return;
      e.preventDefault();
      run();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [song]);

  const tap = (beat: number | null) => {
    if (transport.state.wait || beat === null) transport.toggle();
    else {
      const e = song.events.reduce((best, x) => (Math.abs(x.start - beat) < Math.abs(best.start - beat) ? x : best), song.events[0]);
      if (e) transport.seek(e.start, true);
    }
  };

  return (
    <div className="lesson">
      <header className="lesson-head">
        <button className="text-button" onClick={onBack}>
          Sheets
        </button>
        <h1>
          {song.title}
          {song.artist && <span>{song.artist}</span>}
        </h1>
        <div className="views" role="radiogroup" aria-label="Look from">
          {CAMERAS.map((camera, i) => (
            <button key={camera} role="radio" className="word" aria-checked={options.camera === camera} title={`${CAMERA_PRESETS[camera].hint} (${i + 1})`} onClick={() => setOptions({ ...options, camera })}>
              {CAMERA_PRESETS[camera].label}
            </button>
          ))}
        </div>
        <button className="text-button more-button" aria-expanded={more} onClick={() => setMore((m) => !m)}>
          More
        </button>
      </header>

      <Desk song={song} options={options} zoom={zoom} onTap={tap}>
        <CountIn />
        <Say song={song} />
      </Desk>

      <footer className="lesson-foot">
        <SongLine song={song} />
        <div className="lesson-controls">
          <div className="play">
            <button className="step" aria-label="Previous note" title="Previous note (←)" onClick={() => transport.step(-1)}>
              <Icon of="back" />
            </button>
            <button className="go" title="Space" onClick={() => transport.toggle()}>
              {st.wait ? 'Next note' : st.playing ? 'Pause' : 'Play'}
            </button>
            <button className="step" aria-label="Next note" title="Next note, in slow motion (→)" onClick={() => transport.step(1)}>
              <Icon of="on" />
            </button>
          </div>
          <div className="toggles">
            <button className="toggle" aria-pressed={!!st.loop} title="L" onClick={() => toggleLoop(song)}>
              <Icon of="repeat" />
              Repeat <span>this {whole ? 'bar' : 'part'}</span>
            </button>
            <button className="toggle" aria-pressed={st.wait} title="It stops at every note until you press Space or tap the page (W)" onClick={() => transport.setOption('wait', !st.wait)}>
              <Icon of="wait" />
              Wait <span>for me</span>
            </button>
          </div>
          <Speed />
          <Bar song={song} />
        </div>
      </footer>
      {more && <More song={song} options={options} onOptions={setOptions} zoom={zoom} onZoom={setZoom} onUpdate={onUpdate} onClose={() => setMore(false)} />}
    </div>
  );
}
