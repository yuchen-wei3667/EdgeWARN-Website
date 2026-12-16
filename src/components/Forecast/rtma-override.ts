/**
 * RTMA cloud cover override for current conditions.
 *
 * The nearest NWS station can be tens of kilometres away and its ceilometer sees only straight up,
 * below 12,000 ft. NOAA's Rapid-Update RTMA analyses total cloud cover (`TCDC`) on a 2.5 km grid
 * every 15 minutes, blending GOES cloud products with station sky reports. This samples it around
 * the point:
 *
 * - The cloud cover percentage (mean within `SKY_RADIUS_KM`) is always recorded.
 * - It relabels only sky-only NWS text ("Sunny", "Mostly Cloudy", …). Fog, haze, precipitation and
 *   compound text are kept, and a radar override always wins.
 *
 * The TCDC message is simple-packed with no bitmap, so a cell's bits sit at a computable offset:
 * one range request of ~48 KB covers the neighbourhood, out of an 84 MB file. Any failure returns
 * null and the NWS conditions stand.
 */

import { parseIdx, type LambertModelGrid } from '@edgewarn/web-utils/grib2';
import { lambertForward, lambertProjection } from '@edgewarn/web-utils/models';
import { o, parseSection5, s32, u16, u32 } from '@/utils/grib2/sections';
import {
  RTMA_ANALYSIS_SUFFIX,
  RTMA_BUCKET_URL,
  RTMA_CADENCE_MINUTES,
  RTMA_CANDIDATES,
  RTMA_HEADER_BYTES,
  RTMA_MAX_AGE_MINUTES,
  RTMA_RECHECK_MS,
  RTMA_RU_PREFIX,
} from '@/config/rtma';
import type { Coordinates, CurrentConditions, WeatherCategory } from './types';
import { pad2 } from '@/utils/helpers/format';

/** Radius of sky an observer judges, in km. */
export const SKY_RADIUS_KM = 15;

/** NWS sky-cover bins in eighths (oktas), as percent. Lower bounds are inclusive. */
const SKY_COVER_BINS_PERCENT = {
  CLEAR_MAX: 6.25,
  MOSTLY_CLEAR_MAX: 31.25,
  PARTLY_CLOUDY_MAX: 62.5,
  MOSTLY_CLOUDY_MAX: 87.5,
} as const;

const TCDC_VARIABLE = 'TCDC';
const TCDC_LEVEL = 'entire atmosphere (considered as a single layer)';
const TCDC_FORECAST = 'anl';

/** Earth radii for GRIB shape-of-earth codes with a fixed sphere (code 1 carries its own). */
const FIXED_EARTH_RADIUS_M: Record<number, number> = { 0: 6_367_470, 6: 6_371_229 };
/** Scanning mode the window maths assumes: +i west to east, +j south to north, rows of i. */
const SCAN_MODE_SOUTH_TO_NORTH = 0x40;
const SCAN_MODE_LAYOUT_BITS = 0xf0;
/** The 32-bit word reader handles at most this many bits per value. */
const MAX_PACKED_BITS = 25;
/** Bytes past the last needed bit, so the 32-bit reader never runs off the buffer. */
const WORD_SLACK_BYTES = 3;

type SkyConditionLabel = 'Sunny' | 'Clear' | 'Mostly Sunny' | 'Mostly Clear' | 'Partly Cloudy' | 'Mostly Cloudy' | 'Cloudy';

interface RtmaHeader {
  grid: LambertModelGrid;
  radiusM: number;
  ref: number;
  binaryScale: number;
  decimalScale: number;
  bits: number;
  /** Absolute byte offset of the packed values in the object. */
  dataStart: number;
}

interface RtmaOverrideResult {
  /** Total cloud cover, 0-100, mean of the cells within SKY_RADIUS_KM. */
  cloudCoverPercent: number;
  /** Cells averaged. */
  cells: number;
  /** Analysis valid time, YYYYMMDD-HHMMSS. */
  analysisTimestamp: string;
}

interface RtmaCandidate {
  key: string;
  timestamp: string;
  validTime: Date;
}

