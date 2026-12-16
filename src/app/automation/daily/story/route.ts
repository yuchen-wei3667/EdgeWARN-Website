import type { NextRequest } from 'next/server';
import { serveDaily } from '@/server/automation/dailyRoute';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The morning card as a 1080×1920 Instagram story JPEG; same parameters and limit as `/automation/daily`. */
export function GET(request: NextRequest) {
  return serveDaily(request, 'story');
}
