// Local development only: load .env.local (Vercel-provisioned: database, Clerk) and .env (your Bedrock key).
import { config } from 'dotenv';

// FRETVISION_OFFLINE=1 (npm run dev:offline): no sign-in and an empty in-memory database, away from the real one.
if (!process.env.FRETVISION_OFFLINE) config({ path: ['.env.local', '.env'], quiet: true });
