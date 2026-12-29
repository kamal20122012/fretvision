// Client for the user's own songs and the community's (/api/library, /api/songs). Songs are private until published.
// Every call sends the user's Clerk session token.
import type { RawSong } from './types';

export interface SongSummary {
  id: string;
  title: string;
  artist: string;
  notes: number;
  measures: number;
  tempo: number;
  source_kind: string;
  created_at: string;
  mine: boolean;
  visibility: 'private' | 'public';
  opening: Pick<RawSong, 'notes' | 'time_signature' | 'tuning' | 'capo'>;
}

export type SaveResult =
  | { kind: 'saved' | 'duplicate'; song: SongSummary }
  | { kind: 'similar'; matches: SongSummary[] }
  | { kind: 'quota'; used: number; limit: number; needed: number };

export interface Usage {
  used: number;
  songs: number;
  limit: number;
}

export async function libraryUsage(getToken: GetToken): Promise<Usage> {
  const res = await fetch('/api/library/usage', { headers: await headers(getToken) });
  return json<Usage>(res);
}

type GetToken = () => Promise<string | null>;

async function headers(getToken?: GetToken): Promise<Record<string, string>> {
  const token = getToken ? await getToken() : null;
  return token ? { authorization: `Bearer ${token}` } : {};
}

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 409) throw new Error(body.error ?? `The library answered ${res.status}.`);
  return body as T;
}

export async function searchLibrary(scope: 'mine' | 'public', q: string, getToken: GetToken, signal?: AbortSignal): Promise<SongSummary[]> {
  const res = await fetch(`/api/library?scope=${scope}&limit=${scope === 'mine' ? 200 : 50}&q=${encodeURIComponent(q)}`, { headers: await headers(getToken), signal });
  return (await json<{ results: SongSummary[] }>(res)).results;
}

export async function fetchSong(id: string, getToken: GetToken): Promise<RawSong> {
  const res = await fetch(`/api/songs/${encodeURIComponent(id)}`, { headers: await headers(getToken) });
  return (await json<{ song: RawSong }>(res)).song;
}

/** Was this exact sheet read before? Returns the library song made from it, if any. */
export async function findBySource(hash: string, getToken: GetToken): Promise<SongSummary | null> {
  const res = await fetch(`/api/library/source/${hash}`, { headers: await headers(getToken) });
  return (await json<{ song: SongSummary | null }>(res)).song;
}

/** Keep a song in the user's account. Nobody else sees it. */
export async function saveSong(song: RawSong, getToken: GetToken, sourceHash?: string): Promise<SaveResult> {
  const res = await fetch('/api/library', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(await headers(getToken)) },
    body: JSON.stringify({ song, sourceHash, force: true }),
  });
  return json<SaveResult>(res);
}

/** Publish one of the user's songs to the community, or make it private again. */
export async function setVisibility(id: string, visibility: 'private' | 'public', getToken: GetToken, force = false): Promise<SaveResult> {
  const res = await fetch(`/api/library/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', ...(await headers(getToken)) },
    body: JSON.stringify({ visibility, force }),
  });
  return json<SaveResult>(res);
}

export async function deleteSong(id: string, getToken: GetToken) {
  const res = await fetch(`/api/library/${id}`, { method: 'DELETE', headers: await headers(getToken) });
  await json(res);
}

/** SHA-256 of the uploaded pages, in order: the same files give the same hash. */
export async function hashFiles(files: File[]): Promise<string> {
  const parts = await Promise.all(files.map(async (f) => new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()))));
  const all = new Uint8Array(parts.length * 32);
  parts.forEach((p, i) => all.set(p, i * 32));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', all));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}
