# FretVision

Upload a photo or PDF of music and practise it on a 3D guitar. A hand shows where every finger goes, including bends, hammer-ons, pull-offs, slides, vibrato and barres. The tab scrolls with playback, and you can loop sections, slow down and step note by note.

## Run

```bash
npm install
npm run dev        # API on :8787, app on http://localhost:5180
```

### Which AI reads the music

- **Your own API key (default when deployed):** open "AI that reads the music" on the home page and paste a key for Anthropic (Claude), Amazon Bedrock, OpenAI or Google Gemini. The browser calls the provider directly (`src/ai/transcribe.ts`, AI SDK), so the key never reaches FretVision's server and there is no server time limit. Keys stay in the tab unless "Remember my keys" is ticked. "Check key" lists the models the key can use.
- **Your Claude or ChatGPT chat (MCP connector):** add `https://<your-app>/api/mcp` as a custom connector (Claude: Settings → Connectors; ChatGPT: Developer mode). Share a sheet in the chat and ask it to open the piece in FretVision: the chat calls `search_library` first, and only if the piece is missing `how_to_transcribe` and `add_song_to_library`, then replies with a `/?song=<id>` link (`server/mcp.ts`). The first call signs the user in with Clerk (OAuth, `@clerk/mcp-tools`).
- **This server's key (local development):** with a Bedrock key in `.env` the home page can also read on the server, as before:

```
AWS_BEDROCK_API_KEY=...   # Bedrock API key (bearer token)
AWS_REGION=us-east-1
# FRETVISION_MODEL=us.anthropic.claude-opus-5-5   (default)
# FRETVISION_AWS_CHAIN=1   use the normal AWS credential chain instead of a key
```

Check a provider end to end from the terminal: `npx tsx scripts/ai-check.ts page.png bedrock|anthropic|openai|google [model]` (keys from `.env`: `AWS_BEDROCK_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`). Check the connector: `npx tsx scripts/mcp-test.ts [http://…/api/mcp]`.

### Sign-in, private and published songs, limits

- **Signed out** (`src/ui/Landing.tsx`): a landing page where only the four built-in demos play; they ship with the app, so nothing reaches the server. A `/?song=<id>` link shows "Sign in to open it" and opens after sign-in.
- **Signed in** (`src/ui/Home.tsx`, lists in `src/ui/Songs.tsx`): reading new sheets, My songs, the Community list and the AI settings. The server enforces the same rule: `/api/library*`, `/api/songs/:id` and `/api/transcribe` answer 401 without a Clerk session token, and every connector tool makes Claude / ChatGPT sign the user in first (connecting and listing tools stay open, as MCP clients need that to start sign-in).
- **Songs are private by default** (`server/songs.ts`, Neon Postgres via `DATABASE_URL`). A song you read, or add from a chat, is saved to your account and only you can find or open it. Publish in My songs lists it for everyone (`PATCH /api/library/:id`); Make private takes it back. Publishing refuses notes someone has already published and asks first when the title and artist are close to a published song. Pages you have read before are recognised before any AI read (SHA-256 of the files). Search is typo-tolerant (`pg_trgm`). The table is created, and older tables migrated, on first use: songs from before this existed become private.
- **Limits:** at most 5,000 notes per song, and 20,000 notes per user across all their songs, private or published (`NOTE_QUOTA` to change it). Deleting a song frees its notes.
- **Offline development:** `npm run dev:offline` runs without Clerk and with an empty in-memory database (PGlite), so it can't touch real songs. `npm test` runs every check; `test:library`, `test:sound` and `test:hand` run one each.
- **Sign-in** (`src/auth.tsx`, `server/auth.ts`): Clerk, Google or email. The connector uses Clerk OAuth tokens; each connector address is registered in the Clerk dashboard under Agents → MCP servers (`http://localhost:5180/api/mcp`, `https://fretvision.vercel.app/api/mcp`), and clients register through CIMD. Without Clerk keys the app runs with everything open (offline development).

### Deploying to Vercel

