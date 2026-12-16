import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runNexradJob } from '../src/utils/nexrad/jobRunner.ts';

const synthetic = new Uint8Array(readFileSync(new URL('./fixtures/nexrad/synthetic.ar2v', import.meta.url)));
const view = new DataView(synthetic.buffer);

// Split the volume at its compression records: header+VCP record, then one record per cut.
const bounds = [0];
{
    let p = 24;
    bounds.push(p);
    while (p < synthetic.length) { p += 4 + Math.abs(view.getInt32(p)); bounds.push(p); }
}
const recordEnd = (n) => bounds[n + 1]; // bytes through the n-th record (1 = VCP record, 2 = cut 1, ...)

function archiveFetch(stats, chunkSize = 700) {
    return async (url, init = {}) => {
        stats.requests.push({ url, range: init.headers?.Range });
        if (init.headers?.Range) {
            const m = /bytes=(\d+)-(\d+)/.exec(init.headers.Range);
            return new Response(synthetic.slice(+m[1], +m[2] + 1), { status: 206 });
        }
        let pos = 0;
        const body = new ReadableStream({
            pull(controller) {
                if (pos >= synthetic.length) return controller.close();
                const slice = synthetic.slice(pos, pos + chunkSize);
                pos += slice.length;
                stats.pulled = pos;
                controller.enqueue(slice);
            },
            cancel() { stats.cancelled = true; },
        });
        return new Response(body, { status: 200 });
    };
}

async function run(job, fetcher, extra = {}) {
    const messages = [];
    const controller = new AbortController();
    await runNexradJob(job, { fetcher, signal: controller.signal, post: (m) => messages.push(m), ...extra });
    return messages;
}
const archiveJob = (moments, angle = 0.5) => ({ jobId: 1, site: 'KTLX', volumeId: '20261013-000000', source: { kind: 'archive', key: 'k' }, moments, elevation: { angle } });
const types = (messages) => messages.map((m) => m.type);

test('archive: S-only product cancels after cut 1', async () => {
    const stats = { requests: [] };
    const messages = await run(archiveJob(['ZDR']), archiveFetch(stats));
    const done = messages.find((m) => m.type === 'done');
    assert.ok(done.bytesRead >= recordEnd(2));
    assert.ok(done.bytesRead < recordEnd(2) + 700, `read ${done.bytesRead}, cut 1 ends at ${recordEnd(2)}`);
    assert.equal(stats.cancelled, true);
    assert.equal(messages.filter((m) => m.type === 'revision').length, 1);
    assert.equal(messages.find((m) => m.type === 'vcp').selected, 0);
});

test('archive: paired reflectivity continues through D, S provisional then D final', async () => {
    const stats = { requests: [] };
    const messages = await run(archiveJob(['REF']), archiveFetch(stats));
    const revisions = messages.filter((m) => m.type === 'revision');
    assert.deepEqual(revisions.map((r) => [r.component, r.revision, r.provisional]), [['S', 1, true], ['D', 2, false]]);
    const done = messages.find((m) => m.type === 'done');
    assert.ok(done.bytesRead >= recordEnd(3) && done.bytesRead < recordEnd(3) + 700);
    assert.ok(done.bytesRead < synthetic.length);
    // S is posted before D is read.
    assert.ok(types(messages).indexOf('revision') < types(messages).lastIndexOf('progress'));
});

test('archive: Velocity needs D, standalone elevation needs only its batch cut', async () => {
    const vel = await run(archiveJob(['VEL']), archiveFetch({ requests: [] }));
    assert.equal(vel.find((m) => m.type === 'revision').component, 'D');
    const high = await run(archiveJob(['REF'], 1.5), archiveFetch({ requests: [] }));
    assert.equal(high.find((m) => m.type === 'vcp').selected, 1);
    const done = high.find((m) => m.type === 'done');
    assert.ok(done.bytesRead >= recordEnd(4) && done.bytesRead < recordEnd(4) + 700);
});

test('progress is posted after reads, not per radial', async () => {
    const messages = await run(archiveJob(['REF']), archiveFetch({ requests: [] }, 3000));
    const progress = messages.filter((m) => m.type === 'progress');
    assert.ok(progress.length > 0 && progress.length <= 30, `${progress.length}`);
});

test('VCP-only job reads 4 KB with a Range header', async () => {
    const stats = { requests: [] };
    const messages = await run({ ...archiveJob([]), vcpOnly: true }, archiveFetch(stats));
    assert.equal(stats.requests[0].range, 'bytes=0-4095');
    const vcp = messages.find((m) => m.type === 'vcp');
    assert.equal(vcp.elevations.length, 4);
    assert.equal(vcp.selected, null);
});

