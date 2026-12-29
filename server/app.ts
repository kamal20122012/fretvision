// FretVision API (one Hono app, served by server/index.ts locally and by api/index.ts on Vercel).
import { Hono, type Context } from 'hono';
import { authConfigured, userIdFrom } from './auth.js';
import { authorizationServerMetadata, handleMcp, protectedResourceMetadata } from './mcp.js';
import { connectorUseFor, deleteSong, findBySource, loadSong, saveSong, searchSongs, setVisibility, usageFor, type Scope } from './songs.js';
import { hasServerKey, MODEL, transcribeWithServerKey } from './transcribe.js';
import { songProblems } from '../src/ai/songInput.js';
import type { RawSong } from '../src/types.js';

export const app = new Hono();

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: (err as Error).message || 'Server error' }, 500);
});

app.get('/api/health', (c) =>
  c.json({ ok: true, serverKey: hasServerKey(), model: hasServerKey() ? MODEL : null, auth: authConfigured(), library: Boolean(process.env.DATABASE_URL) }),
);

/** Everything except the health check needs a signed-in user (when sign-in is configured). Built-in demos ship
 * with the app itself, so signed-out visitors can still try those. */
async function requireUser(c: Context): Promise<string | Response> {
  if (!authConfigured()) return 'local-dev';
  const userId = await userIdFrom(c.req.raw);
  return userId ?? c.json({ error: 'Sign in to FretVision first.' }, 401);
}

app.post('/api/transcribe', async (c) => {
  const user = await requireUser(c);
  if (typeof user !== 'string') return user;
  if (!hasServerKey()) return c.json({ error: 'No server key here: use your own key.' }, 404);
  return transcribeWithServerKey(c);
});

// Songs: the user's own (scope=mine), the published ones (scope=public), or both.
app.get('/api/library', async (c) => {
  const userId = await requireUser(c);
  if (typeof userId !== 'string') return userId;
  const asked = c.req.query('scope');
  const scope: Scope = asked === 'mine' || asked === 'public' ? asked : 'all';
  const results = await searchSongs(c.req.query('q') ?? '', userId, scope, Math.min(200, Math.max(1, Number(c.req.query('limit')) || 20)));
  return c.json({ results });
});

// Was this exact file read before? (SHA-256 of the uploaded pages, computed in the browser.)
app.get('/api/library/source/:hash', async (c) => {
  const userId = await requireUser(c);
  if (typeof userId !== 'string') return userId;
  const song = await findBySource(c.req.param('hash'), userId);
  return c.json({ song });
});

// Save a song to the user's own songs. It stays private until they publish it.
app.post('/api/library', async (c) => {
  const userId = await requireUser(c);
  if (typeof userId !== 'string') return userId;
  const body = await c.req.json().catch(() => null);
  const song = body?.song as RawSong | undefined;
  if (!song || !Array.isArray(song.notes)) return c.json({ error: 'No song in the request.' }, 400);
  const problems = songProblems(song);
  if (problems.length) return c.json({ error: `The song has problems: ${problems.join('; ')}` }, 400);
  const result = await saveSong(song, { ownerId: userId, sourceHash: body.sourceHash, force: body.force === true });
  return c.json(result, result.kind === 'similar' || result.kind === 'quota' ? 409 : 200);
});

// Publish one of the user's songs, or make it private again.
app.patch('/api/library/:id', async (c) => {
  const userId = await requireUser(c);
  if (typeof userId !== 'string') return userId;
  const body = await c.req.json().catch(() => null);
  if (body?.visibility !== 'public' && body?.visibility !== 'private') return c.json({ error: 'visibility must be "public" or "private".' }, 400);
  const result = await setVisibility(c.req.param('id'), userId, body.visibility, body.force === true);
  if (result.kind === 'missing') return c.json({ error: 'That song is not one of yours.' }, 404);
  return c.json(result, result.kind === 'similar' ? 409 : 200);
});

// How much of the user's note allowance their songs use.
app.get('/api/library/usage', async (c) => {
  const userId = await requireUser(c);
  if (typeof userId !== 'string') return userId;
  return c.json(await usageFor(userId));
});

// Which AI apps (Claude, ChatGPT…) this user has connected through the MCP connector, and when they last used it.
app.get('/api/connector', async (c) => {
  const userId = await requireUser(c);
  if (typeof userId !== 'string') return userId;
  return c.json({ url: `${new URL(c.req.url).origin}/api/mcp`, apps: await connectorUseFor(userId) });
});

app.delete('/api/library/:id', async (c) => {
  const userId = await requireUser(c);
  if (typeof userId !== 'string') return userId;
  const ok = await deleteSong(c.req.param('id'), userId);
  return ok ? c.json({ ok }) : c.json({ error: 'Not found, or added by someone else.' }, 404);
});

// One song, opened in the browser with /?song=<id> (links from the library and from the MCP connector).
app.get('/api/songs/:id', async (c) => {
  const user = await requireUser(c);
  if (typeof user !== 'string') return user;
  const found = await loadSong(c.req.param('id'), user);
  return found ? c.json(found) : c.json({ error: 'This song is private or was removed. Ask the person who sent the link to publish it.' }, 404);
});

// MCP connector, and the OAuth discovery documents that let Claude / ChatGPT sign the user in with Clerk.
// On Vercel, vercel.json rewrites /api/* and /.well-known/* to the one function (api/index.ts).
app.all('/api/mcp', (c) => handleMcp(c));
app.on(['GET', 'OPTIONS'], '/.well-known/oauth-protected-resource/api/mcp', (c) => protectedResourceMetadata(c));
app.on(['GET', 'OPTIONS'], '/.well-known/oauth-protected-resource', (c) => protectedResourceMetadata(c));
app.on(['GET', 'OPTIONS'], '/.well-known/oauth-authorization-server', (c) => authorizationServerMetadata(c));
