// Transcription with the server's own key (AWS_BEDROCK_API_KEY or the AWS credential chain). Only used when the
// app runs where that key is configured (local development); deployed copies use each learner's own key in the browser
// (src/ai/transcribe.ts) or their own AI through the MCP connector (server/mcp.ts).
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { Context } from 'hono';
import AnthropicBedrock from '@anthropic-ai/bedrock-sdk';
import Anthropic from '@anthropic-ai/sdk';
import { SONG_SCHEMA, SYSTEM_PROMPT, USER_PROMPT } from '../src/ai/prompt.js';

export const MODEL = process.env.FRETVISION_MODEL ?? 'us.anthropic.claude-opus-5-5';
/** A server key is configured (explicit Bedrock API key, or opted in to the AWS credential chain). */
export const hasServerKey = () => Boolean(process.env.AWS_BEDROCK_API_KEY || process.env.FRETVISION_AWS_CHAIN);

const run = promisify(execFile);

// Bedrock API key (bearer token). Falls back to the normal AWS credential chain when unset.
const client = () => new AnthropicBedrock({
  awsRegion: process.env.AWS_REGION || 'us-east-1',
  ...(process.env.AWS_BEDROCK_API_KEY ? { apiKey: process.env.AWS_BEDROCK_API_KEY } : {}),
  timeout: 15 * 60 * 1000,
});

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const MAX_IMAGE_BYTES = 3_500_000;

type Block = Anthropic.ContentBlockParam;

/** Turn an upload into a content block Claude can read. HEIC and oversized photos go through macOS `sips`. */
async function toContentBlock(file: File): Promise<Block> {
  const bytes = Buffer.from(await file.arrayBuffer());
  const type = file.type || guessType(file.name);

  if (type === 'application/pdf') {
    return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: bytes.toString('base64') } };
  }
  if (IMAGE_TYPES.has(type) && bytes.length <= MAX_IMAGE_BYTES) {
    return {
      type: 'image',
      source: { type: 'base64', media_type: type as 'image/jpeg', data: bytes.toString('base64') },
    };
  }
  if (type.startsWith('image/')) {
    const dir = await mkdtemp(join(tmpdir(), 'fretvision-'));
    try {
      const src = join(dir, 'in');
      const out = join(dir, 'out.jpg');
      await writeFile(src, bytes);
      await run('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '85', '-Z', '2600', src, '--out', out]);
      const jpg = await readFile(out);
      return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpg.toString('base64') } };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  throw new Error(`Unsupported file type "${type || file.name}". Upload a photo (JPG, PNG, HEIC, WebP) or a PDF.`);
}

function guessType(name: string): string {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  return (
    { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', heif: 'image/heif' }[ext] ?? ''
  );
}

export async function transcribeWithServerKey(c: Context) {
  const form = await c.req.formData();
  const files = form.getAll('file').filter((f): f is File => f instanceof File);
  const hint = String(form.get('hint') ?? '').slice(0, 500);
  if (!files.length) return c.json({ error: 'No file uploaded.' }, 400);

  const encoder = new TextEncoder();
  const body = new ReadableStream({
    async start(controller) {
      const send = (obj: unknown) => controller.enqueue(encoder.encode(JSON.stringify(obj) + '\n'));
      try {
        send({ type: 'progress', stage: 'upload', message: 'Preparing the page…' });
        const blocks: Block[] = [];
        for (const f of files.slice(0, 8)) blocks.push(await toContentBlock(f));
        const text = hint ? `${USER_PROMPT}\nNote from the student: ${hint}` : USER_PROMPT;

        send({ type: 'progress', stage: 'reading', message: 'Claude is reading the music…' });
        const stream = client().messages.stream({
          model: MODEL,
          max_tokens: 64000,
          system: SYSTEM_PROMPT,
          output_config: {
            effort: 'high',
            format: { type: 'json_schema', schema: SONG_SCHEMA as unknown as Record<string, unknown> },
          },
          messages: [{ role: 'user', content: [...blocks, { type: 'text', text }] }],
        });

        let json = '';
        let lastNotes = -1;
        stream.on('text', (delta) => {
          json += delta;
          const notes = json.split('"measure"').length - 1;
          if (notes !== lastNotes && notes % 4 === 0) {
            lastNotes = notes;
            send({ type: 'progress', stage: 'writing', message: `Transcribing… ${notes} notes so far`, notes });
          }
        });

        const final = await stream.finalMessage();
        if (final.stop_reason === 'refusal') {
          throw new Error('Claude declined to transcribe this file. Try a different page.');
        }
        if (final.stop_reason === 'max_tokens') {
          throw new Error('The piece is too long to transcribe in one go. Upload fewer pages at a time.');
        }
        const out = final.content.find((b) => b.type === 'text');
        if (!out || out.type !== 'text') throw new Error('Claude returned no transcription.');
        const song = JSON.parse(out.text);
        send({ type: 'result', song, usage: final.usage });
      } catch (err) {
        console.error('[transcribe]', err);
        const message =
          err instanceof Anthropic.APIError
            ? `Bedrock error ${err.status ?? ''}: ${err.message}`
            : err instanceof Error
              ? err.message
              : String(err);
        send({ type: 'error', message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(body, { headers: { 'content-type': 'application/x-ndjson', 'cache-control': 'no-cache' } });
}
