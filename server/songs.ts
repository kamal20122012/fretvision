// The shared song library, in Neon Postgres (DATABASE_URL). Anyone can search and open songs; adding one needs a
// signed-in user. Duplicates are caught three ways: the same notes (fingerprint), the same uploaded file
// (source hash), and a similar title and artist (trigram similarity), which the caller can override.
import { createHash, randomBytes } from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import type { RawSong } from '../src/types.js';

const ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Unguessable short id (12 chars, ~70 bits). */
function newId() {
  return Array.from(randomBytes(12), (b) => ALPHABET[b % ALPHABET.length]).join('');
}

export const validId = (id: string) => /^[a-zA-Z0-9]{12}$/.test(id);
export const validHash = (h: string) => /^[a-f0-9]{64}$/.test(h);

let sqlClient: ReturnType<typeof neon> | null = null;
function sql() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('The song library is not set up (DATABASE_URL is missing).');
  return (sqlClient ??= neon(url));
}

let ready: Promise<void> | null = null;
/** Create the table on first use (idempotent), so a fresh database needs no migration step. */
function ensureSchema() {
  return (ready ??= (async () => {
    const q = sql();
    await q`create extension if not exists pg_trgm`;
    await q`create table if not exists songs (
      id text primary key,
      title text not null,
      artist text not null default '',
      search text not null,
      fingerprint text not null unique,
      source_hash text,
      note_count int not null,
      measures int not null,
      tempo real not null,
      source_kind text not null,
      song jsonb not null,
      owner_id text,
      created_at timestamptz not null default now(),
      opens int not null default 0
    )`;
    await q`create index if not exists songs_search_trgm on songs using gin (search gin_trgm_ops)`;
    await q`create index if not exists songs_source_hash on songs (source_hash)`;
    await q`create index if not exists songs_created on songs (created_at desc)`;
    await q`create table if not exists connector_use (
      user_id text not null,
      client text not null,
      first_used timestamptz not null default now(),
      last_used timestamptz not null default now(),
      calls int not null default 1,
      primary key (user_id, client)
    )`;
  })().catch((e) => {
    ready = null;
    throw e;
  }));
}

/** Lower case, accents and punctuation removed: what search and the similarity check compare. */
export function searchText(title: string, artist = '') {
  return `${title} ${artist}`
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Identifies the music itself: the same notes give the same fingerprint, whatever the title says. */
export function fingerprint(song: RawSong) {
  const notes = song.notes
    .map((n) => [n.measure, n.beat, n.duration, n.midi, n.string, n.fret].join(':'))
    .sort()
    .join('|');
  return createHash('sha256').update(`${song.tuning.join(',')}#${song.capo}#${notes}`).digest('hex');
}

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
}

type Row = Record<string, unknown>;
const summary = (r: Row, userId?: string | null): SongSummary => ({
  id: r.id as string,
  title: r.title as string,
  artist: r.artist as string,
  notes: r.note_count as number,
  measures: r.measures as number,
  tempo: r.tempo as number,
  source_kind: r.source_kind as string,
  created_at: new Date(r.created_at as string).toISOString(),
  mine: Boolean(userId && r.owner_id === userId),
});

/** Search by title and artist, typo-tolerant; the newest songs when the query is empty. */
export async function searchSongs(query: string, userId?: string | null, limit = 20): Promise<SongSummary[]> {
  await ensureSchema();
  const q = searchText(query);
  const rows = (
    q
      ? await sql()`select * from songs
          where search ilike ${'%' + q + '%'} or word_similarity(${q}, search) > 0.35
          order by (search ilike ${'%' + q + '%'}) desc, word_similarity(${q}, search) desc, opens desc
          limit ${limit}`
      : await sql()`select * from songs order by created_at desc limit ${limit}`
  ) as Row[];
  return rows.map((r) => summary(r, userId));
}

/** Songs whose title and artist look like this one: candidates for "is it already here?". */
export async function similarSongs(title: string, artist: string, userId?: string | null): Promise<SongSummary[]> {
  await ensureSchema();
  const q = searchText(title, artist);
  const t = searchText(title);
  if (!q) return [];
  const rows = (await sql()`select * from songs
    where similarity(search, ${q}) > 0.45 or (length(${t}) >= 4 and word_similarity(${t}, search) > 0.8)
    order by similarity(search, ${q}) desc limit 5`) as Row[];
  return rows.map((r) => summary(r, userId));
}

export async function findBySource(hash: string, userId?: string | null): Promise<SongSummary | null> {
  if (!validHash(hash)) return null;
  await ensureSchema();
  const rows = (await sql()`select * from songs where source_hash = ${hash} order by created_at limit 1`) as Row[];
  return rows[0] ? summary(rows[0], userId) : null;
}

