// MCP connector: lets the learner's own AI (Claude, ChatGPT, or any MCP client) find songs, or read new
// sheet music in their chat and add it to their own (private) songs. Every tool needs the user signed in to FretVision: the client
// signs them in with Clerk (OAuth) on first use.
// Stateless Streamable HTTP: a fresh server per request, which suits serverless functions.
import type { Context } from 'hono';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import {
  authorizationServerMetadataHandler,
  clerkInstrumentHandler,
  isClerkAuthInfo,
  protectedResourceMetadataHandler,
  type McpAuthOptions,
} from '@clerk/mcp-tools/hono';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import { z } from 'zod';
import { SYSTEM_PROMPT } from '../src/ai/prompt.js';
import { NOTES_TEXT_HELP, parseNotesText, songProblems, STANDARD_TUNING } from '../src/ai/songInput.js';
import { SOURCE_KINDS, TEMPO_UNITS, type RawSong } from '../src/types.js';
import { authConfigured } from './auth.js';
import { recordConnectorUse, saveSong, searchSongs, type SongSummary } from './songs.js';

const INSTRUCTIONS = `FretVision turns sheet music into an animated 3D guitar lesson.
When the user shares a photo or PDF of music (tab, guitar notation, piano or vocal sheets, chord charts) and wants to learn or play it on guitar:
1. First call search_library with the title (and artist). If the piece is already there, give the user its link
   instead of transcribing it again.
2. Otherwise call how_to_transcribe once to get the transcription rules.
3. Read the music yourself and call add_song_to_library with every note.
4. Give the user the link it returns.
A song you add is private to the user. Set publish: true only when they ask to share it with the FretVision community.`;

const GUIDE = `${SYSTEM_PROMPT}

How to send it to FretVision
Call add_song_to_library. Put the notes in notes_text, in this compact format:
${NOTES_TEXT_HELP}

If a piece is too long for one call, send the first 32–64 measures, tell the user, and offer to continue with the next part as a separate song.
Fix and resend if the tool reports problems.`;

const link = (appUrl: string, s: SongSummary) => `${appUrl}/?song=${s.id}`;
const describe = (appUrl: string, s: SongSummary) =>
  `- "${s.title}"${s.artist ? ` by ${s.artist}` : ''}: ${s.notes} notes, ${s.measures} measures, ${s.mine ? (s.visibility === 'public' ? 'theirs, published' : 'theirs, private') : 'from the community'}. ${link(appUrl, s)}`;
/** What a chat gets to see of a song. */
const brief = (appUrl: string, { opening: _opening, ...s }: SongSummary) => ({ ...s, url: link(appUrl, s as SongSummary) });
const userOf = (extra: { authInfo?: AuthInfo }) => (isClerkAuthInfo(extra.authInfo) ? extra.authInfo.extra.userId : null);

