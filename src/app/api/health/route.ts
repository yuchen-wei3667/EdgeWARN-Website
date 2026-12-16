// Liveness for the container healthcheck: answers from this process alone and calls no upstream.
export const dynamic = 'force-dynamic';

export function GET() {
    return new Response('ok', { headers: { 'cache-control': 'no-store' } });
}