/** Analyses to try, newest first: `now` floored to the cadence, then one cadence back each. */
export function rtmaCandidates(now: Date, count: number = RTMA_CANDIDATES): RtmaCandidate[] {
  const stepMs = RTMA_CADENCE_MINUTES * 60_000;
  const newest = Math.floor(now.getTime() / stepMs) * stepMs;
  const out: RtmaCandidate[] = [];
  for (let k = 0; k < count; k++) {
    const t = new Date(newest - k * stepMs);
    const day = `${t.getUTCFullYear()}${pad2(t.getUTCMonth() + 1)}${pad2(t.getUTCDate())}`;
    const hhmm = `${pad2(t.getUTCHours())}${pad2(t.getUTCMinutes())}`;
    out.push({
      key: `${RTMA_RU_PREFIX}.${day}/${RTMA_RU_PREFIX}.t${hhmm}z.${RTMA_ANALYSIS_SUFFIX}`,
      timestamp: `${day}-${hhmm}00`,
      validTime: t,
    });
  }
  return out;
}

function earthRadius(s3: Uint8Array): number | null {
  const shape = s3[o(15)];
  if (shape === 1) {
    const radius = u32(s3, o(17)) / 10 ** s3[o(16)];
    return radius > 0 ? radius : null;
  }
  return FIXED_EARTH_RADIUS_M[shape] ?? null;
}

/**
 * Read sections 3, 5 and 6 from the first bytes of a GRIB2 message. Returns null unless the message
 * is a Lambert conformal grid (3.30) in south-to-north rows, simple-packed (5.0) without a bitmap,
 * and Section 7 starts within `head`: anything else would put cells at offsets we cannot compute.
 */
export function parseRtmaHeader(head: Uint8Array, messageStart: number): RtmaHeader | null {
  if (head.length < 16 || String.fromCharCode(head[0], head[1], head[2], head[3]) !== 'GRIB' || head[7] !== 2) return null;
  let grid: LambertModelGrid | null = null;
  let radiusM: number | null = null;
  let s5: ReturnType<typeof parseSection5> | null = null;
  let hasBitmap = true;
  let p = 16;
  while (p + 5 <= head.length) {
    const len = u32(head, p);
    const num = head[p + 4];
    if (num === 7) {
      if (!grid || radiusM === null || !s5 || hasBitmap) return null;
      return {
        grid,
        radiusM,
        ref: s5.R,
        binaryScale: s5.E,
        decimalScale: s5.D,
        bits: s5.nbits,
        dataStart: messageStart + p + 5,
      };
    }
    if (len < 5 || p + len > head.length) return null;
    const s = head.subarray(p, p + len);
    if (num === 3) {
      if (u16(s, o(13)) !== 30) return null;
      grid = {
        projection: 'lambert',
        nx: u32(s, o(31)),
        ny: u32(s, o(35)),
        lat1: s32(s, o(39)) * 1e-6,
        lon1: u32(s, o(43)) * 1e-6,
        lov: u32(s, o(52)) * 1e-6,
        dx: u32(s, o(56)) * 1e-3,
        dy: u32(s, o(60)) * 1e-3,
        scanMode: s[o(65)],
        latin1: s32(s, o(66)) * 1e-6,
        latin2: s32(s, o(70)) * 1e-6,
      };
      if ((grid.scanMode & SCAN_MODE_LAYOUT_BITS) !== SCAN_MODE_SOUTH_TO_NORTH) return null;
      if (u32(s, o(7)) !== grid.nx * grid.ny) return null;
      radiusM = earthRadius(s);
    } else if (num === 5) {
      s5 = parseSection5(s);
      if (s5.template !== 0 || s5.nbits < 1 || s5.nbits > MAX_PACKED_BITS) return null;
    } else if (num === 6) {
      hasBitmap = s[o(6)] !== 255;
    }
    p += len;
  }
  return null;
}

interface CellWindow {
  i0: number;
  i1: number;
  j0: number;
  j1: number;
  /** Inclusive absolute byte range covering every cell of rows j0..j1 between i0 and i1. */
  first: number;
  last: number;
}

/** The byte span holding every cell within `radiusCells` of `centre`, clipped to the grid. */
export function windowByteRange(h: RtmaHeader, centre: { i: number; j: number }, radiusCells: number): CellWindow {
  const { nx, ny } = h.grid;
  const i0 = Math.max(0, centre.i - radiusCells);
  const i1 = Math.min(nx - 1, centre.i + radiusCells);
  const j0 = Math.max(0, centre.j - radiusCells);
  const j1 = Math.min(ny - 1, centre.j + radiusCells);
  const firstBit = (j0 * nx + i0) * h.bits;
  const endBit = (j1 * nx + i1 + 1) * h.bits;
  return {
    i0, i1, j0, j1,
    first: h.dataStart + Math.floor(firstBit / 8),
    last: h.dataStart + Math.ceil(endBit / 8) - 1 + WORD_SLACK_BYTES,
  };
}

