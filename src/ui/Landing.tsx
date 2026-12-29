// The page signed-out visitors see. The hero is the real lesson: the 3D hand playing the built-in demos on a silent
// preview clock, filmed by a slow camera. On load, a tab sheet is read by a sweeping line and dissolves into that
// hand (skipped with reduced motion). Only the built-in demos open without an account; nothing here calls the server.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { RawSong, Song } from '../types';
import { DEMOS } from '../demos';
import { prepareSong } from '../engine/prepare';
import { FINGER_COLORS, FINGER_NAMES } from '../engine/guitar';
import { transport } from '../audio/transport';
import { Stage, type StageOptions } from '../scene/Stage';
import { AccountButton, useAuthState } from '../auth';

interface Props {
  onOpen: (raw: RawSong, id: string) => void;
  /** Someone followed a song link while signed out. */
  pendingSong?: boolean;
}

const DEMO_NOTES = [
  'Bends, hammer-ons, pull-offs, slides and vibrato on a blues lick.',
  'Open C, Am and G with an F barre, picked as arpeggios.',
  'A melody read from standard notation: the app picks every string and finger.',
  'The opening chromatic run, for when you want a challenge.',
];

/** The hero cycles through these demos (the Bumblebee is too fast to watch as a preview). */
const HERO_ORDER = [1, 0, 2];
const PREVIEW_SPEED = 0.85;

const HERO_OPTIONS: StageOptions = {
  camera: 'player',
  follow: false,
  ghostHand: false,
  showHand: true,
  fingerLabels: false,
  showPick: true,
  fretNumbers: false,
};

const STEPS = [
  { title: 'Photograph the page', text: 'A phone photo or a PDF, several pages if you like. Tabs, guitar notation, piano or vocal sheets and chord charts all work.' },
  { title: 'AI reads every note', text: 'Pitch, rhythm, bends, slides, hammer-ons. Use your own AI key, or connect FretVision to your Claude or ChatGPT chat.' },
  { title: 'Follow the hand', text: 'The hand shows which finger goes on which string, and when. Loop a bar, slow it down, step through it note by note.' },
];

const ACCOUNT = [
  { title: 'Your own sheets', text: 'Upload any tab or score and get a lesson from it.' },
  { title: 'The shared library', text: 'Open songs other players have already read, and share yours.' },
  { title: 'Saved songs', text: 'Everything you read stays in your list, with your tempo fixes.' },
  { title: 'Your AI', text: 'Bring a Claude, OpenAI, Gemini or Bedrock key, or use your Claude or ChatGPT chat.' },
];

const prefersReducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function Landing({ onOpen, pendingSong }: Props) {
  const auth = useAuthState();
  const songs = useMemo(() => DEMOS.map((d, i) => prepareSong(d, `demo-${i}`)), []);
  const [heroIndex, setHeroIndex] = useState(HERO_ORDER[0]);
  // The opening sheet plays once per visit, not every time someone comes back from a lesson.
  const [phase, setPhase] = useState<'intro' | 'live'>(() => (prefersReducedMotion() || sessionStorage.getItem('fv.intro') ? 'live' : 'intro'));
  const [fading, setFading] = useState(false);
  const demosRef = useRef<HTMLElement>(null);

  // Play one demo per loop, crossfading to the next.
  useEffect(() => {
    const song = songs[heroIndex];
    transport.startPreview(song, PREVIEW_SPEED);
    setFading(false);
    const loopMs = (song.length / ((song.tempo / 60) * PREVIEW_SPEED)) * 1000;
    const fade = setTimeout(() => setFading(true), Math.max(2000, loopMs - 600));
    const next = setTimeout(() => setHeroIndex((i) => HERO_ORDER[(HERO_ORDER.indexOf(i) + 1) % HERO_ORDER.length]), Math.max(2600, loopMs));
    return () => {
      clearTimeout(fade);
      clearTimeout(next);
    };
  }, [heroIndex, songs]);
  useEffect(() => () => transport.stopPreview(), []);

  useEffect(() => {
    if (phase !== 'intro') return;
    sessionStorage.setItem('fv.intro', '1');
    const t = setTimeout(() => setPhase('live'), 2900);
    return () => clearTimeout(t);
  }, [phase]);

  const current = songs[heroIndex];
  const section = useLiveSection(current);

  return (
    <div className="lp">
      <header className="lp-nav">
        <a className="lp-logo" href="/">
          <span aria-hidden>◆</span> FretVision
        </a>
        <nav>
          <button className="lp-link" onClick={() => demosRef.current?.scrollIntoView({ behavior: 'smooth' })}>
            Lessons
          </button>
          {auth.signedIn ? (
            <AccountButton />
          ) : (
            <>
              <button className="lp-link" onClick={auth.signIn}>
                Sign in
              </button>
              <button className="lp-btn" onClick={auth.signUp}>
                Create account
              </button>
            </>
          )}
        </nav>
      </header>

      {pendingSong && (
        <div className="lp-notice">
          Someone shared a song with you. <button onClick={auth.signIn}>Sign in to open it</button>
        </div>
      )}

      <section className={`lp-hero is-${phase}`}>
        <div className={`lp-stage ${fading ? 'is-fading' : ''}`} aria-hidden>
          <Stage options={HERO_OPTIONS} cinematic />
        </div>
        <TabSheet song={songs[HERO_ORDER[0]]} />

        <div className="lp-hero-copy">
          <h1>
            Watch the hand.
            <br />
            Then play it.
          </h1>
          <p>
            Upload a photo of any tab or score. FretVision reads every note and shows a hand playing it on a 3D guitar: which finger, which string, at the
            speed you choose.
          </p>
          <div className="lp-actions">
            <button className="lp-btn lp-btn-big" onClick={auth.signUp}>
              Create a free account
            </button>
            <button className="lp-btn-quiet lp-btn-big" onClick={() => onOpen(DEMOS[heroIndex], `demo-${heroIndex}`)}>
              Open this lesson
            </button>
          </div>
        </div>

        <div className="lp-caption">
          <div className="lp-caption-title">
            {current.title}
            {section && <span>{section}</span>}
          </div>
          <ul className="lp-legend" aria-label="Finger colours">
            {[1, 2, 3, 4].map((f) => (
              <li key={f}>
                <i style={{ background: FINGER_COLORS[f] }}>{f}</i>
                {FINGER_NAMES[f].toLowerCase()}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="lp-lessons" ref={demosRef}>
        <div className="lp-head">
          <h2>Try a lesson now</h2>
          <p>No account needed for these four. Press space to play, and use the speed buttons to slow them down.</p>
        </div>
        <ul className="lp-rows">
          {DEMOS.map((d, i) => {
            const s = songs[i];
            return (
              <li key={i}>
                <button className="lp-row" onClick={() => onOpen(d, `demo-${i}`)}>
                  <span className="lp-row-play" aria-hidden>
                    ▶
                  </span>
                  <span className="lp-row-title">{d.title}</span>
                  <span className="lp-row-text">{DEMO_NOTES[i]}</span>
                  <span className="lp-row-meta">
                    <span>{Math.round(s.length / s.beatsPerMeasure)} bars</span>
                    <span>{d.tempo} bpm</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="lp-steps">
        <div className="lp-head">
          <h2>From the page to your fingers</h2>
        </div>
        <ol>
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <span className="lp-step-n">{i + 1}</span>
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="lp-account">
        <div className="lp-account-inner">
          <h2>A free account opens the rest.</h2>
          <dl>
            {ACCOUNT.map((a) => (
              <div key={a.title}>
                <dt>{a.title}</dt>
                <dd>{a.text}</dd>
              </div>
            ))}
          </dl>
          <button className="lp-btn lp-btn-ink lp-btn-big" onClick={auth.signUp}>
            Create a free account
          </button>
        </div>
      </section>

      <footer className="lp-foot">
        <span className="lp-logo">
          <span aria-hidden>◆</span> FretVision
        </span>
        <span>Sheet music in. A hand on the fretboard out.</span>
      </footer>
    </div>
  );
}

/** The name of the section the preview is in, refreshed a few times a second. */
function useLiveSection(song: Song) {
  const [name, setName] = useState('');
  useEffect(() => {
    const tick = () => {
      const b = transport.getBeat();
      setName(song.sections.find((s) => b >= s.start && b < s.end)?.name ?? '');
    };
    tick();
    const t = setInterval(tick, 250);
    return () => clearInterval(t);
  }, [song]);
  return name;
}

/** The opening moment: the first bars of the first preview as a sheet of tab, read left to right by a sweeping
 * line that colours each note with its finger, before the sheet gives way to the hand playing it. */
function TabSheet({ song }: { song: Song }) {
  const W = 560;
  const H = 210;
  const top = 46;
  const gap = 24;
  const bars = 2;
  const end = song.beatsPerMeasure * bars;
  const notes = song.notes.filter((n) => n.start < end);
  const x = (beat: number) => 40 + (beat / end) * (W - 70);
  const READ_S = 1.7;
  return (
    <div className="lp-sheet" aria-hidden>
      <svg viewBox={`0 0 ${W} ${H}`}>
        <text x={40} y={28} className="lp-sheet-title">
          {song.title}
        </text>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <line key={i} x1={28} x2={W - 18} y1={top + i * gap} y2={top + i * gap} />
        ))}
        {Array.from({ length: bars + 1 }, (_, b) => (
          <line key={`bar${b}`} className="lp-sheet-bar" x1={x(b * song.beatsPerMeasure) - 12} x2={x(b * song.beatsPerMeasure) - 12} y1={top} y2={top + 5 * gap} />
        ))}
        {notes.map((n) => {
          const cx = x(n.start);
          const cy = top + (n.string - 1) * gap;
          const delay = 0.35 + ((cx - 28) / (W - 46)) * READ_S;
          return (
            <g key={n.id} className="lp-sheet-note" style={{ animationDelay: `${delay}s`, ['--finger' as string]: FINGER_COLORS[n.finger] }}>
              <circle cx={cx} cy={cy} r={9.5} />
              <text x={cx} y={cy + 4.5}>
                {n.fret}
              </text>
            </g>
          );
        })}
        <line className="lp-sheet-read" x1={28} x2={28} y1={top - 14} y2={top + 5 * gap + 14} />
      </svg>
    </div>
  );
}
