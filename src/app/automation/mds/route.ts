import type { NextRequest } from 'next/server';
import { serveMd } from '@/server/automation/mds/serveMd';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** One SPC MD or WPC MPD as an Instagram post (1080×1350 JPEG). Keys and responses: src/server/automation/outlooks/AUTOMATION.md. */
export function GET(request: NextRequest) {
  return serveMd(request, 'post');
}
