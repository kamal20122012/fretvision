// Local development only: load .env.local (Vercel-provisioned: database, Clerk) and .env (your Bedrock key).
import { config } from 'dotenv';

config({ path: ['.env.local', '.env'], quiet: true });
