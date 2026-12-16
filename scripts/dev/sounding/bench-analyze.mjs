import { performance } from 'node:perf_hooks';
import { cpus } from 'node:os';
import { analyzeSounding } from '@edgewarn/web-utils/met';

// Synthetic moist, unstable 39-level column; no I/O and no reference/golden values.
const makeColumn = (step) => {
    const p = Float32Array.from({ length: 39 }, (_, i) => 1000 - i * 25);
    const z = p.map((pressure) => 8000 * Math.log(1000 / pressure));
    const t = z.map((height) => 30 - 0.0065 * height + step * 0.0001);
    const td = t.map((temp, i) => temp - 2 - i * 0.15);
    const u = z.map((height) => 5 + height * 0.004);
    const v = z.map((height) => 3 + height * 0.001);
    return {
        validMs: step * 3600000, p, z, t, td, u, v,
        surface: { p: p[0], z: z[0], t: t[0], td: td[0], u: u[0], v: v[0] },
    };
};

// Warm the JIT on distinct inputs, not on cache hits. Construction is outside timed regions.
for (let i = 1; i <= 100; i++) analyzeSounding(makeColumn(-i));
const singleColumns = Array.from({ length: 100 }, (_, i) => makeColumn(1000 + i));
const singleTimes = singleColumns.map((column) => {
    const start = performance.now();
    analyzeSounding(column);
    return performance.now() - start;
}).sort((a, b) => a - b);
const series = Array.from({ length: 209 }, (_, i) => makeColumn(i));
const start = performance.now();
for (const column of series) analyzeSounding(column);
const seriesMs = performance.now() - start;
const singleMedianMs = singleTimes[Math.floor(singleTimes.length / 2)];
const singleP95Ms = singleTimes[Math.floor(singleTimes.length * 0.95)];
const singleMaxMs = singleTimes.at(-1);
// Use p95 for the interactive budget: a single host scheduling/GC pause is not kernel cost.
// Still report the maximum so outliers are visible rather than discarded.
const pass = singleP95Ms < 5 && seriesMs < 1000;
process.stdout.write(`${JSON.stringify({
    node: process.version, cpu: cpus()[0]?.model, levels: 39,
    warmup: 100, singleSamples: 100, singleMedianMs, singleP95Ms,
    singleMaxMs, seriesSteps: series.length, seriesMs,
    cacheHits: 0, pass,
}, null, 2)}\n`);
if (!pass) process.exitCode = 1;