test('unreadable volume reports an explicit error', async () => {
    const fetcher = async () => new Response(new Uint8Array(200).fill(7), { status: 200 });
    const messages = await run(archiveJob(['REF']), fetcher);
    const error = messages.find((m) => m.type === 'error');
    assert.ok(error);
    assert.equal(error.unreadable, true);
});

test('aborting a job stops the download and posts nothing more', async () => {
    const stats = { requests: [] };
    const controller = new AbortController();
    const messages = [];
    const promise = runNexradJob(archiveJob(['REF']), {
        fetcher: archiveFetch(stats, 200), signal: controller.signal,
        post: (m) => { messages.push(m); if (m.type === 'vcp') controller.abort(); },
    });
    await promise;
    assert.equal(messages.filter((m) => m.type === 'done' || m.type === 'error').length, 0);
    assert.ok((stats.pulled ?? 0) < recordEnd(3));
});

// --- chunk mode: S chunk = header + VCP record, then one chunk per cut record, last is E
function chunkList(site, id, ts) {
    const chunks = [];
    const n = bounds.length - 2;
    for (let i = 0; i < n; i++) {
        chunks.push({ key: `${site}/${id}/${ts}-${String(i + 1).padStart(3, '0')}-${i === 0 ? 'S' : i === n - 1 ? 'E' : 'I'}`, size: 0, site, id, timestamp: ts, sequence: i + 1, marker: i === 0 ? 'S' : i === n - 1 ? 'E' : 'I' });
    }
    return chunks;
}
function chunkFetch(stats, chunks) {
    return async (url) => {
        const key = url.split('.com/')[1];
        const c = chunks.find((x) => x.key === key);
        stats.requests.push(key);
        if (!c) return new Response('', { status: 404 });
        return new Response(c.sequence === 1 ? synthetic.slice(0, bounds[2]) : synthetic.slice(bounds[c.sequence], bounds[c.sequence + 1]), { status: 200 });
    };
}
const chunkJob = (moments, chunks, complete, angle = 0.5) => ({ jobId: 2, site: 'KTLX', volumeId: '20261013-000000', source: { kind: 'chunks', site: 'KTLX', id: 7, chunks, complete }, moments, elevation: { angle } });

test('chunks: S-only product stops after the chunk holding cut 1; fetch-ahead is capped', async () => {
    const all = chunkList('KTLX', 7, '20261013-000000');
    assert.equal(all.length, 7);
    const stats = { requests: [] };
    const messages = await run(chunkJob(['ZDR'], all, true), chunkFetch(stats, all), { ahead: 2 });
    const done = messages.find((m) => m.type === 'done');
    assert.equal(done.chunksRead, 2); // S chunk (VCP) + cut 1
    assert.ok(stats.requests.length <= 2 + 2, `${stats.requests.length} requests`);
});

test('chunks: paired reflectivity reads through the D chunk', async () => {
    const all = chunkList('KTLX', 7, '20261013-000000');
    const messages = await run(chunkJob(['REF'], all, true), chunkFetch({ requests: [] }, all));
    assert.equal(messages.find((m) => m.type === 'done').chunksRead, 3);
    assert.deepEqual(messages.filter((m) => m.type === 'revision').map((r) => r.provisional), [true, false]);
});

test('live chunks: waits for D by polling, S is posted first', async () => {
    const all = chunkList('KTLX', 7, '20261013-000000');
    const stats = { requests: [] };
    const polls = [];
    let released = 3;
    const messages = await run(chunkJob(['REF'], all.slice(0, 2), false), chunkFetch(stats, all), {
        sleep: async () => {},
        pollChunks: async (site, id, after) => { polls.push(after); const out = all.filter((c) => c.sequence > +after.slice(-5, -2) && c.sequence <= released); return out; },
    });
    assert.ok(polls.length >= 1);
    assert.match(polls[0], /-002-/);
    assert.deepEqual(messages.filter((m) => m.type === 'revision').map((r) => r.component), ['S', 'D']);
    assert.ok(types(messages).indexOf('done') === types(messages).length - 1);
});

test('live chunks: a volume that stops arriving keeps polling until cancelled, then posts nothing', async () => {
    const all = chunkList('KTLX', 7, '20261013-000000');
    const controller = new AbortController();
    const messages = [];
    let polls = 0;
    await runNexradJob(chunkJob(['REF'], all.slice(0, 2), false), {
        fetcher: chunkFetch({ requests: [] }, all), signal: controller.signal,
        post: (m) => messages.push(m),
        sleep: async () => {},
        pollChunks: async () => { if (++polls === 3) controller.abort(); return []; },
    });
    assert.equal(polls, 3);
    assert.equal(messages.filter((m) => m.type === 'done' || m.type === 'error').length, 0);
    assert.equal(messages.filter((m) => m.type === 'revision').length, 1); // S stays
});
