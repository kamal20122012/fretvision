// Home for signed-in users: the shared library, reading a new sheet, your songs and the built-in exercises.
// Signed-out visitors get Landing.tsx instead.
import { useEffect, useRef, useState } from 'react';
import type { RawSong } from '../types';
import { DEMOS } from '../demos';
import { loadLibrary, removeFromLibrary, saveToLibrary, updateLibraryEntry, type LibraryEntry } from '../store';
import { AccountButton, useAuthState } from '../auth';
import { fetchSong, findBySource, hashFiles, shareSong, type SongSummary } from '../library';
import { LibraryPanel } from './LibraryPanel';
import { keyStatus, loadAiSettings, providerInfo } from '../ai/providers';
import type { Progress } from '../ai/transcribe';
import { AiPanel, type AiSection, type ReadMode } from './AiPanel';
import { Onboarding, onboardingDone } from './Onboarding';
import { useConnector } from '../connector';

interface Props {
  onOpen: (raw: RawSong, id: string) => void;
}

type Status =
  | { kind: 'idle' }
  | { kind: 'known'; song: SongSummary; hash: string }
  | { kind: 'working'; message: string; notes: number; started: number } | { kind: 'error'; message: string };

export function Home({ onOpen }: Props) {
  const [library, setLibrary] = useState<LibraryEntry[]>(loadLibrary);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [files, setFiles] = useState<File[]>([]);
  const [hint, setHint] = useState('');
  const [dragging, setDragging] = useState(false);
  const [now, setNow] = useState(Date.now());
  const abort = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const [ai, setAi] = useState(loadAiSettings);
  const [serverModel, setServerModel] = useState<string | null>(null);
  const [mode, setMode] = useState<ReadMode>('own-key');
  const [aiOpen, setAiOpen] = useState<AiSection>(null);
  const [aiAttention, setAiAttention] = useState<string>();
  const auth = useAuthState();
  const [onboarding, setOnboarding] = useState(() => !onboardingDone(auth.userId) && !Object.values(loadAiSettings().keys).some(Boolean));
  // The connector status is polled while its setup is on screen, so "Connected" appears as soon as the chat connects.
  const connector = useConnector(auth.getToken, aiOpen === 'chat' || onboarding ? 4000 : 0);
  const [libraryVersion, setLibraryVersion] = useState(0);
  const [share, setShare] = useState<Record<string, { busy?: boolean; similar?: SongSummary[]; message?: string }>>({});

  // A server with its own key (local development) is used by default unless the learner added a key of their own.
  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((h) => {
        if (!h.serverKey) return;
        setServerModel(h.model);
        if (!loadAiSettings().keys[loadAiSettings().provider]) {
          setMode('server');
          setOnboarding(false);
        }
      })
      .catch(() => {});
  }, []);
  const reader = mode === 'server' ? 'Claude' : providerInfo(ai.provider).short;

  useEffect(() => {
    if (status.kind !== 'working') return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [status.kind]);

  const previews = files.map((f) => ({ name: f.name, url: f.type.startsWith('image/') ? URL.createObjectURL(f) : null }));

  /** Open a song from the shared library, keeping a copy under "Your songs". */
  const openShared = (raw: RawSong, s: SongSummary) => {
    const id = `shared-${s.id}`;
    saveToLibrary({ id, title: raw.title, artist: raw.artist, createdAt: Date.now(), raw, sharedId: s.id });
    setLibrary(loadLibrary());
    onOpen(raw, id);
  };

  async function transcribe(skipKnownCheck = false) {
    if (!files.length) return;
    // The same pages were read before: offer that song instead of paying for another read.
    let sourceHash: string | undefined;
    try {
      sourceHash = await hashFiles(files);
      if (!skipKnownCheck) {
        const known = await findBySource(sourceHash, auth.getToken);
        if (known) return setStatus({ kind: 'known', song: known, hash: sourceHash });
      }
    } catch {
      // The library is optional here: read the sheet anyway.
    }
    if (mode === 'own-key' && keyStatus(ai, ai.provider) === 'none') {
      setAiOpen(connector.apps.length ? 'chat' : 'keys');
      setAiAttention(
        connector.apps.length
          ? `To read it here, add an API key. Or send the photo to your ${connector.apps[0].client} chat with "Open this in FretVision".`
          : 'Reading a sheet needs an AI. Add an API key below, or connect your Claude or ChatGPT chat.',
      );
      document.querySelector('.ai-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    setAiAttention(undefined);
    const ctrl = new AbortController();
    abort.current = ctrl;
    const started = Date.now();
    setStatus({ kind: 'working', message: 'Preparing…', notes: 0, started });
    const onProgress = (p: Progress) =>
      setStatus((s) => ({ kind: 'working', message: p.message, notes: p.notes ?? (s.kind === 'working' ? s.notes : 0), started }));
    try {
      // The AI SDKs load only when a page is actually read.
      const { transcribeInBrowser, transcribeOnServer } = await import('../ai/transcribe');
      const raw =
        mode === 'server'
          ? await transcribeOnServer(files, hint.trim(), ctrl.signal, onProgress, await auth.getToken())
          : await transcribeInBrowser(files, hint.trim(), ai, ctrl.signal, onProgress);
      const id = crypto.randomUUID();
      saveToLibrary({ id, title: raw.title, artist: raw.artist, createdAt: Date.now(), raw, sourceHash });
      setStatus({ kind: 'idle' });
      onOpen(raw, id);
    } catch (e) {
      if ((e as Error).name === 'AbortError') setStatus({ kind: 'idle' });
      else setStatus({ kind: 'error', message: (e as Error).message });
    }
  }

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    setFiles((cur) => [...cur, ...Array.from(list)].slice(0, 8));
    setStatus({ kind: 'idle' });
  };

  async function shareEntry(e: LibraryEntry, force = false) {
    if (!auth.signedIn) return auth.signIn();
    setShare((m) => ({ ...m, [e.id]: { busy: true } }));
    try {
      const r = await shareSong(e.raw, auth.getToken, { sourceHash: e.sourceHash, force });
      if (r.kind === 'similar') return setShare((m) => ({ ...m, [e.id]: { similar: r.matches } }));
      if (r.kind === 'quota')
        return setShare((m) => ({
          ...m,
          [e.id]: {
            message: `Not shared: this song has ${r.needed.toLocaleString()} notes and your shared songs already use ${r.used.toLocaleString()} of your ${r.limit.toLocaleString()}. Remove one of your songs from the library (×) to make room.`,
          },
        }));
      updateLibraryEntry(e.id, { sharedId: r.song.id });
      setLibrary(loadLibrary());
      setLibraryVersion((v) => v + 1);
      setShare((m) => ({ ...m, [e.id]: { message: r.kind === 'duplicate' ? `Already in the library as “${r.song.title}”.` : 'Shared. Others can find it in the library now.' } }));
    } catch (err) {
      setShare((m) => ({ ...m, [e.id]: { message: (err as Error).message } }));
    }
  }

  async function openSummary(s: SongSummary) {
    try {
      openShared(await fetchSong(s.id, auth.getToken), s);
    } catch (err) {
      setStatus({ kind: 'error', message: (err as Error).message });
    }
  }

  // First visit with nothing set up: the onboarding (it steps aside if a chat already connected from another device).
  if (onboarding) {
    if (!connector.loaded) return <div className="app-splash" />;
    return <Onboarding userId={auth.userId} settings={ai} onSettings={setAi} connector={connector} onFinish={() => setOnboarding(false)} />;
  }

  return (
    <div className="home">
      <header className="home-head">
        <div>
        <div className="logo">
          <span className="logo-mark">◆</span> FretVision
        </div>
        <div className="home-sub">Sheet music in. A hand on a fretboard showing you how to play it.</div>
        </div>
        <AccountButton />
      </header>

      <div className="home-grid">
        <div className="home-main">
        <LibraryPanel onOpen={openShared} version={libraryVersion} />
        <section
          className={`drop ${dragging ? 'dragging' : ''} ${files.length ? 'has-files' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            addFiles(e.dataTransfer.files);
          }}
          onClick={() => !files.length && input.current?.click()}
        >
          <input ref={input} type="file" multiple accept="image/*,.heic,.heif,application/pdf" hidden onChange={(e) => addFiles(e.target.files)} />
          {!files.length ? (
            <div className="drop-empty">
              <div className="drop-icon">♪</div>
              <h2>Drop a photo or PDF of the music</h2>
              <p>Tabs, guitar notation, piano or vocal sheets, chord charts. Phone photos work, and you can add several pages.</p>
              <button className="btn primary">Choose files</button>
            </div>
          ) : (
            <div className="drop-files" onClick={(e) => e.stopPropagation()}>
              <div className="thumbs">
                {previews.map((p, i) => (
                  <div key={i} className="thumb">
                    {p.url ? <img src={p.url} alt="" /> : <div className="thumb-pdf">PDF</div>}
                    <span>{p.name}</span>
                    <button className="thumb-x" onClick={() => setFiles(files.filter((_, j) => j !== i))} disabled={status.kind === 'working'}>
                      ×
                    </button>
                  </div>
                ))}
                {files.length < 8 && status.kind !== 'working' && (
                  <button className="thumb add" onClick={() => input.current?.click()}>
                    + page
                  </button>
                )}
              </div>
              <input
                className="hint-input"
                placeholder="Optional note for the reader, e.g. “just the melody line” or “drop D tuning”"
                value={hint}
                onChange={(e) => setHint(e.target.value)}
                disabled={status.kind === 'working'}
              />
              {status.kind === 'working' ? (
                <div className="working">
                  <div className="working-bar">
                    <span />
                  </div>
                  <div className="working-row">
                    <span>{status.message}</span>
                    <span className="muted">{Math.round((now - status.started) / 1000)}s</span>
                  </div>
                  <div className="muted small">{reader} reads every note, rhythm and technique marking. A page usually takes one to a few minutes; a long piece can take ten or more.</div>
                  <button className="btn ghost" onClick={() => abort.current?.abort()}>
                    Cancel
                  </button>
                </div>
              ) : status.kind === 'known' ? (
                <div className="known">
                  <div>
                    These pages were read before: <b>{status.song.title}</b>
                    {status.song.artist ? ` by ${status.song.artist}` : ''} is in the library ({status.song.measures} bars).
                  </div>
                  <div className="known-actions">
                    <button className="btn primary" onClick={() => openSummary(status.song)}>
                      Open it
                    </button>
                    <button className="btn ghost" onClick={() => transcribe(true)}>
                      Read it again anyway
                    </button>
                  </div>
                </div>
              ) : (
                <div className="drop-actions">
                  <button className="btn primary big" onClick={() => transcribe()}>
                    Teach me this
                  </button>
                  <button className="btn ghost" onClick={() => setFiles([])}>
                    Clear
                  </button>
                </div>
              )}
              {status.kind === 'error' && <div className="error">{status.message}</div>}
            </div>
          )}
        </section>
        <AiPanel
          settings={ai}
          onChange={setAi}
          mode={mode}
          onMode={setMode}
          serverModel={serverModel}
          connector={connector}
          open={aiOpen}
          onOpen={(o) => {
            setAiOpen(o);
            setAiAttention(undefined);
          }}
          attention={aiAttention}
        />
        </div>

        <aside className="home-side">
          <div className="panel-title">Try an exercise</div>
          {DEMOS.map((d, i) => (
            <button key={i} className="lib-item demo" onClick={() => onOpen(d, `demo-${i}`)}>
              <b>{d.title}</b>
              <span>{['Bends, hammer-ons, pull-offs, slides, vibrato', 'Open chords and an F barre, arpeggiated', 'Melody only: the app picks every fingering', 'Fast chromatic runs, Rimsky-Korsakov'][i]}</span>
            </button>
          ))}
          {library.length > 0 && <div className="panel-title" style={{ marginTop: 22 }}>Your songs</div>}
          {library.map((e) => {
            const st = share[e.id];
            return (
              <div key={e.id} className="lib-entry">
                <div className="lib-row">
                  <button className="lib-item" onClick={() => onOpen(e.raw, e.id)}>
                    <b>{e.title}</b>
                    <span>
                      {e.artist ? `${e.artist} · ` : ''}
                      {e.raw.notes.length} notes · {new Date(e.createdAt).toLocaleDateString()}
                    </span>
                  </button>
                  {auth.enabled &&
                    (e.sharedId ? (
                      <span className="lib-share done" title="In the shared library">
                        ✓
                      </span>
                    ) : (
                      <button className="lib-share" title="Add to the shared library" disabled={st?.busy} onClick={() => shareEntry(e)}>
                        {st?.busy ? '…' : 'Share'}
                      </button>
                    ))}
                  <button
                    className="lib-del"
                    title="Remove from this browser"
                    onClick={() => {
                      removeFromLibrary(e.id);
                      setLibrary(loadLibrary());
                    }}
                  >
                    ×
                  </button>
                </div>
                {st?.similar && (
                  <div className="share-note">
                    <span>The library already has songs with a similar title. Is it one of these?</span>
                    {st.similar.map((m) => (
                      <a key={m.id} onClick={() => openSummary(m)}>
                        {m.title}
                        {m.artist ? ` · ${m.artist}` : ''} ({m.measures} bars)
                      </a>
                    ))}
                    <span>
                      If yours is a different piece or arrangement: <a onClick={() => shareEntry(e, true)}>share it anyway</a>
                    </span>
                  </div>
                )}
                {st?.message && <div className="share-note">{st.message}</div>}
              </div>
            );
          })}
        </aside>
      </div>
    </div>
  );
}
