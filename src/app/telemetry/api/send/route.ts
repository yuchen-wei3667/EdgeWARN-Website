import { forwardTo, upstreamBase } from '@/server/upstreamProxy';

// Umami's collect endpoint; the tracker posts here because layout.tsx sets data-host-url="/telemetry".
export function POST(request: Request) {
    return forwardTo(request, upstreamBase('UMAMI_UPSTREAM'), '/api/send');
}
