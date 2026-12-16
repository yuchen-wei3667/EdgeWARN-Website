// A JSON-serialisable view of the models registry's public API. `registry-golden.json` was taken from
// the code before the registry existed; tests/models/models-golden.test.mjs holds the live API to it.
// Regenerate on purpose with: node --import ./tests/setup.mjs scripts/models/dump-registry-view.mjs
import { createHash } from 'node:crypto';
import { getDataset, MODEL_IDS } from '@edgewarn/web-utils/models';
import { fieldsForModel, MODEL_FIELDS, MODEL_PANES, modelHasIsobars, panesForModel, resolveModelFieldId } from '@edgewarn/web-utils/models';
import { chooseModelStep, roundStep, stepIndexOf } from '@edgewarn/web-utils/models';
import { levelLayout } from '@edgewarn/web-utils/models';
import { projectionFor } from '@edgewarn/web-utils/models';
import { chooseModelLevel, visibleModelTiles } from '../../../src/components/Map/layers/models/modelGeometry.ts';
import { buildForecastHours } from '../../../src/components/Map/ui/timeline/slots.ts';
import { forecastDwellMultiplier } from '../../../src/config/models.ts';

/**
 * The models the golden was taken from. A model added later is not in it, and appears nowhere in the view:
 * not as a dataset, not in a field's `models` or search terms, and its own fields are left out. Adding a
 * model therefore never touches the golden.
 */
const ORIGINAL_MODELS = ['hrrr', 'hrrr-subh', 'rrfs', 'rrfs-subh', 'refs'];
const GOLDEN_IDS = MODEL_IDS.filter((id) => ORIGINAL_MODELS.includes(id));
const originalFields = () => MODEL_FIELDS
    .filter((f) => f.models.some((m) => ORIGINAL_MODELS.includes(m)))
    .map((f) => {
        const added = f.models.filter((m) => !ORIGINAL_MODELS.includes(m));
        // Comparison eligibility was added after this pre-registry snapshot.
        const { ratioScale: _ratioScale, ...original } = f;
        void _ratioScale;
        return { ...original, models: f.models.filter((m) => ORIGINAL_MODELS.includes(m)), searchTerms: f.searchTerms.filter((t) => !added.includes(t)) };
    });

const DATE = '20261012';
const sha = (lines) => createHash('sha256').update(lines.join('\n')).digest('hex');
const T = (s) => Date.parse(s);

/** The HRRR grid the golden geometry was taken on. */
export const GOLDEN_GRID = {
    projection: 'lambert', nx: 1799, ny: 1059, lat1: 21.138123, lon1: 237.280472, lov: 262.5, latin1: 38.5, latin2: 38.5, dx: 3000, dy: 3000, scanMode: 0x40, radiusM: 6371229,
};

const VIEWS = {
    conus: { west: -125, south: 22, east: -66, north: 50 },
    texas: { west: -100, south: 33, east: -94, north: 38 },
    ne: { west: -76, south: 40, east: -70, north: 44 },
};

