import type { NextRequest } from 'next/server';
import { serveAlert } from '@/server/automation/alerts/serveAlert';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The alert card as a 1080×1920 Instagram story JPEG; same keys and limit as `/automation/alerts`. */
export function GET(request: NextRequest) {
  return serveAlert(request, 'story');
}
