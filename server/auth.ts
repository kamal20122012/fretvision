// Sign-in with Clerk. The web app sends the user's Clerk session token as a Bearer token; the MCP connector gets
// OAuth access tokens from Clerk (see mcp.ts). Reading and searching the library needs neither.
import { verifyToken } from '@clerk/backend';

// The Vercel Marketplace names the key for Next.js; the Clerk SDKs read CLERK_PUBLISHABLE_KEY.
process.env.CLERK_PUBLISHABLE_KEY ??= process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;

export const authConfigured = () => Boolean(process.env.CLERK_SECRET_KEY && process.env.CLERK_PUBLISHABLE_KEY);

/** The signed-in Clerk user id for a web request, or null. */
export async function userIdFrom(req: Request): Promise<string | null> {
  const header = req.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token || !authConfigured()) return null;
  try {
    const payload = await verifyToken(token, { secretKey: process.env.CLERK_SECRET_KEY });
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch {
    return null;
  }
}