/** Decoded value of cell (i, j) from a buffer that starts at absolute byte `bufStartByte`. */
export function unpackCell(buf: Uint8Array, bufStartByte: number, h: RtmaHeader, i: number, j: number): number {
  const pos = (j * h.grid.nx + i) * h.bits - (bufStartByte - h.dataStart) * 8;
  const at = pos >>> 3;
  // Bytes past the end read as undefined, which coerces to 0.
  const word = ((buf[at] << 24) | (buf[at + 1] << 16) | (buf[at + 2] << 8) | buf[at + 3]) >>> 0;
  const code = ((word << (pos & 7)) >>> 0) >>> (32 - h.bits);
  return (h.ref + code * 2 ** h.binaryScale) / 10 ** h.decimalScale;
}

/**
 * Mean cloud cover of the cells whose centres lie within `radiusM` of fractional grid point
 * (fi, fj), always including the nearest cell. Values are clamped to 0-100.
 */
export function meanCloudCover(
  buf: Uint8Array, bufStartByte: number, h: RtmaHeader, win: CellWindow, fi: number, fj: number, radiusM: number,
): { mean: number | null; cells: number } {
  const ci = Math.round(fi);
  const cj = Math.round(fj);
  let sum = 0;
  let cells = 0;
  for (let j = win.j0; j <= win.j1; j++) {
    for (let i = win.i0; i <= win.i1; i++) {
      const inside = Math.hypot((i - fi) * h.grid.dx, (j - fj) * h.grid.dy) <= radiusM;
      if (!inside && !(i === ci && j === cj)) continue;
      const v = unpackCell(buf, bufStartByte, h, i, j);
      if (!Number.isFinite(v)) continue;
      sum += Math.min(100, Math.max(0, v));
      cells++;
    }
  }
  return { mean: cells ? sum / cells : null, cells };
}

export function classifySkyCover(percent: number | null | undefined, isDaytime: boolean): SkyConditionLabel | null {
  if (percent == null || !Number.isFinite(percent) || percent < 0 || percent > 100) return null;
  if (percent < SKY_COVER_BINS_PERCENT.CLEAR_MAX) return isDaytime ? 'Sunny' : 'Clear';
  if (percent < SKY_COVER_BINS_PERCENT.MOSTLY_CLEAR_MAX) return isDaytime ? 'Mostly Sunny' : 'Mostly Clear';
  if (percent < SKY_COVER_BINS_PERCENT.PARTLY_CLOUDY_MAX) return 'Partly Cloudy';
  if (percent < SKY_COVER_BINS_PERCENT.MOSTLY_CLOUDY_MAX) return 'Mostly Cloudy';
  return 'Cloudy';
}

/**
 * NWS texts that describe only the sky. Anything else (fog, smoke, wind, precipitation, compound
 * text) is kept: `getCategory` would file unknown text such as "Smoke" under clear sky.
 */
const SKY_ONLY_DESCRIPTIONS = new Set([
  'sunny', 'clear', 'fair', 'mostly sunny', 'mostly clear', 'a few clouds', 'partly sunny',
  'partly cloudy', 'mostly cloudy', 'cloudy', 'overcast', 'forecast unavailable',
]);

export function isSkyOnlyDescription(text: string | null | undefined): boolean {
  return !!text && SKY_ONLY_DESCRIPTIONS.has(text.trim().toLowerCase());
}

interface RtmaSampleOptions {
  fetcher?: typeof fetch;
  now?: Date;
}

interface LatestAnalysis {
  candidate: RtmaCandidate;
  header: RtmaHeader;
  checkedAt: number;
}

let latest: LatestAnalysis | null = null;
let lastResult: { key: string; cell: string; result: RtmaOverrideResult } | null = null;

/** Forget the cached analysis and result (tests). */
export function clearRtmaCache(): void {
  latest = null;
  lastResult = null;
}

async function rangeRead(fetcher: typeof fetch, url: string, first: number, last: number, signal?: AbortSignal): Promise<Uint8Array | null> {
  const response = await fetcher(url, { headers: { Range: `bytes=${first}-${last}` }, signal });
  // A 200 would be the whole 84 MB file: never read it.
  if (response.status !== 206) return null;
  return new Uint8Array(await response.arrayBuffer());
}