function buildServer(appUrl: string) {
  const server = new McpServer({ name: 'fretvision', version: '1.1.0' }, { instructions: INSTRUCTIONS });

  server.registerTool(
    'search_library',
    {
      title: 'Search the FretVision library',
      description:
        'Find songs already transcribed in FretVision, by title and/or artist (typos are fine): the user\'s own songs and the ones the community published. Always search before transcribing a new sheet, so the same piece is not added twice.',
      inputSchema: { query: z.string().max(200).describe('Title and/or artist, e.g. "lagrima tarrega"') },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ query }, extra) => {
      const found = await searchSongs(query, userOf(extra), 'all', 10);
      const text = found.length
        ? `Songs in the library matching "${query}". Give the user the link of the one they want:\n${found.map((s) => describe(appUrl, s)).join('\n')}`
        : `Nothing in the library matches "${query}". To add it, call how_to_transcribe, read the music and call add_song_to_library.`;
      return { content: [{ type: 'text', text }], structuredContent: { results: found.map((s) => brief(appUrl, s)) } };
    },
  );

  server.registerTool(
    'how_to_transcribe',
    {
      title: 'How to transcribe for FretVision',
      description: 'Rules for reading sheet music into FretVision: timing, pitch, strings and frets, techniques, sections, and the note format add_song_to_library expects. Call this before add_song_to_library.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => ({ content: [{ type: 'text', text: GUIDE }] }),
  );

  server.registerTool(
    'add_song_to_library',
    {
      title: 'Add a song to FretVision',
      description:
        'Add a transcribed piece of music to the user\'s own songs in FretVision and get a link that opens it as a 3D guitar lesson (fretting hand, tab, playback). It is private to them unless publish is true. Follow the rules from how_to_transcribe. If a song with a similar title is already there, nothing is saved and the matches come back: ask the user, and call again with confirmed_new: true only if theirs is a different piece or arrangement.',
      inputSchema: {
        title: z.string().min(1).max(200),
        artist: z.string().max(200).default(''),
        tempo: z.number().describe('Beats per minute, counted in tempo_unit'),
        tempo_unit: z.enum(TEMPO_UNITS).default('quarter'),
        time_signature_beats: z.number().int().describe('Top number of the time signature'),
        time_signature_unit: z.number().int().describe('Bottom number of the time signature'),
        tuning: z.array(z.number().int()).length(6).default(STANDARD_TUNING).describe('Six MIDI numbers, low string first'),
        capo: z.number().int().default(0),
        source_kind: z.enum(SOURCE_KINDS),
        sections: z
          .array(z.object({ name: z.string(), start_measure: z.number().int(), end_measure: z.number().int() }))
          .default([])
          .describe('Practice sections covering every measure'),
        warnings: z.array(z.string()).default([]).describe('Anything unclear, assumed or simplified'),
        notes_text: z.string().max(400_000).describe(`Every note, one per line. ${NOTES_TEXT_HELP}`),
        publish: z
          .boolean()
          .default(false)
          .describe('true only if the user asked to share this song with everyone on FretVision. Otherwise it stays private to them.'),
        confirmed_new: z
          .boolean()
          .default(false)
          .describe('Set only after the user confirmed that their piece differs from the similar songs a previous call returned'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (a, extra) => {
      const authInfo = extra.authInfo;
      if (!isClerkAuthInfo(authInfo)) {
        return { isError: true, content: [{ type: 'text', text: 'The user needs to sign in to FretVision to add songs. Reconnect the FretVision connector and sign in.' }] };
      }
      let song: RawSong;
      try {
        song = {
          title: a.title,
          artist: a.artist,
          tempo: a.tempo,
          tempo_unit: a.tempo_unit,
          time_signature: { beats: a.time_signature_beats, beat_unit: a.time_signature_unit },
          tuning: a.tuning,
          capo: a.capo,
          source_kind: a.source_kind,
          sections: a.sections,
          warnings: a.warnings,
          notes: parseNotesText(a.notes_text),
        };
      } catch (e) {
        return { isError: true, content: [{ type: 'text', text: `Could not read notes_text: ${(e as Error).message}. Fix it and call again.` }] };
      }
      const problems = songProblems(song);
      if (problems.length) {
        return { isError: true, content: [{ type: 'text', text: `The song has problems, fix them and call again:\n- ${problems.join('\n- ')}` }] };
      }
      const result = await saveSong(song, { ownerId: authInfo.extra.userId, force: a.confirmed_new, visibility: a.publish ? 'public' : 'private' });
      if (result.kind === 'similar') {
        return {
          content: [
            {
              type: 'text',
              text: `Not saved yet: there are already songs with a similar title.\n${result.matches.map((s) => describe(appUrl, s)).join('\n')}\nAsk the user whether one of these is the piece they want. If theirs is a different piece or arrangement, call add_song_to_library again with confirmed_new: true.`,
            },
          ],
          structuredContent: { saved: false, similar: result.matches.map((s) => brief(appUrl, s)) },
        };
      }
      if (result.kind === 'quota') {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: `Not saved: this song has ${result.needed} notes, and the user's songs in FretVision already use ${result.used} of their ${result.limit}-note allowance. Tell the user; they can delete songs (in FretVision, My songs) to make room, or send a shorter section.`,
            },
          ],
        };
      }
      const url = link(appUrl, result.song);
      const text =
        result.kind === 'duplicate'
          ? `These exact notes are already in the user's songs as "${result.song.title}", so nothing new was saved. Give the user this link: ${url}`
          : `Saved "${song.title}" (${result.song.notes} notes, ${result.song.measures} measures) to the user's songs, ${result.song.visibility === 'public' ? 'published to the community' : a.publish ? 'kept private because the same notes are already published by someone' : 'private to them'}. Give the user this link to open it in FretVision: ${url}`;
      return { content: [{ type: 'text', text }], structuredContent: { saved: result.kind === 'saved', visibility: result.song.visibility, url, notes: result.song.notes, measures: result.song.measures } };
    },
  );
  return server;
}

