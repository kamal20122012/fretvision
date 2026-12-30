// What signed-out visitors see: a bare page whose six lines become the strings of a guitar. It is the real lesson, playing a
// built-in exercise silently; nothing here calls the server.
import { useEffect, useMemo, useState } from 'react';
import type { RawSong } from '../types';
import { DEMOS } from '../demos';
import { prepareSong } from '../engine/prepare';
import { transport } from '../audio/transport';
import { AccountButton, useAuthState } from '../auth';
import { Desk, DESK_OPTIONS } from './Desk';
import { Logo } from './Logo';
import { Placed } from './Placed';
import { Strip } from './Strip';

interface Props {
  onOpen: (raw: RawSong, id: string, play?: boolean) => void;
  /** Someone followed a song link while signed out. */
  pendingSong?: boolean;
}

const LESSONS = [
  'Hammer-ons, pull-offs, slides and bends on a blues lick.',
  'Open C, Am and G with an F barre, picked one string at a time.',
  'A melody from ordinary notation. Every string and finger was chosen for you.',
  'The famous opening run, for the day you want to frighten yourself.',
];
const BARE = 1.3; // seconds of plain page before the guitar appears
const OPTIONS = { ...DESK_OPTIONS, fretNumbers: false };

export function Landing({ onOpen, pendingSong }: Props) {
  const auth = useAuthState();
  const song = useMemo(() => prepareSong(DEMOS[0], 'demo-0'), []);
  // The opening plays once per visit, not every time someone comes back from a lesson.
  const [intro] = useState(() => (matchMedia('(prefers-reduced-motion: reduce)').matches || sessionStorage.getItem('fv.intro') ? undefined : BARE));
  useEffect(() => {
    transport.startPreview(song, 0.5, intro === undefined ? 0 : BARE + 1.4);
    sessionStorage.setItem('fv.intro', '1');
    return () => transport.stopPreview();
  }, [song, intro]);
  const listen = () => onOpen(DEMOS[0], 'demo-0', true);

  return (
    <div className="landing">
      <section className="hero">
        <header className="top">
          <Logo />
          <AccountButton />
        </header>
        {pendingSong && (
          <p className="shared">
            Someone shared a song with you.{' '}
            <button className="link" onClick={auth.signIn}>
              Sign in to open it
            </button>
          </p>
        )}
        <div className="hero-desk">
          <Desk song={song} options={OPTIONS} intro={intro} onTap={listen} quiet />
          <div className="hero-copy">
            <h1>Every number is a place.</h1>
            <p>FretVision reads your sheet music, then shows a hand playing it: which finger, which string, which fret, and when.</p>
            <div className="actions">
              <button className="go" onClick={listen}>
                Play with sound
              </button>
              <button className="word" onClick={auth.signUp}>
                Add your sheet music
              </button>
            </div>
          </div>
        </div>
      </section>

      <section className="say-it">
        <h2>Bring any page.</h2>
        <p>
          Photograph it, or drop in a PDF. Tab, guitar notation, a piano part, a vocal line or a chord chart. If the page never says where to put your fingers,
          FretVision works it out, and keeps your hand from jumping around.
        </p>
        <Placed raw={DEMOS[2]} />
      </section>

      <section className="say-it">
        <h2>It waits for you.</h2>
        <p>
          Most lessons run at the speed of someone who can already play. Press Wait for me and the page stops at each note until you press Space. Pull the page back with
          your finger to see a move again. Loop one bar, or slow it to a quarter of the speed, with the pitch unchanged.
        </p>
      </section>

      <section className="say-it wide">
        <h2>Play one now.</h2>
        <p>These four are free to open, with no account.</p>
        <ul className="song-list">
          {DEMOS.map((d, i) => (
            <li className="song" key={d.title}>
              <button className="song-open" onClick={() => onOpen(d, `demo-${i}`)}>
                <span className="song-name">
                  <b>{d.title}</b>
                  <span>{LESSONS[i]}</span>
                </span>
                <Strip of={d} />
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="say-it last">
        <h2>Your songs stay yours.</h2>
        <p>
          Everything you add is private until you choose to publish it. An account is free. Reading a page needs an AI, so bring your own key, or let your Claude or ChatGPT
          chat do the reading.
        </p>
        <button className="go" onClick={auth.signUp}>
          Add your sheet music
        </button>
      </section>
    </div>
  );
}
