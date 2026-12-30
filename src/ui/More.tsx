// Everything a lesson can do that doesn't need to be on screen while you play.
import { useEffect, useRef } from 'react';
import type { RawSong, Song, TempoUnit } from '../types';
import { transport } from '../audio/transport';
import { useTransport } from '../store';
import type { StageOptions } from '../scene/Stage';
import { UNIT_SYMBOL } from './music';

const KEYS: [string, string][] = [
  ['Space', 'Play, pause, or next note when the page waits'],
  ['← →', 'One note back or on'],
  ['Shift ← →', 'One bar back or on'],
  ['Home', 'Back to the start'],
  ['W', 'Wait for me'],
  ['L', 'Repeat this part'],
  ['− +', 'Slower or faster'],
  ['M', 'Metronome'],
  ['1 to 5', 'Where you look from'],
  ['H', 'See through the hand'],
];

function Switch({ on, onChange, children }: { on: boolean; onChange: (v: boolean) => void; children: string }) {
  return (
    <label className="switch">
      {children}
      <input type="checkbox" role="switch" checked={on} onChange={(e) => onChange(e.target.checked)} />
      <span className="track" />
    </label>
  );
}

interface Props {
  song: Song;
  options: StageOptions;
  onOptions: (o: StageOptions) => void;
  zoom: number;
  onZoom: (z: number) => void;
  onUpdate: (raw: RawSong) => void;
  onClose: () => void;
}

export function More({ song, options, onOptions, zoom, onZoom, onUpdate, onClose }: Props) {
  const st = useTransport();
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    box.current?.focus();
    const out = (e: PointerEvent) => !(e.target as Element).closest('.more, .more-button') && onClose();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('pointerdown', out);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', out);
      window.removeEventListener('keydown', esc);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const set = (p: Partial<StageOptions>) => onOptions({ ...options, ...p });
  const compound = Math.abs(song.pulse - song.click * 3) < 1e-6;
  const units: TempoUnit[] = compound ? ['dotted_quarter', 'eighth', 'quarter'] : ['quarter', 'half', 'eighth'];
  const scale = song.raw.tempo_scale || 1;
  const fix = (p: Partial<RawSong>) => onUpdate({ ...song.raw, ...p });

  return (
    <aside className="more" ref={box} tabIndex={-1} aria-label="More">
      <h2>Show</h2>
      <Switch on={options.showHand} onChange={(v) => set({ showHand: v })}>The hand</Switch>
      <Switch on={options.ghostHand} onChange={(v) => set({ ghostHand: v })}>See through the hand</Switch>
      <Switch on={options.fingerNumbers} onChange={(v) => set({ fingerNumbers: v })}>Numbers on the fingers</Switch>
      <Switch on={options.fretNumbers} onChange={(v) => set({ fretNumbers: v })}>Fret numbers</Switch>
      <Switch on={options.showPick} onChange={(v) => set({ showPick: v })}>The pick</Switch>

      <h2>Keep time</h2>
      <Switch on={st.countIn} onChange={(v) => transport.setOption('countIn', v)}>Count me in</Switch>
      <Switch on={st.metronome} onChange={(v) => transport.setOption('metronome', v)}>Metronome</Switch>
      <Switch on={st.autoSlowdown} onChange={(v) => transport.setOption('autoSlowdown', v)}>A little faster each repeat</Switch>
      <label className="slide">
        Volume
        <input type="range" min={0} max={1.2} step={0.05} value={st.volume} onChange={(e) => transport.setVolume(Number(e.target.value))} />
      </label>
      <label className="slide">
        Space between notes
        <input type="range" min={0.6} max={2} step={0.1} value={zoom} onChange={(e) => onZoom(Number(e.target.value))} />
      </label>

      <h2>Sounds too fast or slow?</h2>
      <p>The page says {song.raw.tempo}. What does it count?</p>
      <div className="picks">
        {units.map((u) => (
          <button key={u} aria-pressed={song.tempoMark.unit === u} onClick={() => fix({ tempo_unit: u })}>
            {UNIT_SYMBOL[u]} = {Math.round(song.raw.tempo * scale)}
          </button>
        ))}
        <button onClick={() => fix({ tempo_scale: scale / 2 })}>Halve it</button>
        <button onClick={() => fix({ tempo_scale: scale * 2 })}>Double it</button>
        {scale !== 1 && <button onClick={() => fix({ tempo_scale: 1 })}>As printed</button>}
      </div>

      {song.warnings.length > 0 && (
        <>
          <h2>Notes from reading your page</h2>
          <ul>
            {song.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </>
      )}

      <div className="keys-list">
        <h2>Keys</h2>
        <dl>
          {KEYS.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </aside>
  );
}
