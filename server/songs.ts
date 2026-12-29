// Everyone's songs, in Neon Postgres (DATABASE_URL). A song is private to the person who added it until they publish
// it; published songs are the community library. Every read here takes the user asking, and private songs of others
// never come back, not even as "you already have this". Duplicates are caught three ways: the same notes
// (fingerprint), the same uploaded file (source hash), and, when publishing, a similar title and artist.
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

type Sql = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
let sqlClient: Sql | null = null;
/** Use another Postgres (the tests and offline development use an in-memory one). */
export function useSql(client: Sql) {
  sqlClient = client;
  ready = null;
}
function sql(): Sql {
  if (sqlClient) return sqlClient;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('The song library is not set up (DATABASE_URL is missing).');
  return (sqlClient = neon(url) as unknown as Sql);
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
      fingerprint text not null,
      source_hash text,
      note_count int not null,
      measures int not null,
      tempo real not null,
      source_kind text not null,
      song jsonb not null,
      owner_id text,
      created_at timestamptz not null default now(),
      opens int not null default 0,
      visibility text not null default 'private' check (visibility in ('private', 'public'))
    )`;
    // Databases from before songs could be private: everything had been shared automatically, so it all becomes
    // private and its owner chooses what to publish. The same notes may now be in two people's songs.
    await q`alter table songs add column if not exists visibility text not null default 'private' check (visibility in ('private', 'public'))`;
    await q`alter table songs drop constraint if exists songs_fingerprint_key`;
    await q`create unique index if not exists songs_owner_fingerprint on songs (owner_id, fingerprint)`;
    await q`create unique index if not exists songs_public_fingerprint on songs (fingerprint) where visibility = 'public'`;
    await q`create index if not exists songs_owner on songs (owner_id, created_at desc)`;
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
  visibility: Visibility;
  /** The opening notes as [beat from the start, pitch], for the little picture of the riff in lists. */
  riff: [number, number][];
}

export type Visibility = 'private' | 'public';
/** Which songs to look through: the user's own, the published ones, or everything they may open. */
export type Scope = 'mine' | 'public' | 'all';

type Row = Record<string, unknown>;
function riffOf(r: Row): [number, number][] {
  const notes = (r.opening ?? []) as { measure: number; beat: number; midi: number }[];
  if (!notes.length) return [];
  const bar = ((r.beats as number) * 4) / ((r.beat_unit as number) || 4) || 4;
  const at = (n: { measure: number; beat: number }) => (n.measure - 1) * bar + n.beat - 1;
  const first = Math.min(...notes.map(at));
  return notes.map((n) => [Math.round((at(n) - first) * 100) / 100, n.midi]);
}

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
  visibility: r.visibility as Visibility,
  riff: riffOf(r),
});

/** Search by title and artist, typo-tolerant; the newest songs when the query is empty. */
export async function searchSongs(query: string, userId: string | null, scope: Scope = 'all', limit = 20): Promise<SongSummary[]> {
  await ensureSchema();
  const q = searchText(query);
  const like = `%${q}%`;
  const mine = scope !== 'public';
  const shared = scope !== 'mine';
  const rows = (await sql()`select id, title, artist, note_count, measures, tempo, source_kind, created_at, owner_id, visibility,
      jsonb_path_query_array(song, '$.notes[0 to 39]') as opening,
      (song #>> '{time_signature,beats}')::float8 as beats, (song #>> '{time_signature,beat_unit}')::float8 as beat_unit
    from songs
    where ((${mine}::boolean and owner_id = ${userId}::text) or (${shared}::boolean and visibility = 'public'))
      and (${q}::text = '' or search ilike ${like}::text or word_similarity(${q}::text, search) > 0.35)
    order by case when ${q}::text = '' then 0 when search ilike ${like}::text then 2 else word_similarity(${q}::text, search) end desc,
      created_at desc
    limit ${limit}`) as Row[];
  return rows.map((r) => summary(r, userId));
}

/** Songs the user can open whose title and artist look like this one: candidates for "is it already here?". */
export async function similarSongs(title: string, artist: string, userId: string | null, scope: Scope = 'all', except = ''): Promise<SongSummary[]> {
  await ensureSchema();
  const q = searchText(title, artist);
  const t = searchText(title);
  if (!q) return [];
  const mine = scope !== 'public';
  const shared = scope !== 'mine';
  const rows = (await sql()`select * from songs
    where ((${mine}::boolean and owner_id = ${userId}::text) or (${shared}::boolean and visibility = 'public')) and id <> ${except}::text
      and (similarity(search, ${q}::text) > 0.45 or (length(${t}::text) >= 4 and word_similarity(${t}::text, search) > 0.8))
    order by similarity(search, ${q}::text) desc limit 5`) as Row[];
  return rows.map((r) => summary(r, userId));
}

export async function findBySource(hash: string, userId: string | null): Promise<SongSummary | null> {
  if (!validHash(hash)) return null;
  await ensureSchema();
  const rows = (await sql()`select * from songs where source_hash = ${hash} and (visibility = 'public' or owner_id = ${userId}::text)
    order by (owner_id = ${userId}::text) desc, created_at limit 1`) as Row[];
  return rows[0] ? summary(rows[0], userId) : null;
}

/** How many notes one user may keep (all their songs together, private and published). Keeps the database small. */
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
 * Add a song to the user's own songs: private, unless `visibility` says otherwise. The same notes are not kept twice
 * for one user: their existing song comes back. All their songs together may hold noteQuota() notes; over it, nothing
 * is saved ('quota'). Unless `force`, a title and artist close to a song the user can already open is not saved:
 * the matches come back, so they can open one or confirm that theirs is a different piece or version.
 */
export async function saveSong(song: RawSong, opts: { ownerId: string; sourceHash?: string; force?: boolean; visibility?: Visibility }): Promise<SaveResult> {
  await ensureSchema();
  const fp = fingerprint(song);
  const own = async () => ((await sql()`select * from songs where fingerprint = ${fp} and owner_id = ${opts.ownerId}`) as Row[])[0];
  const same = await own();
  if (same) return { kind: 'duplicate', song: summary(same, opts.ownerId) };
  if (!opts.force) {
    const matches = await similarSongs(song.title, song.artist, opts.ownerId);
    if (matches.length) return { kind: 'similar', matches };
  }
  const usage = await usageFor(opts.ownerId);
  if (usage.used + song.notes.length > usage.limit) return { kind: 'quota', used: usage.used, limit: usage.limit, needed: song.notes.length };
  const id = newId();
  const measures = song.notes.reduce((m, n) => Math.max(m, n.measure), 0);
  const sourceHash = opts.sourceHash && validHash(opts.sourceHash) ? opts.sourceHash : null;
  const rows = (await sql()`insert into songs (id, title, artist, search, fingerprint, source_hash, note_count, measures, tempo, source_kind, song, owner_id, visibility)
    values (${id}, ${song.title}, ${song.artist ?? ''}, ${searchText(song.title, song.artist)}, ${fp}, ${sourceHash},
            ${song.notes.length}, ${measures}, ${song.tempo}, ${song.source_kind}, ${JSON.stringify(song)}::jsonb, ${opts.ownerId}, 'private')
    on conflict (owner_id, fingerprint) do nothing
    returning *`) as Row[];
  if (!rows[0]) return { kind: 'duplicate', song: summary((await own())!, opts.ownerId) }; // saved a moment ago
  if (opts.visibility === 'public') {
    const r = await setVisibility(id, opts.ownerId, 'public', true);
    if (r.kind === 'saved') return r;
  }
  return { kind: 'saved', song: summary(rows[0], opts.ownerId) };
}

export type PublishResult = { kind: 'saved' | 'duplicate'; song: SongSummary } | { kind: 'similar'; matches: SongSummary[] } | { kind: 'missing' };

/**
 * Publish one of the user's songs to the community, or make it private again. Publishing the exact notes of a song
 * that is already published changes nothing ('duplicate'); a similar title asks first, unless `force`.
 */
export async function setVisibility(id: string, ownerId: string, visibility: Visibility, force = false): Promise<PublishResult> {
  if (!validId(id)) return { kind: 'missing' };
  await ensureSchema();
  const row = ((await sql()`select * from songs where id = ${id} and owner_id = ${ownerId}`) as Row[])[0];
  if (!row) return { kind: 'missing' };
  if (visibility === 'public' && row.visibility !== 'public') {
    const same = ((await sql()`select * from songs where fingerprint = ${row.fingerprint} and visibility = 'public'`) as Row[])[0];
    if (same) return { kind: 'duplicate', song: summary(same, ownerId) };
    if (!force) {
      const matches = await similarSongs(row.title as string, row.artist as string, ownerId, 'public', id);
      if (matches.length) return { kind: 'similar', matches };
    }
  }
  const rows = (await sql()`update songs set visibility = ${visibility} where id = ${id} and owner_id = ${ownerId} returning *`) as Row[];
  return rows[0] ? { kind: 'saved', song: summary(rows[0], ownerId) } : { kind: 'missing' };
}

/** A song the user may open: published, or their own. */
export async function loadSong(id: string, userId: string | null): Promise<{ song: RawSong; mine: boolean } | null> {
  if (!validId(id)) return null;
  await ensureSchema();
  const rows = (await sql()`update songs set opens = opens + 1 where id = ${id} and (visibility = 'public' or owner_id = ${userId}::text) returning song, owner_id`) as Row[];
  return rows[0] ? { song: rows[0].song as RawSong, mine: rows[0].owner_id === userId } : null;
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
