// One song in a list: its printed opening, its name, and for your own songs who can see it.
import { useState, type ReactNode } from 'react';
import type { SongSummary } from '../library';
import { Strip, type Opening } from './Strip';

interface Props {
  title: string;
  artist?: string;
  detail: string;
  opening: Opening;
  onOpen: () => void;
  busy?: boolean;
  children?: ReactNode; // status and actions at the end of the row
  note?: ReactNode; // a message under the row
}

export function SongRow({ title, artist, detail, opening, onOpen, busy, children, note }: Props) {
  return (
    <li className="song">
      <div className="song-line">
        <button className="song-open" onClick={onOpen} disabled={busy}>
          <span className="song-name">
            <b>{title}</b>
            <span>{busy ? 'Opening…' : artist ? `${artist}, ${detail}` : detail}</span>
          </span>
          <Strip of={opening} />
        </button>
        {children && <div className="song-side">{children}</div>}
      </div>
      {note && <div className="song-note">{note}</div>}
    </li>
  );
}

/** Who can see one of your songs, and the switch between private and published. */
export function Visibility({ song, busy, onChange }: { song: SongSummary; busy: boolean; onChange: (v: 'private' | 'public') => void }) {
  const pub = song.visibility === 'public';
  return (
    <>
      <span className={`who ${pub ? 'pub' : ''}`} title={pub ? 'Anyone on FretVision can find and open it' : 'Only you can see it'}>
        {pub ? 'Published' : 'Private'}
      </span>
      <button className="word" disabled={busy} onClick={() => onChange(pub ? 'private' : 'public')}>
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
        <button className="word danger" autoFocus onClick={onDelete}>
          Delete for good
        </button>
        <button className="word" onClick={() => setAsking(false)}>
          Keep
        </button>
      </span>
    );
  return (
    <button className="word" aria-label={`Delete ${title}`} onClick={() => setAsking(true)}>
      Delete
    </button>
  );
}
