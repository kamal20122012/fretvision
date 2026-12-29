// The shared library on the home page: search what others have already transcribed before reading a new sheet.
import { useEffect, useState } from 'react';
import { useAuthState } from '../auth';
import { fetchSong, libraryUsage, searchLibrary, unshareSong, type SongSummary, type Usage } from '../library';
import type { RawSong } from '../types';

interface Props {
  onOpen: (raw: RawSong, summary: SongSummary) => void;
  /** Bumped when the library changes elsewhere (a song was shared), to refresh the list. */
  version: number;
}

export function LibraryPanel({ onOpen, version }: Props) {
  const auth = useAuthState();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<SongSummary[] | null>(null);
  const [error, setError] = useState<string>();
  const [opening, setOpening] = useState<string>();
  const [usage, setUsage] = useState<Usage>();

  useEffect(() => {
    if (!auth.loaded || !auth.signedIn) return;
    libraryUsage(auth.getToken).then(setUsage).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, auth.loaded, auth.signedIn]);

  useEffect(() => {
    if (!auth.loaded) return;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      searchLibrary(q, auth.getToken, ctrl.signal)
        .then((r) => {
          setResults(r);
          setError(undefined);
        })
        .catch((e: Error) => e.name !== 'AbortError' && setError(e.message));
    }, q ? 250 : 0);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q, version, auth.loaded, auth.signedIn]);

  async function open(s: SongSummary) {
    setOpening(s.id);
    try {
      onOpen(await fetchSong(s.id, auth.getToken), s);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOpening(undefined);
    }
  }

  async function remove(s: SongSummary) {
    try {
      await unshareSong(s.id, auth.getToken);
      setResults((r) => r?.filter((x) => x.id !== s.id) ?? null);
      libraryUsage(auth.getToken).then(setUsage).catch(() => {});
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <section className="library">
      <div className="library-head">
        <div className="panel-title">Song library</div>
        <span className="muted small">Shared by everyone. Search here before reading a new sheet.</span>
        {usage && (
          <span
            className={`usage ${usage.used / usage.limit > 0.9 ? 'near' : ''}`}
            title={`Notes in the songs you shared. Remove one of yours (×) to free space.`}
          >
            <span className="usage-bar">
              <span style={{ width: `${Math.min(100, (usage.used / usage.limit) * 100)}%` }} />
            </span>
            {usage.used.toLocaleString()} / {usage.limit.toLocaleString()} notes shared
          </span>
        )}
      </div>
      <input className="library-search" placeholder="Search by title or artist" value={q} onChange={(e) => setQ(e.target.value)} />
      {error && <div className="error small">{error}</div>}
      <div className="library-list">
        {results?.length === 0 && (
          <div className="muted small library-empty">
            {q ? `Nothing matches “${q}” yet. Read it below and share it, so the next person finds it here.` : 'The library is empty so far. Songs you share appear here.'}
          </div>
        )}
        {results?.map((s) => (
          <div key={s.id} className="lib-row">
            <button className="lib-item" onClick={() => open(s)} disabled={opening === s.id}>
              <b>{s.title}</b>
              <span>
                {s.artist ? `${s.artist} · ` : ''}
                {s.measures} bars · {s.notes} notes{s.mine ? ' · shared by you' : ''}
                {opening === s.id ? ' · opening…' : ''}
              </span>
            </button>
            {s.mine && (
              <button className="lib-del" title="Remove from the library" onClick={() => remove(s)}>
                ×
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