/** `geometry` adapts the tile maths to whatever signature the code under test has. */
export function buildRegistryView(geometry) {
    const out = { datasets: {}, fields: {}, order: {}, legacy: {}, isobars: {}, panes: {}, levels: {}, geometry: {}, timeline: {} };
    for (const id of GOLDEN_IDS) {
        const d = getDataset(id);
        const urls = [];
        for (const src of ['sfc', 'prs']) {
            for (const product of d.ensembles) {
                for (let cycle = 0; cycle < 24; cycle++) {
                    for (let step = 0; step <= 60; step++) {
                        urls.push(`${src}|${product}|${cycle}|${step}|${d.url(DATE, cycle, d.fileOf(src, product), step)}`);
                    }
                }
            }
        }
        const gate = [];
        for (const f of d.files) for (let cycle = 0; cycle < 24; cycle += 3) for (const step of [0, 1, 6, 17, 48]) gate.push(`${f}|${cycle}|${step}|${d.url(DATE, cycle, f, step)}`);
        out.datasets[id] = {
            id: d.id, label: d.label, shortLabel: d.shortLabel, bucket: d.bucket, files: d.files, cycleHours: d.cycleHours,
            runSteps: Array.from({ length: 24 }, (_, c) => d.runSteps(c)), minStep: d.minStep, stepMinutes: d.stepMinutes,
            forecastUnit: d.forecastUnit, hourBoundaryInHourly: Boolean(d.hourBoundaryInHourly),
            subHourlyStep: Array.from({ length: 81 }, (_, i) => d.subHourlyStep(i * 15)),
            stepIndex: Array.from({ length: 81 }, (_, i) => stepIndexOf(d, i * 15)),
            ensembles: d.ensembles, qualifiers: d.qualifiers, variables: d.variables ?? null,
            // Added with the profiles config; the rest of this view is untouched.
            profiles: d.capabilities.profiles,
            levels: (d.levels ?? []).map(([a, b]) => [String(a), b]),
            urlCount: urls.length, urlSha: sha(urls), urlSample: urls.filter((_, i) => i % 211 === 0), gateSha: sha(gate), gateSample: gate.slice(0, 6),
            fileOf: ['sfc', 'prs'].flatMap((s) => d.ensembles.map((p) => `${s}|${p}|${d.fileOf(s, p)}`)),
            roundStep: [0, 1, 7, 8, 14, 15, 29, 30, 44, 59, 60, 61, 90].map((m) => roundStep(T('2026-10-12T12:00Z') + m * 60_000, d)),
        };
        const now = T('2026-10-12T13:07Z');
        const published = 12;
        const newest = { initMs: T('2026-10-12T12:00Z'), maxSteps: d.runSteps(12), published };
        const rows = [];
        for (const forecastOnly of [false, true]) {
            for (let m = -240; m <= 20 * 60; m += 37) {
                const s = chooseModelStep(now + m * 60_000, { nowMs: now, newest, selected: newest, forecastOnly }, d);
                rows.push(`${forecastOnly}|${m}|${s ? `${s.initMs}:${s.minutes}` : 'null'}`);
            }
        }
        out.timeline[id] = { choose: rows, dwell: forecastDwellMultiplier(d.stepMinutes) };
        const run = { initMs: newest.initMs, maxSteps: newest.maxSteps, published, stepMinutes: d.stepMinutes };
        out.timeline[id].hours = buildForecastHours(run, now, (m) => stepIndexOf(d, m)).map((h) => `${h.time}:${h.minutes}:${h.published}`);
        out.timeline[id].hoursSha = sha(out.timeline[id].hours);
    }

    const fields = originalFields();
    // Before the registry every `vector` field was rotated from the grid. Naming that frame on the field (so the
    // message's component flag, which HRRR/RRFS/REFS get wrong, cannot change it) is the same behaviour.
    for (const f of fields) {
        const { recipeParams, ...rest } = JSON.parse(JSON.stringify(f));
        out.fields[f.id] = recipeParams?.frame === 'grid' && Object.keys(recipeParams).length === 1 ? rest : { ...rest, ...(recipeParams && { recipeParams }) };
    }
    for (const id of GOLDEN_IDS) {
        out.order[id] = {};
        out.panes[id] = {};
        for (const product of getDataset(id).ensembles) {
            out.order[id][product] = fieldsForModel(id, product).map((f) => f.id);
            out.panes[id][product] = panesForModel(id, product).map((p) => p.id);
        }
        out.isobars[id] = modelHasIsobars(id);
    }
    out.paneList = JSON.parse(JSON.stringify(MODEL_PANES));
    const warn = console.warn;
    console.warn = () => {};
    for (const f of fields) {
        for (const legacy of [f.id, ...f.legacyIds, f.id.toLowerCase()]) {
            for (const id of GOLDEN_IDS) for (const product of getDataset(id).ensembles) out.legacy[`${legacy}|${id}|${product}`] = resolveModelFieldId(legacy, id, product);
        }
    }
    out.legacy['Wetbulbzeroheight|hrrr|mean'] = resolveModelFieldId('Wetbulbzeroheight', 'hrrr');
    out.legacy['nonsense|hrrr|mean'] = resolveModelFieldId('nonsense', 'hrrr');
    console.warn = warn;

    const geo = geometry({ levelLayout, visibleModelTiles, chooseModelLevel, projectionFor });
    Object.assign(out, geo);
    return out;
}

/**
 * Tile geometry on the HRRR grid, the one the golden was taken on (when the factors were a global 1, 2, 3).
 * The same maths now takes the dataset's factors; they must give the same tiles.
 */
export function legacyGeometry({ levelLayout, visibleModelTiles, chooseModelLevel, projectionFor }) {
    const proj = projectionFor(GOLDEN_GRID);
    const factors = getDataset('hrrr').factors;
    const levels = {};
    const geometry = {};
    for (let level = 0; level < 3; level++) levels[level] = levelLayout(level, GOLDEN_GRID.nx, GOLDEN_GRID.ny, factors);
    for (const [name, b] of Object.entries(VIEWS)) {
        geometry[name] = {};
        for (let level = 0; level < 3; level++) geometry[name][level] = visibleModelTiles(proj, b, level, factors, 1).map((t) => `${t.tx},${t.ty}`);
    }
    geometry.chooseLevel = [3, 4, 5, 6, 7, 9].map((z) => chooseModelLevel(z, 38, 3000, factors));
    return { levels, geometry };
}
