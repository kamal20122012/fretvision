// Reading the music: the learner's own AI key, straight from the browser (or the server's key in local development).
// Reports progress while the model works and returns the song in the app's RawSong format.
import { APICallError, jsonSchema, Output, streamText } from 'ai';
import type { RawSong } from '../types';
import { SONG_SCHEMA, SYSTEM_PROMPT, USER_PROMPT } from './prompt';
import { prepareFile } from './files';
import type { LanguageModel } from 'ai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createAmazonBedrock } from '@ai-sdk/amazon-bedrock';
import { createOpenAI } from '@ai-sdk/openai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { providerInfo, type AiSettings } from './providers';
import { songProblems } from './songInput';

function modelFor(s: AiSettings): LanguageModel {
  const key = s.keys[s.provider]?.trim();
  if (!key) throw new Error(`Add your ${providerInfo(s.provider).keyLabel} first.`);
  const id = s.models[s.provider]?.trim() || providerInfo(s.provider).defaultModel;
  switch (s.provider) {
    case 'anthropic':
      return createAnthropic({ apiKey: key, headers: { 'anthropic-dangerous-direct-browser-access': 'true' } })(id);
    case 'bedrock':
      return createAmazonBedrock({ apiKey: key, region: s.region || 'us-east-1' })(id);
    case 'openai':
      return createOpenAI({ apiKey: key })(id);
    case 'google':
      return createGoogleGenerativeAI({ apiKey: key })(id);
  }
}

export interface Progress {
  message: string;
  notes?: number;
}

/** Transcribe with the learner's own key. */
export async function transcribeInBrowser(files: File[], hint: string, settings: AiSettings, signal: AbortSignal, onProgress: (p: Progress) => void): Promise<RawSong> {
  const who = providerInfo(settings.provider).short;
  onProgress({ message: 'Preparing the pages…' });
  const prepared = await Promise.all(files.slice(0, 8).map(prepareFile));
  const model = modelFor(settings);

  onProgress({ message: `${who} is reading the music…` });
  const result = streamText({
    model,
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: 'user',
        content: [
          ...prepared.map((f) => ({ type: 'file' as const, data: f.data, mediaType: f.mediaType, filename: f.name })),
          { type: 'text' as const, text: hint ? `${USER_PROMPT}\nNote from the student: ${hint}` : USER_PROMPT },
        ],
      },
    ],
    output: Output.object({ schema: jsonSchema<RawSong>(SONG_SCHEMA as never) }),
    reasoning: 'high',
    maxOutputTokens: 64000,
    abortSignal: signal,
    onError: () => {}, // reported below, with a readable message
  });

  let json = '';
  let lastNotes = -1;
  let thinking = false;
  let streamError: unknown = null;
  try {
    for await (const part of result.stream) {
      const p = part as { type: string; text?: string; delta?: string; error?: unknown };
      if (p.type === 'error') {
        streamError = p.error;
        break;
      }
      if (p.type === 'reasoning-delta' && !thinking) {
        thinking = true;
        onProgress({ message: `${who} is studying the page…` });
      }
      const delta = p.type === 'text-delta' ? p.text : p.type === 'tool-input-delta' ? p.delta : undefined;
      if (delta) {
        json += delta;
        const notes = json.split('"measure"').length - 1;
        if (notes !== lastNotes && notes % 4 === 0) {
          lastNotes = notes;
          onProgress({ message: `Transcribing… ${notes} notes so far`, notes });
        }
      }
    }
    if (streamError) throw streamError;
    const finish = await result.finishReason;
    if (finish === 'length') throw new Error('The piece is too long to transcribe in one go. Upload fewer pages at a time.');
    if (finish === 'content-filter') throw new Error(`${who} declined to transcribe this file. Try a different page.`);
    const song = (await result.output) as RawSong;
    const problems = songProblems(song);
    if (problems.length) throw new Error(`The transcription came back incomplete: ${problems.slice(0, 3).join('; ')}.`);
    return song;
  } catch (e) {
    throw friendly(e, who);
  }
}

function friendly(e: unknown, who: string): Error {
  if ((e as Error)?.name === 'AbortError') return e as Error;
  if (APICallError.isInstance(e)) {
    const s = e.statusCode;
    if (s === 401 || s === 403) return new Error(`${who} refused the API key (${s}). Check the key, and that it can use this model. ${short(e.message)}`);
    if (s === 404) return new Error(`${who} does not know this model (404). Pick another model in AI settings. ${short(e.message)}`);
    if (s === 429) return new Error(`${who} says you are over your rate limit or out of credit (429). ${short(e.message)}`);
    if (s === 413) return new Error(`The pages are too large for ${who} (413). Upload fewer pages at a time.`);
    return new Error(`${who} error${s ? ` ${s}` : ''}: ${short(e.message)}`);
  }
  if (e instanceof TypeError && /fetch/i.test(e.message)) return new Error(`Could not reach ${who}. Check your connection (and the region, for Bedrock).`);
  return e instanceof Error ? e : new Error(String(e));
}

const short = (m: string) => (m.length > 240 ? `${m.slice(0, 240)}…` : m);

/** Transcribe with the key configured on the server (local development with .env). Same progress events. */
export async function transcribeOnServer(
  files: File[],
  hint: string,
  signal: AbortSignal,
  onProgress: (p: Progress) => void,
  token?: string | null,
): Promise<RawSong> {
  const form = new FormData();
  files.forEach((f) => form.append('file', f));
  if (hint) form.append('hint', hint);
  onProgress({ message: 'Uploading…' });
  const res = await fetch('/api/transcribe', { method: 'POST', body: form, signal, headers: token ? { authorization: `Bearer ${token}` } : {} });
  if (!res.ok || !res.body) throw new Error(`Server error ${res.status}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.type === 'progress') onProgress({ message: msg.message, notes: msg.notes });
      else if (msg.type === 'error') throw new Error(msg.message);
      else if (msg.type === 'result') return msg.song as RawSong;
    }
  }
  throw new Error('The connection closed before the transcription finished.');
}
