// The song lists on the home page: yours (private until you publish them), the community's, and the exercises.
import { useEffect, useState } from 'react';
import type { RawSong } from '../types';
import { DEMOS } from '../demos';
import { useAuthState } from '../auth';
import { deleteSong, fetchSong, libraryUsage, saveSong, searchLibrary, setVisibility, type SongSummary, type Usage } from '../library';
import { loadLibrary, removeFromLibrary, saveToLibrary, updateLibraryEntry, type LibraryEntry } from '../store';
import { riffOf } from './Riff';
import { DeleteButton, SongRow, Visibility } from './SongRow';

type Tab = 'mine' | 'community' | 'exercises';
const TABS: [Tab, string][] = [
  ['mine', 'My songs'],
  ['community', 'Community'],
  ['exercises', 'Exercises'],
];
const EXERCISES = [
  'Bends, hammer-ons, pull-offs, slides, vibrato',
  'Open chords and an F barre, arpeggiated',
  'Melody only: the app picks every fingering',
  'Fast chromatic runs',
];

const bars = (n: number) => `${n} ${n === 1 ? 'bar' : 'bars'}`;
type RowState = { busy?: boolean; message?: string; similar?: SongSummary[] };

export function Songs({ onOpen }: { onOpen: (raw: RawSong, id: string) => void }) {
  const auth = useAuthState();
  const [tab, setTab] = useState<Tab>('mine');
  const [q, setQ] = useState('');
  const [songs, setSongs] = useState<SongSummary[] | null>(null);
  const [local, setLocal] = useState<LibraryEntry[]>(loadLibrary);
  const [error, setError] = useState<string>();
  const [usage, setUsage] = useState<Usage>();
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const [version, setVersion] = useState(0);
  const row = (id: string, s: RowState) => setRows((m) => ({ ...m, [id]: s }));

  useEffect(() => {
    if (tab === 'exercises') return;
    const ctrl = new AbortController();
    const t = setTimeout(
      () =>
        searchLibrary(tab === 'mine' ? 'mine' : 'public', q, auth.getToken, ctrl.signal)
          .then((r) => {
            setSongs(r);
            setError(undefined);
          })
          .catch((e: Error) => {
            if (e.name === 'AbortError') return;
            setSongs([]);
            setError(e.message);
          }),
      q ? 250 : 0,
    );
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, q, version]);
  useEffect(() => {
    libraryUsage(auth.getToken).then(setUsage).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  async function open(s: SongSummary) {
    const kept = loadLibrary().find((e) => e.sharedId === s.id);
    row(s.id, { busy: true });
    try {
      const raw = kept?.raw ?? (await fetchSong(s.id, auth.getToken));
      const id = kept?.id ?? `shared-${s.id}`;
      saveToLibrary({ id, title: raw.title, artist: raw.artist, createdAt: Date.now(), raw, sharedId: s.id });
      onOpen(raw, id);
    } catch (e) {
      row(s.id, { message: (e as Error).message });
    }
  }

  async function change(s: SongSummary, to: 'private' | 'public', force = false) {
    row(s.id, { busy: true });
    try {
      const r = await setVisibility(s.id, to, auth.getToken, force);
      if (r.kind === 'similar') return row(s.id, { similar: r.matches });
      if (r.kind === 'duplicate') return row(s.id, { message: `Someone has already published these exact notes as “${r.song.title}”. Yours stays private.` });
      setSongs((l) => l?.map((x) => (x.id === s.id ? { ...x, visibility: to } : x)) ?? null);
      row(s.id, { message: to === 'public' ? 'Published. Anyone on FretVision can find it now.' : 'Private again. Links you sent no longer open for others.' });
    } catch (e) {
      row(s.id, { message: (e as Error).message });
    }
  }

  async function remove(s: SongSummary) {
    try {
      await deleteSong(s.id, auth.getToken);
      for (const e of loadLibrary()) if (e.sharedId === s.id) removeFromLibrary(e.id);
      setLocal(loadLibrary());
      setVersion((v) => v + 1);
    } catch (e) {
      row(s.id, { message: (e as Error).message });
    }
  }

  async function keep(e: LibraryEntry) {
    row(e.id, { busy: true });
    try {
      const r = await saveSong(e.raw, auth.getToken, e.sourceHash);
      if (r.kind === 'quota') return row(e.id, { message: `Not saved: it has ${r.needed.toLocaleString()} notes and you have ${Math.max(0, r.limit - r.used).toLocaleString()} left. Delete a song to make room.` });
      if (r.kind === 'saved' || r.kind === 'duplicate') updateLibraryEntry(e.id, { sharedId: r.song.id });
      setLocal(loadLibrary());
      setVersion((v) => v + 1);
      row(e.id, {});
    } catch (err) {
      row(e.id, { message: (err as Error).message });
    }
  }

  // Songs that never reached the account (read offline, or from before accounts kept them).
  const words = q.trim().toLowerCase();
  const onlyHere = tab === 'mine' ? local.filter((e) => !e.sharedId && `${e.title} ${e.artist}`.toLowerCase().includes(words)) : [];
  const empty = tab !== 'exercises' && songs?.length === 0 && !onlyHere.length && !error;

  return (
    <section className="songs" aria-label="Songs">
      <div className="songs-head">
        <div className="tabs" role="tablist">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              onClick={() => {
                if (id === tab) return;
                setTab(id);
                setRows({});
                setSongs(null);
                setError(undefined);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {tab !== 'exercises' && <input className="search" type="search" aria-label="Search by title or artist" placeholder="Search by title or artist" value={q} onChange={(e) => setQ(e.target.value)} />}
      </div>

      {error && <div className="error">{error}</div>}
      {tab !== 'exercises' && songs === null && <p className="songs-empty">Loading songs…</p>}
      {empty && (
        <p className="songs-empty">
          {q
            ? `Nothing matches “${q}”.`
            : tab === 'mine'
              ? 'Songs you add show up here, and only you can see them. Add a photo of some music above, or start with an exercise.'
              : 'Nobody has published a song yet. Publish one of yours from My songs.'}
        </p>
      )}

      <ul className="song-list">
        {tab === 'exercises' && DEMOS.map((d, i) => <SongRow key={i} title={d.title} detail={EXERCISES[i]} riff={riffOf(d)} onOpen={() => onOpen(d, `demo-${i}`)} />)}

        {onlyHere.map((e) => (
          <SongRow
            key={e.id}
            title={e.title}
            artist={e.artist}
            detail={bars(e.raw.notes.reduce((m, n) => Math.max(m, n.measure), 0))}
            riff={riffOf(e.raw)}
            onOpen={() => {
              saveToLibrary(e);
              onOpen(e.raw, e.id);
            }}
            note={rows[e.id]?.message}
          >
            <span className="who">Only in this browser</span>
            <button className="btn-quiet" disabled={rows[e.id]?.busy} onClick={() => keep(e)}>
              Save to my account
            </button>
            <DeleteButton
              title={e.title}
              onDelete={() => {
                removeFromLibrary(e.id);
                setLocal(loadLibrary());
              }}
            />
          </SongRow>
        ))}

        {tab !== 'exercises' &&
          songs?.map((s) => {
            const st = rows[s.id] ?? {};
            return (
              <SongRow
                key={s.id}
                title={s.title}
                artist={s.artist}
                detail={bars(s.measures)}
                riff={s.riff}
                onOpen={() => open(s)}
                note={
                  st.similar ? (
                    <>
                      <span>The community already has something close. Is yours a different piece or version?</span>
                      {st.similar.map((m) => (
                        <button key={m.id} className="link" onClick={() => open(m)}>
                          Open “{m.title}”{m.artist ? ` by ${m.artist}` : ''}
                        </button>
                      ))}
                      <span className="song-note-actions">
                        <button className="btn-solid" onClick={() => change(s, 'public', true)}>
                          Publish mine too
                        </button>
                        <button className="btn-quiet" onClick={() => row(s.id, {})}>
                          Keep it private
                        </button>
                      </span>
                    </>
                  ) : (
                    st.message
                  )
                }
              >
                {tab === 'mine' ? (
                  <>
                    <Visibility song={s} busy={!!st.busy} onChange={(v) => change(s, v)} />
                    <DeleteButton title={s.title} onDelete={() => remove(s)} />
                  </>
                ) : (
                  s.mine && <span className="who">Yours</span>
                )}
              </SongRow>
            );
          })}
      </ul>

      {tab === 'mine' && usage && usage.used > 0 && (
        <p className="fine">
          {usage.used.toLocaleString()} of {usage.limit.toLocaleString()} notes used by your songs.
        </p>
      )}
    </section>
  );
}
