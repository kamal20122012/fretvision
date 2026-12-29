import { lazy, StrictMode, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import '@fontsource-variable/archivo/wdth.css';
import './styles.css';
import './home.css';
import type { RawSong, Song } from './types';
import { prepareSong } from './engine/prepare';
import { transport } from './audio/transport';
import { Home } from './ui/Home';
import { loadLibrary, saveToLibrary, setLibraryUser, updateLibraryRaw } from './store';
import { AuthProvider, useAuthState } from './auth';
import { fetchSong } from './library';

// The 3D scene is most of the app's weight, so it loads after the words on the page.
const Landing = lazy(() => import('./ui/Landing').then((m) => ({ default: m.Landing })));
const loadPlayer = () => import('./ui/Player');
const Player = lazy(() => loadPlayer().then((m) => ({ default: m.Player })));

// A library link (/?song=<id>): from the library list, a shared link, or the MCP connector in Claude / ChatGPT.
// It opens once the visitor is signed in.
const incomingId = new URLSearchParams(location.search).get('song');

/** Move between the sheets and a lesson as one desk: the browser blends the two pictures. */
function turn(change: () => void) {
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return change();
  document.startViewTransition(() => flushSync(change));
}

function App() {
  const auth = useAuthState();
  const [song, setSong] = useState<Song | null>(null);
  const [incoming, setIncoming] = useState<{ kind: 'loading' } | { kind: 'error'; message: string } | null>(incomingId ? { kind: 'loading' } : null);
  const [libraryUser, setLibraryUserState] = useState<string | null | undefined>(undefined);

  // Saved songs belong to the signed-in user; switch the store before any page reads it.
  if (auth.loaded && libraryUser !== auth.userId) {
    setLibraryUser(auth.userId);
    setLibraryUserState(auth.userId);
  }

  const open = async (raw: RawSong, id: string, play = false) => {
    transport.warmUp(); // inside the click, so the browser allows sound
    await loadPlayer();
    const s = prepareSong(raw, id);
    turn(() => {
      transport.load(s);
      setSong(s);
      window.scrollTo(0, 0);
    });
    if (play) transport.play();
  };

  // Signing out leaves whatever was open: a member's song should not stay on screen.
  useEffect(() => {
    if (auth.loaded && !auth.signedIn && song && !song.id.startsWith('demo-')) {
      transport.load(null);
      setSong(null);
    }
  }, [auth.loaded, auth.signedIn, song]);

  useEffect(() => {
    if (!incomingId || !auth.loaded || !auth.signedIn || incoming?.kind !== 'loading') return;
    const id = `shared-${incomingId}`;
    const done = (raw: RawSong) => {
      history.replaceState(null, '', location.pathname);
      setIncoming(null);
      open(raw, id);
    };
    const saved = loadLibrary().find((e) => e.id === id);
    if (saved) return done(saved.raw);
    fetchSong(incomingId, auth.getToken)
      .then((raw) => {
        saveToLibrary({ id, title: raw.title, artist: raw.artist, createdAt: Date.now(), raw, sharedId: incomingId });
        done(raw);
      })
      .catch((e: Error) => setIncoming({ kind: 'error', message: e.message }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.loaded, auth.signedIn]);

  // The learner corrected something (e.g. the tempo): rebuild, keep the place, remember the fix.
  const update = (raw: RawSong) => {
    if (!song) return;
    const s = prepareSong(raw, song.id);
    transport.replace(s);
    updateLibraryRaw(song.id, raw);
    setSong(s);
  };
  const back = () =>
    turn(() => {
      transport.load(null);
      setSong(null);
    });

  if (!auth.loaded) return <div className="app-splash">Loading…</div>;
  if (song) return <Player key={song.id} song={song} onBack={back} onUpdate={update} />;
  if (!auth.signedIn) return <Landing onOpen={open} pendingSong={Boolean(incoming)} />;

  if (incoming)
    return (
      <div className="incoming">
        <div>
          {incoming.kind === 'loading' ? (
            <p className="muted">Opening the song…</p>
          ) : (
            <>
              <p className="error">{incoming.message}</p>
              <button
                className="go"
                onClick={() => {
                  history.replaceState(null, '', location.pathname);
                  setIncoming(null);
                }}
              >
                Go to FretVision
              </button>
            </>
          )}
        </div>
      </div>
    );
  void loadPlayer(); // have it ready for the first click
  return <Home key={auth.userId ?? "local"} onOpen={open} />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthProvider>
      <Suspense fallback={<div className="app-splash">Loading…</div>}>
        <App />
      </Suspense>
    </AuthProvider>
  </StrictMode>,
);
