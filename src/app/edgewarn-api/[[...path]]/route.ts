import { forwardTo, upstreamBase } from '@/server/upstreamProxy';

// EdgeWARN Core behind the same origin. The browser client only reads from it.
export async function GET(request: Request, { params }: { params: Promise<{ path?: string[] }> }) {
    const { path = [] } = await params;
    return forwardTo(request, upstreamBase('EDGEWARN_API_UPSTREAM'), `/${path.map(encodeURIComponent).join('/')}`);
}
