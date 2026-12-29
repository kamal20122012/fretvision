// Checks the MCP connector without signing in: connecting and listing work, every tool call asks for sign-in.
// Usage: npx tsx scripts/mcp-test.ts [https://<app>/api/mcp]
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const url = process.argv[2] ?? 'http://localhost:5180/api/mcp';
const client = new Client({ name: 'test', version: '1' });
await client.connect(new StreamableHTTPClientTransport(new URL(url)));
console.log('instructions:', client.getInstructions()?.split('\n')[0]);
const tools = await client.listTools();
console.log('tools:', tools.tools.map((t) => t.name));
for (const [name, args] of [
  ['how_to_transcribe', {}],
  ['search_library', { query: 'ode to joy' }],
  ['add_song_to_library', { title: 'x', tempo: 90, time_signature_beats: 4, time_signature_unit: 4, source_kind: 'guitar_tab', notes_text: '1 1 1 64 1 0' }],
] as const) {
  try {
    await client.callTool({ name, arguments: args });
    console.log(`${name} without sign-in: NOT BLOCKED`);
  } catch (e) {
    console.log(`${name} without sign-in: blocked ->`, (e as Error).message.slice(0, 90));
  }
}
await client.close();

// What an MCP client sees when it has no token for a protected call: a 401 pointing at the sign-in metadata.
const res = await fetch(url, {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'add_song_to_library', arguments: {} } }),
});
console.log('raw 401 challenge:', res.status, res.headers.get('www-authenticate'));
const meta = res.headers.get('www-authenticate')?.match(/resource_metadata="([^"]+)"/)?.[1];
if (meta) console.log('metadata:', JSON.stringify(await (await fetch(meta)).json()));
