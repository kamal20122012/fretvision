// The lesson rail (what to do now, sections), the camera switch and view menu in the top bar, and the stage overlays
// (count-in, finger key).
import { useEffect, useRef, useState } from 'react';
import type { Note, Song } from '../types';
import { FINGER_COLORS, FINGER_NAMES, STRING_NAMES, midiName } from '../engine/guitar';
import { transport } from '../audio/transport';
import { useBeat, useTransport } from '../store';
import { eventAt } from '../scene/pose';
import { CAMERA_PRESETS, type CameraPreset, type StageOptions } from '../scene/Stage';
import { bendText } from '../scene/Markers';
import { shiftText, timeUntil } from './music';

export function SectionsPanel({ song }: { song: Song }) {
  const beat = useBeat(100);
  const { loop } = useTransport();
  return (
    <section className="rail-block">
      <h2 className="rail-title">Sections</h2>
      <ol className="sections">
        {song.sections.map((s, i) => {
          const active = beat >= s.start && beat < s.end;
          const looping = !!loop && Math.abs(loop.a - s.start) < 1e-3 && Math.abs(loop.b - s.end) < 1e-3;
          const progress = active ? (beat - s.start) / (s.end - s.start) : beat >= s.end ? 1 : 0;
          return (
            <li key={i} className={`section ${active ? 'active' : ''} ${looping ? 'looping' : ''}`}>
              <button className="section-main" onClick={() => transport.seek(s.start)}>
                <span className="section-num">{i + 1}</span>
                <span className="section-name">{s.name}</span>
                <span className="section-bars">
                  {s.startMeasure === s.endMeasure ? `Bar ${s.startMeasure}` : `Bars ${s.startMeasure}–${s.endMeasure}`}
                </span>
                <span className="section-progress" style={{ transform: `scaleX(${progress})` }} />
              </button>
              <button
                className="section-loop"
                aria-pressed={looping}
                title={looping ? 'Stop looping' : 'Loop this section'}
                aria-label={looping ? `Stop looping ${s.name}` : `Loop ${s.name}`}
                onClick={() => {
                  if (looping) transport.setLoop(null);
                  else {
                    transport.setLoop({ a: s.start, b: s.end });
                    transport.seek(s.start);
                  }
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
                  <path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z" fill="currentColor" />
                </svg>
              </button>
            </li>
          );
        })}
      </ol>
      <p className="rail-hint">Shift-drag on the timeline to loop any bars.</p>
    </section>
  );
}

export function CameraSwitch({ value, onChange }: { value: CameraPreset; onChange: (c: CameraPreset) => void }) {
  return (
    <div className="cam-switch" role="radiogroup" aria-label="Camera">
      {(Object.keys(CAMERA_PRESETS) as CameraPreset[]).map((k, i) => (
        <button key={k} role="radio" aria-checked={value === k} title={`${CAMERA_PRESETS[k].hint} (${i + 1})`} onClick={() => onChange(k)}>
          {CAMERA_PRESETS[k].label.replace(' view', '')}
        </button>
      ))}
    </div>
  );
}

export function ViewMenu({ options, onChange }: { options: StageOptions; onChange: (o: StageOptions) => void }) {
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
  const set = (patch: Partial<StageOptions>) => onChange({ ...options, ...patch });
  const toggles: [keyof StageOptions, string][] = [
    ['follow', 'Camera follows the hand'],
    ['showHand', 'Show the hand'],
    ['ghostHand', 'See-through hand'],
    ['fingerLabels', 'Finger numbers'],
    ['showPick', 'Show the pick'],
    ['fretNumbers', 'Fret numbers'],
  ];
  return (
    <div className="menu" ref={ref}>
      <button className={`menu-btn ${open ? 'on' : ''}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
          <path d="M4 7h10M18 7h2M4 17h4M12 17h8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          <circle cx="16" cy="7" r="2.2" fill="none" stroke="currentColor" strokeWidth="2" />
          <circle cx="10" cy="17" r="2.2" fill="none" stroke="currentColor" strokeWidth="2" />
        </svg>
        View
      </button>
      {open && (
        <div className="menu-pop">
          <div className="menu-title">Show on the guitar</div>
          {toggles.map(([k, label]) => (
            <label key={k} className="switch">
              {label}
              <input type="checkbox" checked={!!options[k]} onChange={(e) => set({ [k]: e.target.checked } as Partial<StageOptions>)} />
              <span className="track" />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

/** Which colour is which finger, in the corner of the stage. */
export function FingerKey() {
  return (
    <ul className="finger-key" aria-label="Finger colours">
      {[1, 2, 3, 4, 0].map((f) => (
        <li key={f}>
          <i style={{ background: FINGER_COLORS[f] }}>{f}</i>
          {FINGER_NAMES[f].toLowerCase()}
        </li>
      ))}
    </ul>
  );
}

const TIPS: Record<string, string> = {
  bend: 'Push the string towards the ceiling, with the fingers behind the bending finger on the same string helping. Keep pushing until the pitch reaches the target.',
  bend_release:
    'Bend up to the target pitch, hold it, then let the string come back down without lifting your finger. Only the first note is picked.',
  prebend_release: 'Bend the string up before you pick it, then pick and let it down slowly.',
  hammer_on: "Don't pick this note. Bring the finger down hard, right behind the fret, so the string keeps ringing.",
  pull_off: 'Keep the lower note fretted, then flick the upper finger down and off the string so it plucks the string as it leaves.',
  slide_up: 'Keep pressing and glide the same finger up the string. Only the first note is picked.',
  slide_down: 'Keep pressing and glide the same finger down the string. Only the first note is picked.',
  vibrato: 'Rock the string up and down a little, from the wrist, for a singing sustain.',
  palm_mute: 'Rest the side of your picking hand on the strings right next to the bridge, then pick.',
  harmonic: 'Touch the string lightly right above the fret wire without pressing it down, pick, then lift the finger.',
  dead_note: 'Lay the fretting finger on the string without pressing, for a percussive click.',
};

function describe(n: Note) {
  const where = n.fret === 0 ? 'open' : `fret ${n.fret}`;
  return `${STRING_NAMES[n.string]} string, ${where}`;
}

/** The count-in number, re-rendered on its own: the playhead stands still while counting in. */
function useCountIn() {
  const [n, setN] = useState(0);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      setN(transport.countInNumber());
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return n;
}

export function CountIn() {
  const n = useCountIn();
  return n > 0 ? <div className="countin">{n}</div> : null;
}

export function CoachCard({ song }: { song: Song }) {
  const beat = useBeat(60);
  const { playing } = useTransport();
  const idx = eventAt(song, beat + 1e-4);
  const ev = idx >= 0 ? song.events[idx] : null;
  const next = song.events[idx + 1] ?? null;
  const sounding = ev && beat < ev.end + 0.05 ? ev : null;
  void playing;

  const main = sounding ?? next;
  const tipNote = main?.notes.find((n) => n.technique !== 'none') ?? null;
  const barre = main?.notes.some((n) => n.barre);
  const fretted = (e: typeof ev) => !!e && e.notes.some((n) => n.fret > 0);
  const free = !!main && !fretted(main);
  // The next fretted event after the one on the card, and the hand move that leads to it (if any).
  let nextFretted = null as typeof ev;
  for (let k = (main?.index ?? -1) + 1; k < song.events.length; k++) if (fretted(song.events[k])) ((nextFretted = song.events[k]), (k = Infinity));
  const shift = nextFretted ? (song.shifts.find((s) => s.event === nextFretted!.index) ?? null) : null;
  const shiftNow = main && fretted(main) ? (song.shifts.find((s) => s.event === main.index) ?? null) : null;
  const move = shiftNow && !sounding ? shiftNow : shift && nextFretted && nextFretted.start - beat <= song.beatsPerMeasure * 2 ? shift : null;
  const moveInfo = move ? shiftText(move) : null;

  return (
    <>
      <section className="coach" aria-live="polite">
        <div className="coach-head">
          <h2 className={sounding ? 'now' : ''}>{sounding ? 'Play now' : 'Get ready'}</h2>
          {main && <span className="coach-pos">{free ? 'Open strings, hand free' : `Hand at fret ${main.handFret}`}</span>}
        </div>
        {main ? (
          <>
            <div className={`coach-notes ${main.notes.length > 3 ? 'chord' : ''}`}>
              {[...main.notes]
                .sort((a, b) => a.string - b.string)
                .map((n) => (
                  <div key={n.id} className="coach-note">
                    <i style={{ background: FINGER_COLORS[n.finger] }}>{n.finger || '0'}</i>
                    <div>
                      {main.notes.length > 3 ? (
                        <>
                          <b>
                            {STRING_NAMES[n.string]}, {n.fret === 0 ? 'open' : `fret ${n.fret}`}
                          </b>
                          <span>{n.finger ? `${FINGER_NAMES[n.finger]}${n.barre ? ', barre' : ''}` : 'Open string'}</span>
                        </>
                      ) : (
                        <>
                          <b>{describe(n)}</b>
                          <span>
                            {n.finger ? `${FINGER_NAMES[n.finger]} finger` : 'No finger'}
                            {n.barre ? ' (barre)' : ''}, {midiName(n.midi)}
                            {n.bend > 0 ? `, bend ${bendText(n.bend)}` : ''}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                ))}
            </div>
            {(tipNote || barre) && (
              <div className="coach-tip">
                {barre && !tipNote
                  ? 'Barre: lay the index finger flat across the strings, rolled slightly onto its bony side, with the thumb low behind the neck.'
                  : tipNote!.bend > 0 && tipNote!.finger > 0
                    ? `Bend with the ${FINGER_NAMES[tipNote!.finger].toLowerCase()} finger. ${TIPS[tipNote!.technique]}`
                    : TIPS[tipNote!.technique]}
              </div>
            )}
            {moveInfo && move && (
              <div className="coach-move">
                <b>
                  {moveInfo.head} <em>{timeUntil(song, move.at - beat)}</em>
                </b>
                <span>{moveInfo.how}</span>
              </div>
            )}
            {sounding && next && (
              <div className="coach-next">
                <b>Next</b> {next.notes.map((n) => `${n.fret === 0 ? 'open' : n.fret} on ${STRING_NAMES[n.string]}`).join(', ')}
                {free && nextFretted && nextFretted !== next && (
                  <>
                    . First fretted note {timeUntil(song, nextFretted.start - beat)}:{' '}
                    {nextFretted.notes
                      .filter((n) => n.fret > 0)
                      .map((n) => `${FINGER_NAMES[n.finger].toLowerCase()} on fret ${n.fret} (${STRING_NAMES[n.string]})`)
                      .join(', ')}
                  </>
                )}
              </div>
            )}
          </>
        ) : (
          <div className="coach-tip">Press play, or use → to step through note by note.</div>
        )}
      </section>
    </>
  );
}
