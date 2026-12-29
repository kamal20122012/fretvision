// Checks saving, privacy, publishing, search, limits and the upgrade from the old all-public table.
// Runs on an in-memory Postgres, so it never touches real songs. Usage: npx tsx scripts/library-test.ts
import { DEMOS } from '../src/demos.js';
import { deleteSong, findBySource, fingerprint, loadSong, saveSong, searchSongs, setVisibility, similarSongs, usageFor } from '../server/songs.js';
import { useMemoryDb } from '../server/memoryDb.js';

let failed = 0;
const check = (label: string, ok: boolean, detail: unknown = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail !== '' ? `  (${detail})` : ''}`);
};
const db = await useMemoryDb();

// The table as it was before songs could be private, with one song in it.
await db.exec(`create extension if not exists pg_trgm;
  create table songs (id text primary key, title text not null, artist text not null default '', search text not null, fingerprint text not null unique,
  source_hash text, note_count int not null, measures int not null, tempo real not null, source_kind text not null, song jsonb not null, owner_id text,
  created_at timestamptz not null default now(), opens int not null default 0)`);
const old = DEMOS[0];
await db.query('insert into songs values ($1,$2,$3,$4,$5,null,$6,4,76,$7,$8,$9)', ['abcdefghijkm', old.title, old.artist, 'blues bend workout', fingerprint(old), old.notes.length, old.source_kind, JSON.stringify(old), 'ann']);
check('upgrade: an old song is kept and becomes private', (await searchSongs('', 'ann', 'mine'))[0]?.visibility === 'private');
check('upgrade: others no longer see it', (await searchSongs('', 'bob')).length === 0);

const song = { ...DEMOS[3], title: 'Bumblebee Test', artist: 'Rimsky' };
const hash = 'a'.repeat(64);
const a = await saveSong(song, { ownerId: 'ann', sourceHash: hash });
const id = a.kind === 'saved' ? a.song.id : '';
check('a new song is saved as private', a.kind === 'saved' && a.song.visibility === 'private');
check('its owner can open it', (await loadSong(id, 'ann'))?.mine === true);
check('nobody else can open it', (await loadSong(id, 'bob')) === null && (await loadSong(id, null)) === null);
check('nobody else finds it by search', (await searchSongs('bumblebee', 'bob')).length === 0 && (await searchSongs('bumblebee', null)).length === 0);
check('nobody else finds it by similar title', (await similarSongs('Bumblebee Test', 'Rimsky', 'bob')).length === 0);
check('nobody else finds it by its pages', (await findBySource(hash, 'bob')) === null && (await findBySource(hash, 'ann'))?.id === id);
const b = await saveSong(song, { ownerId: 'bob' });
check('the same notes saved by someone else reveal nothing', b.kind === 'saved' && b.song.mine);
check('the same notes twice for one person → duplicate', (await saveSong({ ...song, title: 'Other name' }, { ownerId: 'ann' })).kind === 'duplicate');

check('someone else cannot publish it', (await setVisibility(id, 'bob', 'public')).kind === 'missing' && (await loadSong(id, 'cat')) === null);
check('publishing makes it public', (await setVisibility(id, 'ann', 'public')).kind === 'saved' && (await loadSong(id, 'cat'))?.mine === false);
check('community search finds it, typos included', (await searchSongs('bumblbee tset', 'cat', 'public'))[0]?.id === id);
check('lists carry the printed opening', (await searchSongs('bumblebee', 'cat', 'public'))[0]?.opening.notes.length > 5);
check('publishing the same notes again → duplicate', (await setVisibility(b.kind === 'saved' ? b.song.id : '', 'bob', 'public')).kind === 'duplicate');
const c = await saveSong({ ...song, title: 'Bumble bee test', notes: song.notes.slice(1) }, { ownerId: 'cat', force: true });
const cid = c.kind === 'saved' ? c.song.id : '';
check('publishing a similar title asks first', (await setVisibility(cid, 'cat', 'public')).kind === 'similar');
check('…and goes through when confirmed', (await setVisibility(cid, 'cat', 'public', true)).kind === 'saved');
check('saving a similar title asks first', (await saveSong({ ...song, notes: song.notes.slice(2) }, { ownerId: 'dan' })).kind === 'similar');
check('making it private hides it again', (await setVisibility(id, 'ann', 'private')).kind === 'saved' && (await loadSong(id, 'cat')) === null);
const p = await saveSong({ ...DEMOS[2], title: 'Straight to public' }, { ownerId: 'ann', visibility: 'public' });
check('save and publish in one go', p.kind === 'saved' && p.song.visibility === 'public');

process.env.NOTE_QUOTA = String((await usageFor('bob')).used + 5);
check('over the note limit → refused', (await saveSong({ ...DEMOS[1], title: 'Too many' }, { ownerId: 'bob', force: true })).kind === 'quota');
delete process.env.NOTE_QUOTA;
check('someone else cannot delete', !(await deleteSong(id, 'bob')));
check('the owner can', await deleteSong(id, 'ann'));
process.exit(failed ? 1 : 0);
