/** Offline request/byte research; runs the production reader against recorded S3 responses. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { OmPointRunner } from '../../src/utils/models/om/pointRunner.ts';
import { getDataset } from '@edgewarn/web-utils/models';
import { projectionFor } from '@edgewarn/web-utils/models';
import { replayOmResponse } from '../../tests/helpers/omReplay.mjs';

const fixture = name => JSON.parse(readFileSync(new URL(`../../tests/fixtures/models/om/${name}.json`, import.meta.url), 'utf8'));
const run = fixture('hrrr-20261029-09z-denver');
const spatial = fixture('hrrr-20261029-13z-spatial-denver');
const responses = { ...run.responses, ...spatial.responses };

for (const [layout, recorded] of [['run', run], ['spatial', spatial]]) {
    const messages = [];
    const log = [];
    const fetchImpl = async (url, init = {}) => {
        const range = init.headers?.Range ?? '';
        const key = `${url}|${range}`;
        const response = replayOmResponse(responses, url, range);
        assert.equal(response.status, range ? 206 : 200, `Unrecorded request: ${key}`);
        const bytes = await response.arrayBuffer();
        log.push({ key, range, bytes: bytes.byteLength });
        // Yield so simultaneous requests can encounter the same cache miss.
        // This delay is not a network latency model; elapsed time is not reported.
        await new Promise(resolve => setTimeout(resolve, 1));
        return new Response(bytes, {
            status: response.status,
            headers: response.headers,
        });
    };
    const createRunner = () => new OmPointRunner({ post: m => messages.push(m), fetch: fetchImpl });
    const runner = createRunner();
    const [i, j] = projectionFor(getDataset('hrrr').pointSeries.grid).forward(recorded.point.lat, recorded.point.lng);
    const request = {
        type: 'series', id: 1, model: 'ncep_hrrr_conus',
        runUrl: layout === 'run' ? recorded.runUrl : null,
        spatialUrl: layout === 'run' ? recorded.runUrl.replace('data_run', 'data_spatial') : recorded.spatialUrl,
        variables: recorded.variables, i, j, nearest: false,
    };
    const summarize = scenario => {
        assert.equal(messages.at(-1).type, 'series', messages.at(-1).message);
        process.stdout.write(JSON.stringify({
            layout, scenario,
            steps: messages.at(-1).series[0].times.length,
            variables: messages.at(-1).series.length,
            fetches: log.length,
            uniqueRequests: new Set(log.map(r => r.key)).size,
            bytes: log.reduce((n, r) => n + r.bytes, 0),
            tailBytes: log.filter(r => r.range.startsWith('bytes=-')).reduce((n, r) => n + r.bytes, 0),
        }) + '\n');
    };
    await runner.handle(request);
    summarize('cold');
    const expected = messages.at(-1).series;
    log.length = 0;
    await runner.handle({ ...request, id: 2 });
    assert.deepEqual(messages.at(-1).series, expected);
    summarize('warm');
    log.length = 0;
    const concurrent = createRunner();
    await Promise.all([concurrent.handle({ ...request, id: 3 }), concurrent.handle({ ...request, id: 4 })]);
    assert.deepEqual(messages.at(-1).series, expected);
    summarize('two concurrent cold reads');
}
