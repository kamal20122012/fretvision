# FretVision

Upload a photo or PDF of music and practise it on a 3D guitar. A hand shows where every finger goes, including bends, hammer-ons, pull-offs, slides, vibrato and barres. The tab scrolls with playback, and you can loop sections, slow down and step note by note.

**Try it:** https://fretvision.itsdonebro.lol

## Use it in Claude or ChatGPT

1. Add a custom connector (Claude: Settings → Connectors; ChatGPT: turn on Developer mode first) with this address:

   ```
   https://fretvision.itsdonebro.lol/api/mcp
   ```

2. Sign in to FretVision when the chat asks.
3. Share a photo of your sheet music and ask to learn it on guitar. The chat reads the notes and replies with a link to the lesson, which stays private to your account.

## Run

You need Node.js 22 or later.

```bash
npm install
npm run dev:offline   # http://localhost:5180, no accounts or keys needed
```

That runs everything with an empty in-memory database. To use your own sign-in and database, copy `.env.example` to `.env.local`, fill it in, and use `npm run dev` (API on :8787, app on the same address).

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
- **Sign-in** (`src/auth.tsx`, `server/auth.ts`): Clerk, Google or email. The connector uses Clerk OAuth tokens; each connector address is registered in the Clerk dashboard under Agents → MCP servers (development: `http://localhost:5180/api/mcp`; production: `https://fretvision.itsdonebro.lol/api/mcp`), and clients register through CIMD. Without Clerk keys the app runs with everything open (offline development).

### Deploying to Vercel