/** Newest posted analysis that is fresh enough, with its TCDC header. */
async function findAnalysis(fetcher: typeof fetch, now: Date, signal?: AbortSignal): Promise<LatestAnalysis | null> {
  if (latest && now.getTime() - latest.checkedAt < RTMA_RECHECK_MS) return latest;
  for (const candidate of rtmaCandidates(now)) {
    if (now.getTime() - candidate.validTime.getTime() > RTMA_MAX_AGE_MINUTES * 60_000) break;
    const url = `${RTMA_BUCKET_URL}/${candidate.key}`;
    if (latest?.candidate.key === candidate.key) {
      latest = { ...latest, checkedAt: now.getTime() };
      return latest;
    }
    const idx = await fetcher(`${url}.idx`, { signal });
    if (!idx.ok) continue;
    const entry = parseIdx(await idx.text())
      .find(e => e.variable === TCDC_VARIABLE && e.level === TCDC_LEVEL && e.forecast === TCDC_FORECAST);
    if (!entry) return null;
    const head = await rangeRead(fetcher, url, entry.start, entry.start + RTMA_HEADER_BYTES - 1, signal);
    const header = head && parseRtmaHeader(head, entry.start);
    if (!header) return null;
    latest = { candidate, header, checkedAt: now.getTime() };
    return latest;
  }
  return null;
}

/**
 * Sample RTMA-RU total cloud cover around a point. Returns null when no fresh analysis is posted, the
 * point is outside the CONUS grid, the message is not laid out as expected, or anything fails.
 * Never throws.
 */
export async function fetchRtmaCloudOverride(
  coords: Coordinates,
  signal?: AbortSignal,
  { fetcher = globalThis.fetch.bind(globalThis), now = new Date() }: RtmaSampleOptions = {},
): Promise<RtmaOverrideResult | null> {
  try {
    const analysis = await findAnalysis(fetcher, now, signal);
    if (!analysis) return null;
    const { candidate, header } = analysis;
    if (now.getTime() - candidate.validTime.getTime() > RTMA_MAX_AGE_MINUTES * 60_000) return null;

    const [fi, fj] = lambertForward(lambertProjection(header.grid, header.radiusM), coords.lat, coords.lon);
    const ci = Math.round(fi);
    const cj = Math.round(fj);
    if (!Number.isFinite(fi) || !Number.isFinite(fj) || ci < 0 || cj < 0 || ci >= header.grid.nx || cj >= header.grid.ny) return null;

    const cell = `${ci},${cj}`;
    if (lastResult?.key === candidate.key && lastResult.cell === cell) return lastResult.result;

    const radiusM = SKY_RADIUS_KM * 1000;
    const win = windowByteRange(header, { i: ci, j: cj }, Math.ceil(radiusM / Math.min(header.grid.dx, header.grid.dy)));
    const buf = await rangeRead(fetcher, `${RTMA_BUCKET_URL}/${candidate.key}`, win.first, win.last, signal);
    if (!buf) return null;
    const { mean, cells } = meanCloudCover(buf, win.first, header, win, fi, fj, radiusM);
    if (mean === null) return null;

    const result: RtmaOverrideResult = { cloudCoverPercent: mean, cells, analysisTimestamp: candidate.timestamp };
    lastResult = { key: candidate.key, cell, result };
    return result;
  } catch {
    return null;
  }
}

/**
 * Apply sampled cloud cover to NWS-built current conditions. The percentage is always recorded; the
 * text and icon change only for sky-only NWS text that the radar override has not replaced.
 * `categorize` is `getCategory` from forecast-utils (passed in to avoid an import cycle).
 */
export function applyRtmaOverride(
  current: CurrentConditions,
  rtma: RtmaOverrideResult,
  isDaytime: boolean,
  categorize: (label: string, isDaytime: boolean) => WeatherCategory,
): CurrentConditions {
  const next: CurrentConditions = { ...current, cloudCoverPercent: rtma.cloudCoverPercent };
  if (current.conditionSource === 'radar' || !isSkyOnlyDescription(current.shortForecast)) return next;
  const label = classifySkyCover(rtma.cloudCoverPercent, isDaytime);
  if (!label) return next;
  next.shortForecast = label;
  next.category = categorize(label, isDaytime);
  next.conditionSource = 'analysis';
  return next;
}
