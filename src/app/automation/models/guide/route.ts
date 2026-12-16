import type { NextRequest } from 'next/server';
import { buildGuide } from '@/utils/models/export/automationGuide';

export const runtime = 'nodejs';

/**
 * The JSON usage guide for `/automation/models`. The proxy serves it for the bare URL; it also answers here directly,
 * and `?model=<id>` lists that model's products and fields.
 */
export function GET(request: NextRequest) {
    const { origin, searchParams } = request.nextUrl;
    return Response.json(buildGuide(origin, searchParams.get('model')), { headers: { 'Cache-Control': 'public, max-age=300' } });
}
