// Home for signed-in users: carry on with the last song, read a new sheet, and the song lists (Songs.tsx).
// Signed-out visitors get Landing.tsx instead.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { RawSong } from '../types';
import { loadLibrary, saveToLibrary, updateLibraryEntry } from '../store';
import { AccountButton, useAuthState } from '../auth';
import { fetchSong, findBySource, hashFiles, saveSong, type SongSummary } from '../library';
import { Logo } from './Logo';
import { TabStrip } from './Riff';
import { Songs } from './Songs';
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
  const [last] = useState(() => loadLibrary()[0]); // the list is kept most recent first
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

  const previews = useMemo(() => files.map((f) => ({ name: f.name, url: f.type.startsWith('image/') ? URL.createObjectURL(f) : null })), [files]);
  useEffect(() => () => previews.forEach((p) => p.url && URL.revokeObjectURL(p.url)), [previews]);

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
      // Keep it in the account too, for their other devices. Private: publishing is a separate choice, in My songs.
      void saveSong(raw, auth.getToken, sourceHash)
        .then((r) => (r.kind === 'saved' || r.kind === 'duplicate') && updateLibraryEntry(id, { sharedId: r.song.id }))
        .catch(() => {}); // still in this browser, where My songs offers to save it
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

  async function openSummary(s: SongSummary) {
    try {
      const raw = await fetchSong(s.id, auth.getToken);
      const id = `shared-${s.id}`;
      saveToLibrary({ id, title: raw.title, artist: raw.artist, createdAt: Date.now(), raw, sharedId: s.id });
      onOpen(raw, id);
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
        <Logo />
        <AccountButton />
      </header>

      <div className={`desk ${last && !files.length ? '' : 'single'}`}>
        {last && !files.length && (
          <button className="resume" onClick={() => onOpen(last.raw, last.id)}>
            <TabStrip raw={last.raw} />
            <span className="resume-row">
              <span className="resume-name">
                <b>{last.title}</b>
                {last.artist && <span>{last.artist}</span>}
              </span>
              <span className="resume-go">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                  <path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.6-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14z" />
                </svg>
                Keep practising
              </span>
            </span>
          </button>
        )}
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
              <h2>Learn a new song</h2>
              <p>Drop a photo or PDF of any tab, score or chord chart. Phone photos work, up to 8 pages. Only you will see it.</p>
              <button className="btn-solid big">Choose files</button>
            </div>
          ) : (
            <div className="drop-files" onClick={(e) => e.stopPropagation()}>
              <div className="thumbs">
                {previews.map((p, i) => (
                  <div key={i} className="thumb">
                    {p.url ? <img src={p.url} alt="" /> : <div className="thumb-pdf">PDF</div>}
                    <span>{p.name}</span>
                    <button className="thumb-x" aria-label={`Remove ${p.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))} disabled={status.kind === 'working'}>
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
                  <button className="btn-quiet" onClick={() => abort.current?.abort()}>
                    Cancel
                  </button>
                </div>
              ) : status.kind === 'known' ? (
                <div className="known">
                  <div>
                    These pages were read before: <b>{status.song.title}</b>
                    {status.song.artist ? ` by ${status.song.artist}` : ''} is {status.song.mine ? 'in your songs' : 'in the community'} ({status.song.measures} bars).
                  </div>
                  <div className="known-actions">
                    <button className="btn-solid" onClick={() => openSummary(status.song)}>
                      Open it
                    </button>
                    <button className="btn-quiet" onClick={() => transcribe(true)}>
                      Read it again anyway
                    </button>
                  </div>
                </div>
              ) : (
                <div className="drop-actions">
                  <button className="btn-solid big" onClick={() => transcribe()}>
                    Teach me this
                  </button>
                  <button className="btn-quiet" onClick={() => setFiles([])}>
                    Clear
                  </button>
                </div>
              )}
              {status.kind === 'error' && <div className="error">{status.message}</div>}
            </div>
          )}
        </section>
      </div>

      <Songs onOpen={onOpen} />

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
  );
}
