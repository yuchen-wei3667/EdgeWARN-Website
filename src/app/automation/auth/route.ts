import { serveAuth } from '@/server/automation/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Trades `Authorization: Bearer <AUTOMATION_AUTH_KEY>` for a 180-second `auth_token` for the image routes. */
export function POST(request: Request) {
  return serveAuth(request);
}
