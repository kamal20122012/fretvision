// The practice screen. Left: the lesson (what to do now, then the sections). Centre: the 3D stage over the scrolling tab.
// Bottom: the transport. Camera angles sit in the top bar; the rest of the view settings are in a menu.
import { useEffect, useRef, useState } from 'react';
import type { Song } from '../types';
import { transport } from '../audio/transport';
import { Stage, type CameraPreset, type StageOptions } from '../scene/Stage';
import { TabView } from './TabView';
import { TransportBar } from './TransportBar';
import { CameraSwitch, CoachCard, CountIn, FingerKey, SectionsPanel, ViewMenu } from './Panels';
import { tuningName } from '../engine/guitar';
import type { RawSong, TempoUnit } from '../types';
import { UNIT_SYMBOL, tempoText } from './music';

const OPTS_KEY = 'fretvision.view.v1';
const DEFAULT_OPTS: StageOptions = {
  camera: 'tab',
  follow: true,
  ghostHand: false,
  showHand: true,
  fingerLabels: true,
  showPick: true,
  fretNumbers: true,
};

function TempoChip({ song, onUpdate }: { song: Song; onUpdate: (raw: RawSong) => void }) {
  const [open, setOpen] = useState(false);
  const compound = Math.abs(song.pulse - song.click * 3) < 1e-6;
  const units: TempoUnit[] = compound ? ['dotted_quarter', 'eighth', 'quarter'] : ['quarter', 'half', 'eighth'];
  const scale = song.raw.tempo_scale || 1;
  const set = (patch: Partial<RawSong>) => onUpdate({ ...song.raw, ...patch });
  const quarter = Math.round(song.tempo);
  return (
    <span className="tempo-wrap">
      <button className="tempo-chip" title="Tempo: click to correct it" onClick={() => setOpen((o) => !o)}>
        {tempoText(song)}
      </button>
      {open && (
        <div className="tempo-pop" onMouseLeave={() => setOpen(false)}>
          <div className="tempo-pop-title">The page says {song.raw.tempo}. It counts…</div>
          <div className="tempo-units">
            {units.map((u) => (
              <button key={u} className={song.tempoMark.unit === u ? 'on' : ''} onClick={() => set({ tempo_unit: u })}>
                {UNIT_SYMBOL[u]} = {Math.round(song.raw.tempo * scale)}
              </button>
            ))}
          </div>
          <div className="tempo-units">
            <button onClick={() => set({ tempo_scale: scale / 2 })}>Half as fast</button>
            <button onClick={() => set({ tempo_scale: scale * 2 })}>Twice as fast</button>
            {scale !== 1 && <button onClick={() => set({ tempo_scale: 1 })}>As printed</button>}
          </div>
          <div className="tempo-pop-note">
            {song.timeSignature[0]}/{song.timeSignature[1]}: {Math.round(song.beatsPerMeasure / song.pulse)} beats a bar
            {compound ? ', each split in 3' : ''} · ♩ = {quarter}
          </div>
        </div>
      )}
    </span>
  );
}

