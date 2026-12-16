/**
 * Measure which steps of one model run exist, and which components each step's `.idx` carries.
 * Writes the JSON a dataset's `runs` and `fieldSteps` are checked against (see
 * tests/fixtures/models/nbm/step-availability.json). Usage:
 *   node --import ./tests/setup.mjs scripts/dev/models/measure-step-availability.mjs <url-template> <first> <last> <out.json> [--probe-only]
 * The template names the object with {step} (plain) or {step3} (zero-padded to 3), e.g.
 *   https://noaa-nbm-grib2-pds.s3.amazonaws.com/blend.20261022/12/core/blend.t12z.core.f{step3}.co.grib2
 * `--probe-only` records which steps exist (one ranged byte each) and skips the inventories.
 */
import { writeFileSync } from 'node:fs';
import { parseIdx } from '@edgewarn/web-utils/grib2';

const [template, firstArg, lastArg, outPath, ...flags] = process.argv.slice(2);
if (!template || !firstArg || !lastArg || !outPath) {
    console.error('usage: measure-step-availability.mjs <url-template> <first> <last> <out.json> [--probe-only]');
    process.exit(2);
}
const first = Number(firstArg);
const last = Number(lastArg);
const probeOnly = flags.includes('--probe-only');
const CONCURRENCY = 8;

const urlOf = (step) => template.replace('{step3}', String(step).padStart(3, '0')).replace('{step}', String(step));

/** What a component's forecast label means at a step, so the same component compares equal across steps. */
function timingOf(label, step) {
    if (label === 'anl') return 'instant';
    if (label === `${step} hour fcst`) return 'instant';
    if (new RegExp(`^${step - 1}-${step} hour (acc|max|min|ave) fcst$`).test(label)) return 'window';
    if (label === `0-${step} hour acc fcst`) return 'total';
    return `other(${label.replace(/\d+/g, 'N')})`;
}

async function inventory(step) {
    const res = await fetch(`${urlOf(step)}.idx`, probeOnly ? { headers: { Range: 'bytes=0-0' } } : undefined);
    if (!res.ok) return null;
    if (probeOnly) { void res.body?.cancel(); return []; }
    return parseIdx(await res.text());
}

const steps = Array.from({ length: last - first + 1 }, (_, k) => first + k);
const found = new Map();
let next = 0;
await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < steps.length) {
        const step = steps[next++];
        found.set(step, await inventory(step));
    }
}));

const present = steps.filter((s) => found.get(s));
const out = { template, first, last, steps: present, missing: steps.filter((s) => !found.get(s)) };
if (!probeOnly) {
    const components = {};
    const messages = {};
    for (const step of present) {
        const entries = found.get(step);
        messages[step] = entries.length;
        for (const e of new Set(entries.map((x) => `${x.variable}|${x.level}|${timingOf(x.forecast, step)}|${x.extra.join(':')}`))) {
            (components[e] ??= []).push(step);
        }
    }
    out.messages = messages;
    out.components = Object.fromEntries(Object.entries(components).sort(([a], [b]) => a.localeCompare(b)));
}
writeFileSync(outPath, JSON.stringify(out) + '\n');
console.log(`${present.length} of ${steps.length} steps exist${probeOnly ? '' : `, ${Object.keys(out.components).length} distinct components`} -> ${outPath}`);
