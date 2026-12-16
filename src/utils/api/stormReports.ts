import {
    fetchLocalStormReports,
    filterReports,
    lsrToReport,
    spcToReport,
    type StormReport,
} from '@edgewarn/web-utils/net';
import type { FetchLSRParams } from '@edgewarn/web-utils/net';
import { msToTimestamp, type TimeRange } from '@edgewarn/web-utils/time';
import type { LSRGeoJSON, SPCStormReportFeature, SPCStormReportsGeoJSON } from '@/types';
import { STORM_REPORT_BLOCK_MS, STORM_REPORT_LIVE_TTL_MS } from '@/config/obsLayers';
import { ExpiringMap } from '../helpers/expiringMap.ts';
import { fetchSPCStormReports } from './spc-storm-reports-api';

/** A storm report with where it was, as its source names the place. */
export interface PlacedReport {
    /** Unique across sources: `lsr:` or `spc:` and the source's id. */
    key: string;
    origin: 'lsr' | 'spc';
    report: StormReport;
    /** `City, ST`; empty when the source gives no place. */
    place: string;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Start of every block that overlaps `range` (start inclusive, end exclusive), oldest first. */
export function reportBlocks(range: TimeRange, blockMs = STORM_REPORT_BLOCK_MS): number[] {
    if (!(range.endMs > range.startMs)) return [];
    const starts: number[] = [];
    for (let start = Math.floor(range.startMs / blockMs) * blockMs; start < range.endMs; start += blockMs) starts.push(start);
    return starts;
}

/** The convective day (12 UTC to 12 UTC) that SPC's "today" lists cover at `nowMs`. */
export function convectiveDay(nowMs: number): TimeRange {
    const startMs = Math.floor((nowMs - 12 * HOUR_MS) / DAY_MS) * DAY_MS + 12 * HOUR_MS;
    return { startMs, endMs: startMs + DAY_MS };
}

/** A local storm report with its place; null when it has no time. */
export function placeLsr(feature: LSRGeoJSON['features'][number]): PlacedReport | null {
    const report = lsrToReport(feature);
    if (!report) return null;
    const p = feature.properties;
    return { key: `lsr:${report.id}`, origin: 'lsr', report, place: [p.city, p.state || p.st].filter(Boolean).join(', ') };
}

/** An SPC report of the convective day starting at `dayStartMs`, with its place; null when its time is unreadable. */
export function placeSpc(feature: SPCStormReportFeature, dayStartMs: number): PlacedReport | null {
    const report = spcToReport(feature, dayStartMs);
    if (!report) return null;
    const p = feature.properties;
    return { key: `spc:${report.id}`, origin: 'spc', report, place: [p.location, p.state].filter(Boolean).join(', ') };
}

interface StormReportDeps {
    fetchLsr: (params: FetchLSRParams) => Promise<LSRGeoJSON>;
    /** SPC's lists for the current convective day. */
    fetchSpc: () => Promise<SPCStormReportsGeoJSON>;
    now: () => number;
}

/**
 * Storm reports over a time range: NWS local storm reports from IEM in cached UTC blocks, plus SPC's
 * reports when the range touches the current convective day. A block that reaches the present is fetched
 * again after a few minutes; older blocks keep. LSR and SPC often list the same event; both are kept.
 */
export function createStormReportLoader(deps: StormReportDeps) {
    const blocks = new ExpiringMap<number, Promise<PlacedReport[]>>();

    const lsrBlock = (startMs: number): Promise<PlacedReport[]> => {
        const cached = blocks.get(startMs);
        if (cached) return cached;
        const endMs = startMs + STORM_REPORT_BLOCK_MS;
        const live = endMs > deps.now();
        const request = deps.fetchLsr({
            currentTimestamp: msToTimestamp(startMs + STORM_REPORT_BLOCK_MS / 2),
            windowMinutes: STORM_REPORT_BLOCK_MS / 2 / 60_000,
        }).then((data) => (data.features ?? [])
            .map(placeLsr)
            .filter((placed): placed is PlacedReport => !!placed && placed.report.timeMs >= startMs && placed.report.timeMs < endMs));
        blocks.set(startMs, request, live ? STORM_REPORT_LIVE_TTL_MS : undefined);
        request.catch(() => { if (blocks.get(startMs) === request) blocks.delete(startMs); });
        return request;
    };

    const spcReports = async (range: TimeRange): Promise<PlacedReport[]> => {
        const day = convectiveDay(deps.now());
        if (range.endMs <= day.startMs || range.startMs >= day.endMs) return [];
        const data = await deps.fetchSpc();
        return (data.features ?? []).map((feature) => placeSpc(feature, day.startMs)).filter((placed): placed is PlacedReport => !!placed);
    };

    return {
        /** Reports in `range` (start inclusive, end exclusive), oldest first. A failed source counts as empty. */
        async load(range: TimeRange): Promise<PlacedReport[]> {
            const nowMs = deps.now();
            const starts = reportBlocks(range).filter((start) => start <= nowMs);
            const settled = await Promise.allSettled([...starts.map(lsrBlock), spcReports(range)]);
            const placed = settled.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));
            const byReport = new Map(placed.map((p) => [p.report, p]));
            return filterReports(placed.map((p) => p.report), { range }).map((report) => byReport.get(report)!);
        },
    };
}

const browserLoader = createStormReportLoader({
    // The browser sets its own User-Agent; IEM answers it directly.
    fetchLsr: (params) => fetchLocalStormReports(params, { userAgent: null }) as Promise<LSRGeoJSON>,
    fetchSpc: () => fetchSPCStormReports(false),
    now: () => Date.now(),
});

/** Storm reports over a time range, from the page's shared cache. */
export function loadStormReports(range: TimeRange): Promise<PlacedReport[]> {
    return browserLoader.load(range);
}