export function Player({ song, onBack, onUpdate }: { song: Song; onBack: () => void; onUpdate: (raw: RawSong) => void }) {
  const [options, setOptions] = useState<StageOptions>(() => {
    try {
      return { ...DEFAULT_OPTS, ...JSON.parse(localStorage.getItem(OPTS_KEY) ?? '{}') };
    } catch {
      return DEFAULT_OPTS;
    }
  });
  const [zoom, setZoom] = useState(1);
  const [showWarnings, setShowWarnings] = useState(song.warnings.length > 0);

  useEffect(() => localStorage.setItem(OPTS_KEY, JSON.stringify(options)), [options]);

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea')) return;
      const st = transport.state;
      switch (e.key) {
        case ' ':
          e.preventDefault();
          transport.toggle();
          break;
        case 'ArrowRight':
          e.preventDefault();
          if (e.shiftKey) transport.jumpMeasure(1);
          else transport.step(1);
          break;
        case 'ArrowLeft':
          e.preventDefault();
          if (e.shiftKey) transport.jumpMeasure(-1);
          else transport.step(-1);
          break;
        case 'Home':
          transport.seek(st.loop?.a ?? 0);
          break;
        case 'l':
        case 'L': {
          if (st.loop) transport.setLoop(null);
          else {
            const b = transport.getBeat();
            const s = song.sections.find((x) => b >= x.start && b < x.end) ?? song.sections[0];
            if (s) transport.setLoop({ a: s.start, b: s.end });
          }
          break;
        }
        case 'm':
        case 'M':
          transport.setOption('metronome', !st.metronome);
          break;
        case '-':
          transport.setSpeed(st.speed - 0.05);
          break;
        case '=':
        case '+':
          transport.setSpeed(st.speed + 0.05);
          break;
        case '1':
        case '2':
        case '3':
        case '4': {
          const cams: CameraPreset[] = ['tab', 'player', 'front', 'closeup'];
          setOptions((o) => ({ ...o, camera: cams[Number(e.key) - 1] }));
          break;
        }
        case 'h':
        case 'H':
          setOptions((o) => ({ ...o, ghostHand: !o.ghostHand }));
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [song]);

  const meta = [
    `${song.timeSignature[0]}/${song.timeSignature[1]}`,
    tuningName(song.tuning).toLowerCase() === 'standard' ? 'standard tuning' : tuningName(song.tuning),
    song.capo > 0 ? `capo ${song.capo}` : '',
    `${song.measures} bars`,
  ].filter(Boolean);

  return (
    <div className="player">
      <header className="topbar">
        <button className="back" onClick={onBack} title="Back to your songs" aria-label="Back to your songs">
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
            <path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <div className="song-title">
          <b>{song.title}</b>
          <span className="song-meta">
            {song.artist && <span>{song.artist}</span>}
            <TempoChip song={song} onUpdate={onUpdate} />
            {meta.map((m) => (
              <span key={m}>{m}</span>
            ))}
            {song.warnings.length > 0 && (
              <button className="warn-link" onClick={() => setShowWarnings((s) => !s)}>
                {song.warnings.length} note{song.warnings.length > 1 ? 's' : ''} from the reader
              </button>
            )}
          </span>
        </div>
        <CameraSwitch value={options.camera} onChange={(camera) => setOptions((o) => ({ ...o, camera }))} />
        <ViewMenu options={options} onChange={setOptions} />
        <ShortcutsButton />
      </header>

      <div className="main">
        <aside className="rail">
          <CoachCard song={song} />
          <SectionsPanel song={song} />
        </aside>
        <div className="center">
          <div className="stage">
            <Stage options={options} />
            <CountIn />
            <FingerKey />
            {showWarnings && (
              <div className="warnings">
                <div className="warnings-head">
                  From the reader
                  <button onClick={() => setShowWarnings(false)} aria-label="Close">
                    ×
                  </button>
                </div>
                <ul>
                  {song.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <div className="tab-panel">
            <div className="tab-tools">
              <button onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))} aria-label="Zoom out the tab">
                −
              </button>
              <button onClick={() => setZoom((z) => Math.min(2.5, z + 0.25))} aria-label="Zoom in the tab">
                +
              </button>
            </div>
            <TabView song={song} zoom={zoom} />
          </div>
        </div>
      </div>
      <TransportBar song={song} />
    </div>
  );
}

const SHORTCUTS: [string, string][] = [
  ['Space', 'Play or pause'],
  ['← →', 'Previous or next note'],
  ['Shift ← →', 'Back or forward a bar'],
  ['Home', 'Back to the start'],
  ['L', 'Loop this section'],
  ['M', 'Metronome'],
  ['− +', 'Slower or faster'],
  ['1 2 3 4', 'Camera angle'],
  ['H', 'See-through hand'],
];

function ShortcutsButton() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div className="menu" ref={ref}>
      <button
        className={`icon-btn ${open ? 'on' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-label="Keyboard shortcuts"
        title="Keyboard shortcuts"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
          <rect x="2.5" y="6" width="19" height="12" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <path d="M6 10h1.5M9.5 10H11M13 10h1.5M17 10h1M7 14h10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </button>
      {open && (
        <div className="menu-pop keys-pop">
          <div className="menu-title">Keyboard shortcuts</div>
          <dl>
            {SHORTCUTS.map(([k, v]) => (
              <div key={k}>
                <dt>
                  {k.split(' ').map((x) => (
                    <kbd key={x}>{x}</kbd>
                  ))}
                </dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}
