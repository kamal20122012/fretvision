// One song in a list: its riff, its name, and for your own songs who can see it.
import { useState, type ReactNode } from 'react';
import type { SongSummary } from '../library';
import { Riff, type RiffNotes } from './Riff';

interface Props {
  title: string;
  artist?: string;
  detail: string;
  riff: RiffNotes;
  onOpen: () => void;
  busy?: boolean;
  children?: ReactNode; // status and actions at the end of the row
  note?: ReactNode; // a message under the row
}

export function SongRow({ title, artist, detail, riff, onOpen, busy, children, note }: Props) {
  return (
    <li className="song">
      <div className="song-line">
        <button className="song-open" onClick={onOpen} disabled={busy}>
          <Riff notes={riff} />
          <span className="song-name">
            <b>{title}</b>
            <span>{busy ? 'Opening…' : artist ? `${artist}, ${detail}` : detail}</span>
          </span>
        </button>
        {children && <div className="song-side">{children}</div>}
      </div>
      {note && <div className="song-note">{note}</div>}
    </li>
  );
}

const Lock = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden>
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
);
const Globe = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" />
  </svg>
);

/** Who can see one of your songs, and the switch between private and published. */
export function Visibility({ song, busy, onChange }: { song: SongSummary; busy: boolean; onChange: (v: 'private' | 'public') => void }) {
  const pub = song.visibility === 'public';
  return (
    <>
      <span className={`who ${pub ? 'pub' : ''}`} title={pub ? 'Anyone on FretVision can find and open it' : 'Only you can see it'}>
        {pub ? <Globe /> : <Lock />}
        {pub ? 'Published' : 'Private'}
      </span>
      <button className="btn-quiet" disabled={busy} onClick={() => onChange(pub ? 'private' : 'public')}>
        {busy ? 'Saving…' : pub ? 'Make private' : 'Publish'}
      </button>
    </>
  );
}

/** Delete, asked twice in place. */
export function DeleteButton({ title, onDelete }: { title: string; onDelete: () => void }) {
  const [asking, setAsking] = useState(false);
  if (asking)
    return (
      <span className="ask">
        <button className="btn-quiet danger" autoFocus onClick={onDelete}>
          Delete for good
        </button>
        <button className="btn-quiet" onClick={() => setAsking(false)}>
          Keep
        </button>
      </span>
    );
  return (
    <button className="icon-only" aria-label={`Delete ${title}`} title="Delete" onClick={() => setAsking(true)}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
        <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
      </svg>
    </button>
  );
}
