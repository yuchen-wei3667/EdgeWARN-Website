import { forwardTo, upstreamBase } from '@/server/upstreamProxy';

// The Umami tracker script on a first-party path. Only this script and the collect endpoint are proxied,
// never the recorder or replay endpoints.
export function GET(request: Request) {
    return forwardTo(request, upstreamBase('UMAMI_UPSTREAM'), '/script.js');
}