/** APP_URL: the app's public address, or several separated by commas, the main one first. */
const appUrls = () => (process.env.APP_URL ?? '').split(',').map((u) => u.trim().replace(/\/$/, '')).filter(Boolean);

/** The public addresses of the MCP endpoint. Clerk checks that each OAuth token was issued for one of them. */
function resourceUrls(): string[] {
  const hosts = new Set<string>(appUrls());
  for (const v of [process.env.VERCEL_PROJECT_PRODUCTION_URL, process.env.VERCEL_BRANCH_URL, process.env.VERCEL_URL]) if (v) hosts.add(`https://${v}`);
  if (!process.env.VERCEL) for (const port of [5180, 8787]) hosts.add(`http://localhost:${port}`);
  return [...hosts].map((h) => `${h}/api/mcp`);
}

let authOptions: McpAuthOptions | null = null;
function mcpAuthOptions(): McpAuthOptions {
  return (authOptions ??= {
    resourceUrl: resourceUrls(),
    // Anyone can connect and list the tools; calling any of them signs the user in to FretVision first.
    challengeScopes: ['profile', 'email'],
  });
}

/** Serve one MCP request with the SDK's web-standard transport (stateless: POST only). */
async function serve(request: Request, authInfo?: AuthInfo) {
  if (request.method !== 'POST') {
    return new Response(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null }), {
      status: 405,
      headers: { 'content-type': 'application/json', allow: 'POST' },
    });
  }
  // Remember which AI app this user connected, so FretVision can show it as connected.
  if (isClerkAuthInfo(authInfo)) {
    // Awaited: a serverless function may stop as soon as the response is sent.
    await recordConnectorUse(authInfo.extra.userId, authInfo.clientId).catch((e) => console.error('connector use', e));
  }
  const server = buildServer(appUrlFor(request));
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request, { authInfo });
  } finally {
    await server.close();
  }
}

let mcpHandler: ((c: Context) => Promise<Response | void>) | null = null;
/** The /api/mcp route: Clerk checks the token (or lets public tools through), then the MCP server answers. */
export function handleMcp(c: Context) {
  if (!authConfigured()) return serve(c.req.raw);
  mcpHandler ??= clerkInstrumentHandler(async (request, { authInfo }) => serve(request, authInfo), mcpAuthOptions()) as never;
  return mcpHandler!(c);
}

/** RFC 9728 metadata that tells MCP clients to sign in with Clerk. */
export function protectedResourceMetadata(c: Context) {
  return protectedResourceMetadataHandler({ ...mcpAuthOptions(), properties: { resource_name: 'FretVision' } })(c);
}

export const authorizationServerMetadata = (c: Context) => authorizationServerMetadataHandler()(c);

/** The public address of the app, for links: the first APP_URL if set, else the address this request came in on. */
function appUrlFor(req: Request) {
  const [main] = appUrls();
  if (main) return main;
  if (process.env.VERCEL_ENV === 'production' && process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  const u = new URL(req.url);
  const host = req.headers.get('x-forwarded-host') ?? u.host;
  const proto = req.headers.get('x-forwarded-proto') ?? u.protocol.replace(':', '');
  return `${proto}://${host}`;
}
