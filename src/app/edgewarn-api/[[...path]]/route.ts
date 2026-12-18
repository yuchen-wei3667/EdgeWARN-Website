import { EDGEWARN_CORE_STATE_HEADER } from '@/config/api';
import { coreUpstream, forwardTo } from '@/server/upstreamProxy';

// EdgeWARN Core behind the same origin. The browser client only reads from it. When Core cannot answer, the
// response says why, so the map can tell "not configured" from "unreachable" and draw MRMS without it.
export async function GET(request: Request, { params }: { params: Promise<{ path?: string[] }> }) {
    const { path = [] } = await params;
    const core = coreUpstream();
    if (core.base === null) {
        return new Response('EdgeWARN Core is not configured', { status: 503, headers: { [EDGEWARN_CORE_STATE_HEADER]: 'not-configured' } });
    }
    const state = core.configured ? 'unreachable' : 'not-configured';
    return forwardTo(request, core.base, `/${path.map(encodeURIComponent).join('/')}`, { [EDGEWARN_CORE_STATE_HEADER]: state });
}
