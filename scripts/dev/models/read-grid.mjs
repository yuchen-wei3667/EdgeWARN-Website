/**
 * Print the `grid: { ... }` block of a model config for a GRIB2 object, read from its first message (the
 * `.idx` gives the byte range, so nothing larger than one message comes down). Lambert (3.30) and regular
 * lat/lon (3.0) grids are read. Usage:
 *   node --import ./tests/setup.mjs scripts/dev/models/read-grid.mjs <object-url> [--json]
 * e.g. https://noaa-nbm-grib2-pds.s3.amazonaws.com/blend.20261022/12/core/blend.t12z.core.f012.co.grib2
 * `--json` prints the grid as the JSON of a `tests/fixtures/models/<id>/grid.json` `grid` member instead.
 */
import { parseIdx, readGrib2Grid } from '@edgewarn/web-utils/grib2';

const [url, ...flags] = process.argv.slice(2);
if (!url) {
    console.error('usage: read-grid.mjs <object-url> [--json]');
    process.exit(2);
}
const idxRes = await fetch(`${url}.idx`);
if (!idxRes.ok) throw new Error(`HTTP ${idxRes.status} for ${url}.idx`);
const [first] = parseIdx(await idxRes.text());
const res = await fetch(url, { headers: { Range: `bytes=${first.start}-${first.end ?? ''}` } });
if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
const g = readGrib2Grid(new Uint8Array(await res.arrayBuffer()));
if (flags.includes('--json')) {
    console.log(JSON.stringify(g, (key, value) => (key === 'componentsRelativeToGrid' ? undefined : value), 2));
    process.exit(0);
}
console.log(`// first message: ${first.variable}:${first.level}:${first.forecast}`);
console.log('grid: {');
if (g.projection === 'latlon') {
    console.log(`    projection: 'latlon', nx: ${g.nx}, ny: ${g.ny}, lat1: ${g.lat1}, lon1: ${g.lon1}, dlat: ${g.dlat}, dlon: ${g.dlon},`);
} else {
    console.log(`    projection: 'lambert', nx: ${g.nx}, ny: ${g.ny}, lat1: ${g.lat1}, lon1: ${g.lon1}, lov: ${g.lov}, latin1: ${g.latin1}, latin2: ${g.latin2},`);
    console.log(`    dx: ${g.dx}, dy: ${g.dy}, scanMode: 0x${g.scanMode.toString(16)}, radiusM: ${g.radiusM},`);
}
if (g.projection === 'latlon') console.log(`    scanMode: 0x${g.scanMode.toString(16).padStart(2, '0')}, radiusM: ${g.radiusM},`);
console.log('},');
