// Vercel Function: every /api/* request goes to the Hono app in server/app.ts (health, MCP connector, shared songs).
import { app } from '../server/app.js';

const handler = (req: Request) => app.fetch(req);
export const GET = handler;
export const POST = handler;
export const PATCH = handler;
export const DELETE = handler;
export const OPTIONS = handler;
