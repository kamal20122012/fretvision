// Checks the shared library against the real database: save, exact duplicate, similar title, search, delete.
// Usage: npx tsx scripts/library-test.ts   (needs DATABASE_URL, e.g. from .env.local)
import '../server/env.js';
import { DEMOS } from '../src/demos.js';
import { deleteSong, saveSong, searchSongs, similarSongs } from '../server/songs.js';

const owner = 'library-test-script';
const base = DEMOS[3];
const song = { ...base, title: `Zz Test Bumblebee ${Date.now() % 100000}` };
const ids: string[] = [];
const check = (label: string, ok: boolean, detail = '') => console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`);

const first = await saveSong(song, { ownerId: owner, force: true });
check('saves a new song', first.kind === 'saved', first.kind);
if (first.kind === 'saved') ids.push(first.song.id);

const again = await saveSong({ ...song, title: 'Completely different name' }, { ownerId: 'someone-else' });
check('same notes under another title → duplicate', again.kind === 'duplicate', again.kind);

const shifted = { ...song, title: song.title.replace('Bumblebee', 'Bumble bee'), notes: song.notes.map((n) => ({ ...n })).slice(1) };
const similar = await saveSong(shifted, { ownerId: owner });
check('similar title, different notes → asks first', similar.kind === 'similar', similar.kind === 'similar' ? similar.matches.map((m) => m.title).join(', ') : similar.kind);

const forced = await saveSong(shifted, { ownerId: owner, force: true });
check('confirmed new → saved', forced.kind === 'saved', forced.kind);
if (forced.kind === 'saved') ids.push(forced.song.id);

const typo = await searchSongs('zz tset bumblbee');
check('typo-tolerant search finds it', typo.some((s) => ids.includes(s.id)), `${typo.length} results`);
const sim = await similarSongs('Flight of the bumble bee', '');
console.log('      similar to "Flight of the bumble bee":', sim.map((s) => s.title));

// Note allowance: with room for only one copy, a second, different song is refused until the first is removed.
process.env.NOTE_QUOTA = String(song.notes.length + 5);
const other = { ...DEMOS[2], title: `Zz Test Quota ${Date.now() % 100000}` };
const quotaOwner = 'library-test-quota';
const q1 = await saveSong(song.notes.length ? { ...song, title: song.title + ' q', notes: song.notes.slice(2) } : song, { ownerId: quotaOwner, force: true });
check('fits in the allowance → saved', q1.kind === 'saved', q1.kind);
const q2 = await saveSong(other, { ownerId: quotaOwner, force: true });
check('over the allowance → refused', q2.kind === 'quota', q2.kind === 'quota' ? `${q2.used}+${q2.needed} > ${q2.limit}` : q2.kind);
if (q1.kind === 'saved') check('removing a song frees room', (await deleteSong(q1.song.id, quotaOwner)) && (await saveSong(other, { ownerId: quotaOwner, force: true })).kind === 'saved');
for (const s of await searchSongs('zz test quota')) await deleteSong(s.id, quotaOwner);
delete process.env.NOTE_QUOTA;

check('someone else cannot delete', !(await deleteSong(ids[0], 'someone-else')));
for (const id of ids) check(`owner deletes ${id}`, await deleteSong(id, owner));
