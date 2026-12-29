// The lesson: the desk, one sentence, and a few words to press.
import { useEffect, useState } from 'react';
import type { RawSong, Song } from '../types';
import { transport } from '../audio/transport';
import { CAMERA_PRESETS, type CameraPreset, type StageOptions } from '../scene/Stage';
import { useBeat, useTransport } from '../store';
import { Desk, DESK_OPTIONS } from './Desk';
import { CountIn, Say } from './Say';
import { SongLine } from './SongLine';
import { More } from './More';

const OPTS_KEY = 'fretvision.view.v2';
const CAMERAS = Object.keys(CAMERA_PRESETS) as CameraPreset[];

function toggleLoop(song: Song) {
  if (transport.state.loop) return transport.setLoop(null);
  const b = Math.max(0, transport.getBeat());
  const s = song.sections.find((x) => b >= x.start && b < x.end);
  // A whole song in one section isn't worth looping: take the bar instead.
  const bar = Math.min(song.measures - 1, Math.floor(b / song.beatsPerMeasure + 1e-6)) * song.beatsPerMeasure;
  transport.setLoop(s && s.end - s.start < song.length - 1e-3 ? { a: s.start, b: s.end } : { a: bar, b: bar + song.beatsPerMeasure });
}

function Bar({ song }: { song: Song }) {
  const beat = useBeat(100);
  return (
    <span className="lesson-bar">
      Bar {Math.min(song.measures, Math.floor(Math.max(0, beat) / song.beatsPerMeasure + 1e-6) + 1)} of {song.measures}
    </span>
  );
}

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
          <button className="go" onClick={() => transport.toggle()}>
            {st.wait ? 'Next note' : st.playing ? 'Pause' : 'Play'}
          </button>
          <button className="word" aria-pressed={st.wait} title="The page holds at every note until you press Space or tap it" onClick={() => transport.setOption('wait', !st.wait)}>
            Wait for me
          </button>
          <button className="word" aria-pressed={!!st.loop} onClick={() => toggleLoop(song)}>
            Loop
          </button>
          <div className="speed" role="group" aria-label="Speed">
            <button className="word" onClick={() => transport.setSpeed(st.speed - 0.1)} disabled={st.speed <= 0.25}>
              Slower
            </button>
            <output>{Math.round(st.speed * 100)}%</output>
            <button className="word" onClick={() => transport.setSpeed(st.speed + 0.1)} disabled={st.speed >= 1.5}>
              Faster
            </button>
          </div>
          <Bar song={song} />
        </div>
      </footer>
      {more && <More song={song} options={options} onOptions={setOptions} zoom={zoom} onZoom={setZoom} onUpdate={onUpdate} onClose={() => setMore(false)} />}
    </div>
  );
}
