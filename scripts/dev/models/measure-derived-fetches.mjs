/** Offline request-count replay against saved source inventories. No model data is downloaded.
 * Run: node --import ./tests/setup.mjs scripts/dev/models/measure-derived-fetches.mjs [output.json] [--cases=gfs,gefs,ecmwf-ifs,ecmwf-aifs]
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { MODEL_CONFIGS } from '@edgewarn/web-utils/models';
import { fieldsForModel, inputsFor, recipeFor, fieldReducer } from '@edgewarn/web-utils/models';
import { getDataset } from '@edgewarn/web-utils/models';
import { modelFileUrl } from '@edgewarn/web-utils/models';
import { loadSourceAdapter } from '@edgewarn/web-utils/models';
import { ModelFetcher, probeUrlFor } from '@edgewarn/web-utils/models';

const root = new URL('../../../tests/fixtures/models/', import.meta.url);
const cases = JSON.parse(await readFile(new URL('inventories.json', root), 'utf8'));
const args = parseArgs({ allowPositionals: true, options: { cases: { type: 'string' } } });
const selectedCases = args.values.cases?.split(',');
const stop = new Error('Stop before GRIB decoding');
const rows = [], inventories = {};
const keyOf = r => `${r.url}@${r.start}-${r.end ?? ''}`;
const inventoryBytes = text => Buffer.byteLength(text);

function summarize(calls) {
    const indexes = calls.filter(c => c.kind === 'inventory');
    const data = calls.filter(c => c.kind === 'data');
    return { fetches: calls.length, inventoryFetches: indexes.length, dataFetches: data.length,
        inventoryBytes: indexes.reduce((s, c) => s + c.bytes, 0),
        dataBytes: data.reduce((s, c) => s + (c.bytes ?? 0), 0),
        unknownLengthFetches: data.filter(c => c.bytes === null).length };
}

// Hypothetical planner: deduplicate/union overlaps, optionally bridge small gaps.
// Limit each merged request to at most 25% overfetch as well as a 64 KiB gap.
function candidate(ranges, gap) {
    const sorted = [...new Map(ranges.map(r => [keyOf(r), r])).values()]
        .sort((a, b) => a.url.localeCompare(b.url) || a.start - b.start);
    const groups = [];
    for (const r of sorted) {
        const last = groups.at(-1);
        const distance = last ? r.start - last.end - 1 : Infinity;
        const addedGap = Math.max(0, distance);
        const useful = last ? last.useful + (r.end === null ? 0 : Math.max(0, r.end - Math.max(r.start, last.end + 1) + 1)) : 0;
        if (last && last.url === r.url && last.end !== null && r.end !== null && distance <= gap
            && (last.extra + addedGap) <= Math.max(0, useful) * 0.25) {
            last.end = Math.max(last.end, r.end); last.extra += addedGap; last.useful = useful;
        } else groups.push({ ...r, extra: 0, useful: r.end === null ? 0 : r.end - r.start + 1 });
    }
    return { dataFetches: groups.length, extraBytes: groups.reduce((s, r) => s + r.extra, 0) };
}

const scenarios = selectedCases
    ? selectedCases.map(key => {
        assert.ok(cases[key], `Unknown inventory case: ${key}`);
        return { config: MODEL_CONFIGS.find(c => c.id === cases[key].model), entry: cases[key], key };
    })
    : MODEL_CONFIGS.filter(c => getDataset(c.id).surfaces.includes('map')).map(config => {
        const selected = getDataset(config.id).ensemble ? `${config.id}-member` : config.id;
        return { config, entry: cases[selected] ?? cases[config.id], key: selected };
    });
for (const { config, entry, key } of scenarios) {
    assert.ok(config, `No dataset config for ${key}`);
    const dataset = getDataset(config.id);
    if (!entry) throw new Error(`No representative inventory for ${config.id}`);
    const member = entry.product === 'member' ? 1 : undefined;
    const initMs = Date.UTC(2026, 9, 12, config.id.startsWith('ecmwf') ? 0 : 12);
    const texts = new Map();
    for (const [file, name] of Object.entries(entry.files)) {
        const text = await readFile(new URL(name, root), 'utf8');
        const url = probeUrlFor(dataset, modelFileUrl(dataset, initMs, file, dataset.fileIndexOf(entry.step), member));
        texts.set(url, text);
        inventories[name] = { bytes: inventoryBytes(text), sha256: createHash('sha256').update(text).digest('hex') };
    }
    const adapter = await loadSourceAdapter(dataset.source);
    const defs = fieldsForModel(config.id, entry.product).filter(d => recipeFor(d, config.id) !== 'single');
    const create = () => {
        const memory = new Map(), calls = [];
        const fetcher = new ModelFetcher({
            // Retained-cache scenario, without eviction or expiration. Tiny placeholder bodies suffice
            // to exercise request identity, cache lookup and merging; bytes come from original offsets.
            cache: { async get(k) { return memory.get(k) ?? null; }, async put(k, v) { memory.set(k, v); } },
            fetch: async (url, init) => {
                if (!init?.headers?.Range) {
                    const text = texts.get(url);
                    assert.notEqual(text, undefined, `Unmapped inventory ${url}`);
                    calls.push({ kind: 'inventory', url, bytes: inventoryBytes(text) });
                    return new Response(text);
                }
                const range = init.headers.Range;
                const [, start, end] = /^bytes=(\d+)-(\d*)$/.exec(range);
                calls.push({ kind: 'data', url, range, bytes: end ? Number(end) - Number(start) + 1 : null });
                return new Response(new Uint8Array(1), { status: 206 });
            },
        });
        return { fetcher, calls };
    };
    const read = async (def, state) => {
        // Four quarter-hour windows are all in file 6 at its hour boundary.
        const minutes = inputsFor(def, config.id).some(s => s.timing === 'sum-window')
            ? Math.ceil(entry.step / 60) * 60 : entry.step;
        let ranges;
        try {
            await adapter.readInputs({ dataset, model: config.id, product: entry.product, member, def,
                selectors: inputsFor(def, config.id), initMs, minutes,
                step: dataset.fileIndexOf(minutes), level: 0, reducer: fieldReducer(def, config.id) }, {
                check() {}, fetcher: {
                    text: state.fetcher.text.bind(state.fetcher),
                    async readRanges(rs) { ranges = rs; await state.fetcher.readRanges(rs); throw stop; },
                },
            });
            throw new Error('Expected to stop before decoding');
        } catch (e) { if (e !== stop) throw e; }
        return ranges;
    };
    const shared = create();
    for (const def of defs) {
        const base = { model: config.id, product: entry.product, field: def.id, label: def.label,
            recipe: recipeFor(def, config.id), selectors: inputsFor(def, config.id).length,
            minutes: inputsFor(def, config.id).some(s => s.timing === 'sum-window') ? Math.ceil(entry.step / 60) * 60 : entry.step, member };
        const state = create();
        let ranges;
        try { ranges = await read(def, state); }
        catch (e) {
            rows.push({ ...base, unavailable: e.message, cold: summarize(state.calls) });
            continue;
        }
        const cold = summarize(state.calls), at = state.calls.length;
        await read(def, state);
        const warm = summarize(state.calls.slice(at));
        assert.equal(warm.fetches, 0, 'Retained cache should serve an identical read');
        const concurrent = create();
        await Promise.all([read(def, concurrent), read(def, concurrent)]);
        const sharedAt = shared.calls.length;
        await read(def, shared);
        rows.push({ ...base, messages: ranges.length, uniqueMessages: new Set(ranges.map(keyOf)).size,
            cold, warm, concurrentPair: summarize(concurrent.calls),
            afterPreviousFields: summarize(shared.calls.slice(sharedAt)),
            dedupAndOverlap: candidate(ranges, 0), smallGapMerge: candidate(ranges, 64 * 1024),
            ranges, coldRequests: state.calls.slice(0, at) });
    }
}
const result = {
    methodology: 'Offline replay of production source adapters and ModelFetcher, with saved real inventories and placeholder range responses. Counts are fetch() calls, not live HTTP traffic. Sizes are inventory UTF-8 bytes plus compressed GRIB ranges from offsets, not measured transfer sizes. No decoding, listing/discovery, retries, headers, CORS OPTIONS, tile scheduling or cache eviction. Open-ended ranges have unknown size. Warm and sequential scenarios assume all messages retained; concurrent pair uses one fetcher. Ensemble member rows measure one member; published mean rows read the mean object directly. Computed statistics and published-product fallback are not replayed. URL dates identify replay requests, not inventory capture dates; inventory hashes pin the source snapshots.',
    inventories, rows,
};
const output = args.positionals[0] ?? '/tmp/derived-fetches.json';
await writeFile(output, JSON.stringify(result, null, 2) + '\n');
process.stdout.write(JSON.stringify({ output, fields: rows.length, unavailable: rows.filter(r => r.unavailable).length,
    models: [...new Set(rows.map(r => r.model))] }) + '\n');
