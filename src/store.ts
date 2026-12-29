// Small app state: the song library (persisted in localStorage), React hooks over the transport, and a
// frame-rate hook for UI that follows the playhead.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { transport } from './audio/transport';
import type { RawSong } from './types';

export interface LibraryEntry {
  id: string;
  title: string;
  artist: string;
  createdAt: number;
  raw: RawSong;
  demo?: boolean;
  sourceHash?: string; // SHA-256 of the pages it was read from
  sharedId?: string; // its id on the server: this entry is then a copy that opens faster and keeps tempo fixes
}

const LEGACY_KEY = 'fretvision.library.v1';
let KEY = LEGACY_KEY;

/** Each signed-in user keeps their own saved songs in this browser. Songs saved before accounts existed go to the
 * first user who signs in here. */
export function setLibraryUser(userId: string | null) {
  KEY = userId ? `${LEGACY_KEY}:${userId}` : LEGACY_KEY;
  if (userId && localStorage.getItem(KEY) === null && localStorage.getItem(LEGACY_KEY) !== null) {
    localStorage.setItem(KEY, localStorage.getItem(LEGACY_KEY)!);
    localStorage.removeItem(LEGACY_KEY);
  }
}

export function loadLibrary(): LibraryEntry[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]');
  } catch {
    return [];
  }
}

/** Songs with a sharedId are copies of ones kept on the server, so they make way first when space runs out. A song
 * that exists only in this browser is never dropped to make room. */
function write(list: LibraryEntry[]) {
  const dropOne = () => {
    const i = list.findLastIndex((e) => e.sharedId);
    if (i <= 0) return false;
    list.splice(i, 1);
    return true;
  };
  while (list.length > 50 && dropOne());
  for (;;) {
    try {
      return localStorage.setItem(KEY, JSON.stringify(list));
    } catch (e) {
      if (!dropOne()) throw e;
    }
  }
}

export function saveToLibrary(entry: LibraryEntry) {
  const list = loadLibrary().filter((e) => e.id !== entry.id);
  list.unshift(entry);
  write(list);
}

export function updateLibraryRaw(id: string, raw: RawSong) {
  const list = loadLibrary();
  const e = list.find((x) => x.id === id);
  if (!e) return;
  e.raw = raw;
  localStorage.setItem(KEY, JSON.stringify(list));
}

export function updateLibraryEntry(id: string, patch: Partial<LibraryEntry>) {
  const list = loadLibrary();
  const e = list.find((x) => x.id === id);
  if (!e) return;
  Object.assign(e, patch);
  localStorage.setItem(KEY, JSON.stringify(list));
}

export function removeFromLibrary(id: string) {
  localStorage.setItem(KEY, JSON.stringify(loadLibrary().filter((e) => e.id !== id)));
}

export function useTransport() {
  return useSyncExternalStore(transport.subscribe, transport.getState);
}

/** The playhead position in beats, refreshed every animation frame (or every `everyMs`). */
export function useBeat(everyMs = 0) {
  const [beat, setBeat] = useState(transport.getBeat());
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const loop = (t: number) => {
      if (t - last >= everyMs) {
        last = t;
        setBeat(transport.getBeat());
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [everyMs]);
  return beat;
}

export function formatTime(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
