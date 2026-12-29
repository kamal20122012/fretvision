// Runs the browser transcription code (src/ai/transcribe.ts) in Node against one image, to check a provider end to end.
// Usage: npx tsx scripts/ai-check.ts <image|pdf> [provider] [model]
// Keys come from the environment (.env): AWS_BEDROCK_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY.
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { transcribeInBrowser } from '../src/ai/transcribe';
import type { AiSettings, ProviderId } from '../src/ai/providers';
import { guessType } from '../src/ai/files';

const [path, provider = 'bedrock', model] = process.argv.slice(2) as [string, ProviderId, string?];
const env = { bedrock: 'AWS_BEDROCK_API_KEY', anthropic: 'ANTHROPIC_API_KEY', openai: 'OPENAI_API_KEY', google: 'GEMINI_API_KEY' }[provider];
const key = process.env[env];
if (!key) throw new Error(`Set ${env} to check ${provider}.`);
const settings: AiSettings = { provider, keys: { [provider]: key }, models: model ? { [provider]: model } : {}, region: process.env.AWS_REGION || 'us-east-1', remember: false };
const file = new File([readFileSync(path)], basename(path), { type: guessType(path) });
const t0 = Date.now();
const song = await transcribeInBrowser([file], '', settings, new AbortController().signal, (p) => console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s ${p.message}`));
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)}s: "${song.title}" ${song.tempo} ${song.tempo_unit} ${song.time_signature.beats}/${song.time_signature.beat_unit}, ${song.notes.length} notes`);
for (const n of song.notes) console.log(`  m${n.measure} b${n.beat} d${n.duration} midi ${n.midi} s${n.string} f${n.fret} ${n.technique}`);
