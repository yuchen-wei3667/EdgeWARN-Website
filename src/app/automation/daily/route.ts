import type { NextRequest } from 'next/server';
import { serveDaily } from '@/server/automation/dailyRoute';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The morning Instagram card (1080×1350 JPEG), for holders of an `auth_token` from POST /automation/auth. */
export function GET(request: NextRequest) {
  return serveDaily(request, 'feed');
}
