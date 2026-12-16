import type { NextRequest } from 'next/server';
import { serveMd } from '@/server/automation/mds/serveMd';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The MD card as a 1080×1920 Instagram story JPEG; same keys and limit as `/automation/mds`. */
export function GET(request: NextRequest) {
  return serveMd(request, 'story');
}
