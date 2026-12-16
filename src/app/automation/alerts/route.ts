import type { NextRequest } from 'next/server';
import { serveAlert } from '@/server/automation/alerts/serveAlert';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** One NWS alert as an Instagram post (1080×1350 JPEG). Keys and responses: src/server/automation/alerts/AUTOMATION.md. */
export function GET(request: NextRequest) {
  return serveAlert(request, 'post');
}
