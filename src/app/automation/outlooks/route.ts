import type { NextRequest } from 'next/server';
import { serveOutlook } from '@/server/automation/outlooks/serveOutlook';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** An SPC or WPC day 1-5 outlook as an Instagram post (1080×1350 JPEG). Keys and responses: src/server/automation/outlooks/AUTOMATION.md. */
export function GET(request: NextRequest) {
  return serveOutlook(request, 'post');
}
