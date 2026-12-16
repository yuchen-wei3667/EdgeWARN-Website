#!/usr/bin/env node
// Measures the MRMS 3D mosaic inputs the radar volume tools read. Read-only; talks to the public noaa-mrms-pds bucket.
//   node --import ./tests/setup.mjs scripts/dev/mrms/probe-volume.mjs [YYYYMMDD-HH] [--decode]
// Reports, per field: how many level directories hold a scan in the hour, whether the levels share one
// stamp, and the file sizes. With --decode it also streams the 0.50 km level of each field to the rows of
// 30N, 38N and 47N (early stop) and prints bytes read and decode time, plus the sentinel values and whether
// the dual-pol fields carry values in clear air.
import { listHour, mrmsUrl } from '@edgewarn/web-utils/mrms';
import { decodeGrib2 } from '@edgewarn/web-utils/grib2';
import { VOLUME_FIELDS, volumeLevels } from '@edgewarn/web-utils/mrms';
import { CONUS_VOLUME_GRID, gridRow } from '@edgewarn/web-utils/mrms';
import { WindowSink } from '../../../src/utils/mrms/volume/WindowSink.ts';

const arg = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : null;
const decode = process.argv.includes('--decode');
const hour = arg
    ? new Date(Date.UTC(+arg.slice(0, 4), +arg.slice(4, 6) - 1, +arg.slice(6, 8), +arg.slice(9, 11)))
    : new Date(Math.floor((Date.now() - 2 * 3_600_000) / 3_600_000) * 3_600_000);
console.log(`Hour ${hour.toISOString()}`);

const stampsByField = {};
for (const field of VOLUME_FIELDS) {
    const levels = volumeLevels(field.id);
    const lists = await Promise.all(levels.map((l) => listHour(l.productId, hour)));
    const firstStamps = lists.map((s) => s[0] ?? null);
    const shared = new Set(firstStamps.filter(Boolean));
    const counts = lists.map((s) => s.length);
    stampsByField[field.id] = lists[0];
    console.log(`\n${field.label}: ${levels.length} levels, scans per level ${Math.min(...counts)}-${Math.max(...counts)}`);
    console.log(`  first stamp is shared by all levels: ${shared.size === 1 ? 'yes' : `no (${shared.size} distinct)`}`);
    const everyStamp = lists[0].filter((stamp) => lists.every((s) => s.includes(stamp)));
    console.log(`  scans every level has: ${everyStamp.length} of ${lists[0].length}`);
}

if (decode) {
    const stamp = stampsByField.reflectivity.at(-1);
    for (const field of VOLUME_FIELDS) {
        const level = volumeLevels(field.id)[0];
        const fieldStamp = stampsByField[field.id].at(-1) ?? stamp;
        for (const lat of [30, 38, 47]) {
            const row = Math.round(gridRow(lat, CONUS_VOLUME_GRID));
            const sink = new WindowSink({ rows: [row - 24, row + 24], cols: [3000, 3059], sentinels: level.product.sentinels });
            const response = await fetch(mrmsUrl(level.productId, fieldStamp));
            const t0 = performance.now();
            const result = await decodeGrib2(response.body, { mode: 'mrms', sink });
            const ms = performance.now() - t0;
            const finite = sink.data.filter((v) => !Number.isNaN(v));
            const values = [...new Set(finite)].sort((a, b) => a - b);
            console.log(`${field.shortLabel} ${level.levelKm} km to ${lat}N: ${result.bytesRead} bytes read, ${result.rowsRead} rows, ${ms.toFixed(0)} ms, ${finite.length}/${sink.data.length} cells with data, range ${values[0]}..${values.at(-1)}`);
        }
    }
}
