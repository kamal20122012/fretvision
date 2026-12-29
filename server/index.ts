// Local development server for the API (npm run dev). The Bedrock key in .env, if any, enables server-side reading.
// env.js must come first: other modules read process.env when they load.
import './env.js';
import { serve } from '@hono/node-server';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app } from './app.js';
import { hasServerKey, MODEL } from './transcribe.js';

if (process.env.FRETVISION_OFFLINE) await (await import('./memoryDb.js')).useMemoryDb();

const PORT = Number(process.env.PORT ?? 8787);
// Links made by the MCP connector should open the Vite app, not this API port.
process.env.APP_URL ??= 'http://localhost:5180';

// Local only (not part of the Vercel app): the browser's STL export writes its parts here (src/scene/stlExport.ts).
app.post('/api/dev/stl/:part', async (c) => {
  const part = c.req.param('part');
  if (!/^[a-z0-9-]{1,40}$/.test(part)) return c.text('bad part name', 400);
  const dir = join(process.cwd(), 'exports', 'stl');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${part}.stl`), Buffer.from(await c.req.arrayBuffer()));
  return c.json({ ok: true });
});

serve({ fetch: app.fetch, port: PORT }, () =>
  console.log(`FretVision API on http://localhost:${PORT} (server key: ${hasServerKey() ? MODEL : 'none'}, MCP at /api/mcp)`),
);