/** How many notes one user may keep in the shared library (all their songs together). Keeps the database small. */
export const noteQuota = () => Math.max(0, Number(process.env.NOTE_QUOTA) || 20_000);

export async function usageFor(ownerId: string) {
  await ensureSchema();
  const rows = (await sql()`select coalesce(sum(note_count), 0)::int as used, count(*)::int as songs from songs where owner_id = ${ownerId}`) as Row[];
  return { used: rows[0].used as number, songs: rows[0].songs as number, limit: noteQuota() };
}

export type SaveResult =
  | { kind: 'saved'; song: SongSummary }
  | { kind: 'duplicate'; song: SongSummary }
  | { kind: 'similar'; matches: SongSummary[] }
  | { kind: 'quota'; used: number; limit: number; needed: number };

/**
 * Add a song to the library. The same notes are never stored twice: the existing entry comes back instead.
 * A user's songs together may hold at most noteQuota() notes; over it, nothing is saved ('quota').
 * Unless `force`, a song whose title and artist match one already there is not saved: the matches come back so
 * the user can open one of them or confirm theirs is a different piece or version.
 */
export async function saveSong(song: RawSong, opts: { ownerId: string; sourceHash?: string; force?: boolean }): Promise<SaveResult> {
  await ensureSchema();
  const fp = fingerprint(song);
  const same = (await sql()`select * from songs where fingerprint = ${fp}`) as Row[];
  if (same[0]) return { kind: 'duplicate', song: summary(same[0], opts.ownerId) };
  if (!opts.force) {
    const matches = await similarSongs(song.title, song.artist, opts.ownerId);
    if (matches.length) return { kind: 'similar', matches };
  }
  // The same notes already stored don't count (handled above); new notes must fit in the user's allowance.
  const usage = await usageFor(opts.ownerId);
  if (usage.used + song.notes.length > usage.limit) return { kind: 'quota', used: usage.used, limit: usage.limit, needed: song.notes.length };
  const id = newId();
  const measures = Math.max(0, ...song.notes.map((n) => n.measure));
  const sourceHash = opts.sourceHash && validHash(opts.sourceHash) ? opts.sourceHash : null;
  const rows = (await sql()`insert into songs (id, title, artist, search, fingerprint, source_hash, note_count, measures, tempo, source_kind, song, owner_id)
    values (${id}, ${song.title}, ${song.artist ?? ''}, ${searchText(song.title, song.artist)}, ${fp}, ${sourceHash},
            ${song.notes.length}, ${measures}, ${song.tempo}, ${song.source_kind}, ${JSON.stringify(song)}, ${opts.ownerId})
    on conflict (fingerprint) do nothing
    returning *`) as Row[];
  if (rows[0]) return { kind: 'saved', song: summary(rows[0], opts.ownerId) };
  // Someone saved the same notes a moment ago.
  const again = (await sql()`select * from songs where fingerprint = ${fp}`) as Row[];
  return { kind: 'duplicate', song: summary(again[0], opts.ownerId) };
}

export async function loadSong(id: string): Promise<RawSong | null> {
  if (!validId(id)) return null;
  await ensureSchema();
  const rows = (await sql()`update songs set opens = opens + 1 where id = ${id} returning song`) as Row[];
  return (rows[0]?.song as RawSong) ?? null;
}

/** Only the person who added a song can remove it. */
export async function deleteSong(id: string, ownerId: string): Promise<boolean> {
  if (!validId(id)) return false;
  await ensureSchema();
  const rows = (await sql()`delete from songs where id = ${id} and owner_id = ${ownerId} returning id`) as Row[];
  return rows.length > 0;
}

// --- Which AI apps a user has connected through the MCP connector -----------------------------------------------

/** A readable name for an OAuth client id (with client ID metadata documents the id is a URL on the app's domain). */
export function clientName(clientId: string) {
  const id = clientId.toLowerCase();
  if (/claude\.ai|anthropic|claude\.com/.test(id)) return 'Claude';
  if (/chatgpt|openai/.test(id)) return 'ChatGPT';
  try {
    return new URL(clientId).hostname.replace(/^www\./, '');
  } catch {
    return 'Another AI app';
  }
}

/** Note that this user's AI app just called the connector. */
export async function recordConnectorUse(userId: string, clientId: string) {
  await ensureSchema();
  const client = clientName(clientId);
  await sql()`insert into connector_use (user_id, client) values (${userId}, ${client})
    on conflict (user_id, client) do update set last_used = now(), calls = connector_use.calls + 1`;
}

export interface ConnectorUse {
  client: string;
  first_used: string;
  last_used: string;
  calls: number;
}

export async function connectorUseFor(userId: string): Promise<ConnectorUse[]> {
  await ensureSchema();
  return (await sql()`select client, first_used, last_used, calls from connector_use where user_id = ${userId} order by last_used desc`) as ConnectorUse[];
}