Project `fretvision` (https://fretvision.vercel.app), with Neon and Clerk from the Vercel Marketplace; `vercel env pull` writes their keys to `.env.local`, which `npm run dev` loads. The Vite app is served as static files; `api/index.ts` runs the Hono app (`server/app.ts`), and `vercel.json` rewrites `/api/*` and `/.well-known/*` (OAuth discovery for the connector) to it. No AI key is needed on the server. `.vercelignore` keeps `.env` and local data out of uploads. Deploy with `vercel deploy --prod`.

## How it works

| Step | File |
| --- | --- |
| Reading the music: the learner's own AI key in the browser (Claude, Bedrock, OpenAI, Gemini), their chat via the MCP connector, or the server's key locally; one prompt and JSON schema for all | `src/ai/`, `server/mcp.ts`, `server/transcribe.ts` |
| Choosing a string and fret for each note: Viterbi over the events so the hand moves as little as possible; legato notes stay on one string, bends go on strings that can bend | `src/engine/prepare.ts` |
| Choosing fingers: a second Viterbi over hand position (one finger per fret), barres, ring-finger bends, held chord shapes | `src/engine/prepare.ts` |
| Tempo and meter: the reader reports which note the BPM counts (♩. = 46 in 6/8 is ♩ = 69); the click and count-in follow the felt pulse (6/8 counts 1–6, accents on 1 and 4). Click the tempo chip to correct it; the fix is saved with the song | `server/prompt.ts`, `src/engine/prepare.ts`, `src/audio/transport.ts` |
| Hand moves: open-string passages leave the hand free and relaxed, and every change of position becomes a cue (tab mark, a target box on the neck, "Shift up 2 to fret 7, keep your ring finger on G and slide it" on the card). Stepping with → shows the move in slow motion | `src/engine/prepare.ts` (`findShifts`), `src/ui/music.ts`, `src/scene/Markers.tsx` |
| Finger choreography: each finger's placements (press, hold, release), then lift → arc → hover → land on the beat; pull-off flicks, hammer-ons from higher, slides on the string, bend helpers | `src/scene/choreo.ts` |
| Hand rig: rigid palm with fixed knuckles, fixed-length bones with real joint limits and coupled curl, palm pose solved each frame so every pressing finger reaches, critically damped motion | `src/scene/rig.ts`, `src/scene/Hand.tsx` |
| Hand check: plays every demo headless and reports fingertip error, joint limits, neck collisions, speeds (`npx tsx scripts/hand-check.ts [speed]`) | `scripts/hand-check.ts` |
| Sound: six modelled strings that keep ringing through hammer-ons, pull-offs, slides (stepping over each fret) and bends, played through a guitar-body response | `src/audio/strings.ts`, `strings.worklet.ts`, `synth.ts` |
| How slurs, slides and bends unfold in time, shared by the sound and the hand | `src/engine/expression.ts` |
| Clock: one transport drives the audio, 3D scene and tab; lookahead scheduling, loop, speed, count-in | `src/audio/transport.ts` |

Built-in exercises live in `src/demos.ts`. Songs you read are saved privately to your account, with a copy in the browser's localStorage so they open fast and keep tempo fixes. A song that couldn't reach the account shows as "Only in this browser" with a save button.

## Landing page

Signed-out visitors see `src/ui/Landing.tsx` (styles in `src/landing.css`). The hero is the real 3D lesson: `transport.startPreview()` plays the demos on a silent clock (no audio, so it runs before any click), and `<Stage cinematic>` films it with a slow drifting camera. On the first visit of a session a sheet of tab is read by a sweeping line and dissolves into the hand; with reduced motion the intro is skipped and the camera holds still. Palette (`src/styles.css`): a pale blue room, white surfaces, dark ink, and red for playing and the main action; the four finger colours always mean a finger. Type: Archivo (expanded for headlines).

## First run and AI setup

`src/ui/Onboarding.tsx` runs on a signed-in user's first visit when nothing is set up (remembered per account in localStorage): choose "my Claude or ChatGPT" or "an API key", connect, done. `src/ui/AiSetup.tsx` holds the two setups, shared with the home page's "How your music gets read" panel (`AiPanel.tsx`):
- **Keys:** one row per provider with a status (not set up / added, not checked / works / refused) and an "In use" badge. A pasted key is checked straight away by listing the provider's models; passing keys are remembered as verified until the key changes.
- **Connector:** live "Connected, last used …" per chat app. `server/mcp.ts` records every signed-in MCP call in the `connector_use` table (user, app name from the OAuth client id), and `GET /api/connector` returns it. The page polls it while the setup is open.

MCP sign-in is OAuth through Clerk: unauthenticated calls get a 401 pointing to `/.well-known/oauth-protected-resource/api/mcp`, and Clerk advertises client ID metadata documents (CIMD) with PKCE, which Claude and ChatGPT use. Dynamic client registration is off.

## Lesson screen

`src/ui/Player.tsx`, styles in `src/player.css`. Left rail: "Play now" (which finger, string and fret, plus technique tips and hand moves), then the sections as a set list with a loop button each. Centre: the 3D stage with a finger-colour key, over the tab printed on paper. Top bar: camera angles, a View menu for the display toggles, and a keyboard-shortcuts list. Bottom: timeline, practice toggles (loop, click, count-in, trainer), play controls, speed and volume. Ink marks whatever is selected and red is play and the playhead; the finger colours are used only for fingers.

## Shortcuts

Space play/pause · ←/→ previous/next note · Shift+←/→ back/forward a bar · L loop the current section · M metronome · −/+ speed · 1–4 camera · H see-through hand. Shift-drag on the timeline loops any range of bars.

## Hand realism

The fretting hand is tuned to measured guitar and hand data, not to taste:

- **Contact point:** the index presses ~13 mm behind the fret, middle/ring ~8 mm, pinky ~6 mm, ~3 mm closer above fret 7 (Heijink & Meulenbroek 2002).
- **Landing:** a finger lands ~45 ms before the pluck on the same string, ~60 ms on a new string (same study); hammer-ons land on the beat.
- **Joints:** DIP follows PIP by 0.77 (index) to 0.57 (pinky), straighter under load; the index presses on a ~40° slant, the pinky nearly upright; knuckles bend forward, never back.
- **Skin:** one continuous skinned mesh (`src/scene/handMesh.ts`) over the rig's bones: knuckle bulges, slimmer shafts, fleshy pads, a flatter nail side, webbing that follows the fingers, a rounded wrist. Bone lengths are adult averages (knuckle to fingertip ≈ 9.5 / 10.3 / 9.8 / 8.0 cm).
- **Coupled fingers:** an idle finger follows its working neighbours (≈7% between neighbours, 20–27% when the ring finger drives the middle or pinky; Häger-Ross & Schieber 2000), so idle fingers dip a little when a neighbour presses.
- **Palm volume:** 16 points on the inside of the palm must stay clear of the neck (`palmInNeck`).
- **Fingers don't pass through each other:** fingers sharing a fret are staggered along the fret space (highest finger near the wire, each lower one further back); the wrist can turn up to ±25° and the palm search penalises pressing fingers that overlap; a free finger that still clashes is nudged aside, and a pressing one arches over its neighbour.
- **Fingering:** fingers never cross, a held finger lets go when holding would mean a 5-fret stretch (or two frets more than one per finger between the two fingers), or when another finger presses higher on its string, slurs are fingered within one position, and fingers lift before the hand glides to a new position.

## Reading the board

- **Now:** a solid disc in the finger's colour with the finger number, where the fingertip presses; open strings get a `0` at the nut.
- **Next:** a hollow numbered disc with a thin ring that closes as the note arrives (drawn over the hand so it's never hidden).
- **Later:** a small faint dot for the note after next.
- **Which string:** the sounding part of the string glows in the finger's colour (from the fret, or the whole string if open) and pre-lights just before it's played; the string names next to the nut light up; a tag over the soundhole names the string to pluck (`e`, `B · open`, …), pinned to the edge of the view when the soundhole is off-screen. A fretted note's marker goes away once its finger leaves it.

Check it with `npx tsx scripts/hand-check.ts` (built-in exercises) or `npx tsx scripts/vet.ts <transcription.ndjson|json>…` (any song: reader sanity, playability, joint-angle stats and fingertip accuracy; `WHY=20` lists the worst misses, `TUNE='{…}'` tries other pose settings).