Project `fretvision` (https://fretvision.itsdonebro.lol; https://fretvision.vercel.app forwards there, because Clerk's production sign-in only works on its own domain), with Neon and Clerk from the Vercel Marketplace; `vercel env pull` writes their keys to `.env.local`, which `npm run dev` loads. The Vite app is served as static files; `api/index.ts` runs the Hono app (`server/app.ts`), and `vercel.json` rewrites `/api/*` and `/.well-known/*` (OAuth discovery for the connector) to it. No AI key is needed on the server. `APP_URL` lists the public addresses, separated by commas and the main one first: the connector answers only on these, and links use the first. `.vercelignore` keeps `.env` and local data out of uploads. Deploy with `vercel deploy --prod`.

## How it works

| Step | File |
| --- | --- |
| Reading the music: the learner's own AI key in the browser (Claude, Bedrock, OpenAI, Gemini), their chat via the MCP connector, or the server's key locally; one prompt and JSON schema for all | `src/ai/`, `server/mcp.ts`, `server/transcribe.ts` |
| Choosing a string and fret for each note: Viterbi over the events so the hand moves as little as possible; legato notes stay on one string, bends go on strings that can bend | `src/engine/prepare.ts` |
| Choosing fingers: a second Viterbi over hand position (one finger per fret), barres, ring-finger bends, held chord shapes | `src/engine/prepare.ts` |
| Tempo and meter: the reader reports which note the BPM counts (♩. = 46 in 6/8 is ♩ = 69); the click and count-in follow the felt pulse (6/8 counts 1–6, accents on 1 and 4). Click the tempo chip to correct it; the fix is saved with the song | `server/prompt.ts`, `src/engine/prepare.ts`, `src/audio/transport.ts` |
| Hand moves: open-string passages leave the hand free and relaxed, and every change of position becomes a cue ("Shift up 2 to fret 7, keep your ring finger on G and slide it"). Stepping with → shows the move in slow motion | `src/engine/prepare.ts` (`findShifts`), `src/ui/music.ts`, `src/ui/Say.tsx` |
| Finger choreography: each finger's placements (press, hold, release), then lift → arc → hover → land on the beat; pull-off flicks, hammer-ons from higher, slides on the string, bend helpers | `src/scene/choreo.ts` |
| Hand rig: rigid palm with fixed knuckles, fixed-length bones with real joint limits and coupled curl, palm pose solved each frame so every pressing finger reaches, critically damped motion | `src/scene/rig.ts`, `src/scene/Hand.tsx` |
| Hand check: plays every demo headless and reports fingertip error, joint limits, neck collisions, speeds (`npx tsx scripts/hand-check.ts [speed]`) | `scripts/hand-check.ts` |
| Sound: six modelled strings that keep ringing through hammer-ons, pull-offs, slides (stepping over each fret) and bends, played through a guitar-body response | `src/audio/strings.ts`, `strings.worklet.ts`, `synth.ts` |
| How slurs, slides and bends unfold in time, shared by the sound and the hand | `src/engine/expression.ts` |
| Clock: one transport drives the audio, 3D scene and tab; lookahead scheduling, loop, speed, count-in | `src/audio/transport.ts` |

Built-in exercises live in `src/demos.ts`. Songs you read are saved privately to your account, with a copy in the browser's localStorage so they open fast and keep tempo fixes. A song that couldn't reach the account shows as "Only in this browser" with a save button.

## Landing page

**Six lines.** The six printed lines of the tab run off the page and become the six strings. Landing, home and lesson are the same desk (`src/ui/Desk.tsx`): guitar on the left, page on the right, on a phone turned upright like a chord diagram. The page never moves to suit the camera: `src/scene/seam.ts` solves the camera every frame so the strings meet the lines at the edge of the page. Black is print, ultramarine is the hand and whatever is sounding, and there are no other colours. Type: Archivo at its normal width. All styles are in `src/styles.css`; `src/home.css` holds the AI setup and onboarding.

On the landing page `transport.startPreview()` plays an exercise on a silent clock (no audio, so it runs before any click). Once per visit the guitar grows out of a bare page; with reduced motion it is simply there.

## First run and AI setup

`src/ui/Onboarding.tsx` runs on a signed-in user's first visit when nothing is set up (remembered per account in localStorage): choose "my Claude or ChatGPT" or "an API key", connect, done. `src/ui/AiSetup.tsx` holds the two setups, shared with the home page's "How your music gets read" panel (`AiPanel.tsx`):
- **Keys:** one row per provider with a status (not set up / added, not checked / works / refused) and an "In use" badge. A pasted key is checked straight away by listing the provider's models; passing keys are remembered as verified until the key changes.
- **Connector:** live "Connected, last used …" per chat app. `server/mcp.ts` records every signed-in MCP call in the `connector_use` table (user, app name from the OAuth client id), and `GET /api/connector` returns it. The page polls it while the setup is open.

MCP sign-in is OAuth through Clerk: unauthenticated calls get a 401 pointing to `/.well-known/oauth-protected-resource/api/mcp`, and Clerk advertises client ID metadata documents (CIMD) with PKCE, which Claude and ChatGPT use. Dynamic client registration is off.

## Lesson screen

`src/ui/Player.tsx`. `Sheet.tsx` draws the page and everything on the neck: the next number is one black disc from the page to its fret, leaving as the note before it sounds; the note after it is marked smaller; a bend, slur or slide is drawn as the movement and named before it comes. `Say.tsx` says the same in a sentence. Pull the page to move the song by hand. "Wait for me" holds at every note until Space or a tap. `SongLine.tsx` is the song as its parts, `Speed.tsx` the number on a line. The views are in the header and everything else is under More (`More.tsx`).

## Shortcuts

Space play/pause (next note while waiting) · ←/→ previous/next note · Shift+←/→ back/forward a bar · Home start · W wait for me · L repeat this part · M metronome · −/+ speed · 1–5 view · H see-through hand. Tap a part's name to go there (a repeat comes along), drag along its notes to move, Shift-drag to repeat any bars.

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

## Staying smooth

The desk draws only while something moves (`src/scene/awake.ts`): paused, it draws nothing. Whatever changes the picture outside the music must call `wake()`. Text that follows the playhead uses `useNow` (`src/store.ts`), which renders only when its answer changes, and nothing inside a frame loop may read layout. `Pace` in `Stage.tsx` lowers the resolution on a computer that can't hold 25 frames a second.

## Reading the board

- **Now:** the disc turns ultramarine and fades as the finger presses, and the fingertip pales. White numbers on the hand are always fingers, numbers in discs are always frets.
- **Next:** a black disc travelling along its string to a ring that waits on its fret.
- **After that:** a small white disc, with a dotted line to it.
- **Which string:** the sounding part of the string shakes and turns ultramarine, from the finger to the edge of the page. A bent string pushes its neighbours aside (`Strings.tsx`).

Check it with `npx tsx scripts/hand-check.ts` (built-in exercises) or `npx tsx scripts/vet.ts <transcription.ndjson|json>…` (any song: reader sanity, playability, joint-angle stats and fingertip accuracy; `WHY=20` lists the worst misses, `TUNE='{…}'` tries other pose settings).

## Contributing

Issues and pull requests are welcome. Run `npm test` before you open one: it checks types, the song library, the sound and how accurately the fingers land.

## Licence

[MIT](LICENSE). Two dependencies carry their own terms: `heic-to` (reads iPhone photos) is LGPL-3.0, and the Archivo typeface is under the SIL Open Font License. The sample pieces in `fixtures/` and the built-in lessons are by composers whose work is in the public domain, or were written for FretVision.
