import type { NextRequest } from 'next/server';
import { serveOutlook } from '@/server/automation/outlooks/serveOutlook';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The outlook card as a 1080×1920 Instagram story JPEG; same keys and limit as `/automation/outlooks`. */
export function GET(request: NextRequest) {
  return serveOutlook(request, 'story');
}
