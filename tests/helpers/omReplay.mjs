/**
 * Serve a recorded byte interval or any subrange it contains, preserving real OM bytes. A range wider than one recorded
 * interval (the fixtures were recorded with smaller reads) is stitched from adjacent or overlapping intervals.
 */
export function replayOmResponse(responses, url, range = '') {
    const direct = responses[`${url}|${range}`];
    if (direct) return new Response(Buffer.from(direct.body, 'base64'), {
        status: direct.status, headers: direct.contentRange ? { 'content-range': direct.contentRange } : {},
    });
    const requested = /^bytes=(\d+)-(\d+)$/.exec(range);
    const suffix = /^bytes=-(\d+)$/.exec(range);
    if (!requested && !suffix) return new Response('not recorded', { status: 404 });
    const intervals = Object.entries(responses)
        .filter(([key, hit]) => key.startsWith(`${url}|`) && hit.contentRange)
        .map(([, hit]) => { const [from, to, size] = hit.contentRange.match(/\d+/g).map(Number); return { from, to, size, hit }; })
        .sort((a, b) => a.from - b.from);
    if (!intervals.length) return new Response('not recorded', { status: 404 });
    const size = intervals[0].size;
    // A suffix is the last N bytes of the object: served from recorded intervals that reach its end.
    const start = requested ? Number(requested[1]) : Math.max(0, size - Number(suffix[1]));
    const end = requested ? Number(requested[2]) : size - 1;
    const parts = [];
    let next = start;
    for (const { from, to, hit } of intervals) {
        if (next > end) break;
        if (to < next || from > next) continue;
        const bytes = Buffer.from(hit.body, 'base64');
        const stop = Math.min(to, end);
        parts.push(bytes.subarray(next - from, stop - from + 1));
        next = stop + 1;
    }
    if (next <= end) return new Response('not recorded', { status: 404 });
    return new Response(Buffer.concat(parts), { status: 206, headers: { 'content-range': `bytes ${start}-${end}/${size}` } });
}
