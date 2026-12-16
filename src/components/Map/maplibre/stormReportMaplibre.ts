import type { StormReport } from '@edgewarn/web-utils/net';
import { formatDateUTC, type TimeRange } from '@edgewarn/web-utils/time';
import { STORM_REPORT_COLORS, STORM_REPORT_MIN_OPACITY, STORM_REPORT_WINDOW_MS } from '@/config/obsLayers';
import type { PlacedReport } from '@/utils/api/stormReports';
import { convertKnots, formatWindSpeed, type WindSpeedUnit } from '@edgewarn/web-utils/met';
import { reportTitleCase, type ReportPopupContent } from './reportPopup';
import { popCard, popHeader, popList } from '../popups/popupHtml';

/** The reports shown at a map time: the window up to and including it. */
export function stormReportWindow(timeMs: number): TimeRange {
    return { startMs: timeMs - STORM_REPORT_WINDOW_MS, endMs: timeMs + 1 };
}

/** A report's dot colour; floods and everything else share the other colour. */
export function stormReportColor(kind: StormReport['kind']): string {
    return kind === 'tornado' || kind === 'hail' || kind === 'wind' ? STORM_REPORT_COLORS[kind] : STORM_REPORT_COLORS.other;
}

/** Draw order: tornadoes over hail over wind over the rest. */
const KIND_RANK: Readonly<Record<StormReport['kind'], number>> = { tornado: 3, hail: 2, wind: 1, flood: 0, other: 0 };

/**
 * The reports in the window ending at `timeMs` as map points, each with its colour and an opacity that falls
 * from one at the map time to the minimum at the window's start. Points come in draw order: tornadoes over
 * hail over wind over the rest, newer over older.
 */
export function stormReportFeatures(reports: readonly PlacedReport[], timeMs: number): GeoJSON.FeatureCollection<GeoJSON.Point> {
    const window = stormReportWindow(timeMs);
    const features = reports
        .filter(({ report }) => report.timeMs >= window.startMs && report.timeMs < window.endMs)
        .sort((a, b) => KIND_RANK[a.report.kind] - KIND_RANK[b.report.kind] || a.report.timeMs - b.report.timeMs)
        .map(({ key, report }): GeoJSON.Feature<GeoJSON.Point> => {
            const age = Math.min(1, Math.max(0, (timeMs - report.timeMs) / STORM_REPORT_WINDOW_MS));
            return {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [report.lon, report.lat] },
                properties: {
                    key,
                    kind: report.kind,
                    color: stormReportColor(report.kind),
                    opacity: Number((1 - age * (1 - STORM_REPORT_MIN_OPACITY)).toFixed(3)),
                },
            };
        });
    return { type: 'FeatureCollection', features };
}

/** Hail in inches, wind in the user's unit, or that damage was reported without a speed. */
export function stormReportMagnitude(report: StormReport, windUnit: WindSpeedUnit): string | null {
    if (report.hailIn !== null) return `${report.hailIn.toFixed(2)} in hail`;
    if (report.windKt !== null) return `${formatWindSpeed(convertKnots(report.windKt, windUnit), windUnit)} wind`;
    if (report.damage) return 'Damage reported';
    return null;
}

/** What a report's popup shows: kind, place and time, magnitude, remarks and source. */
export function stormReportPopupContent(placed: PlacedReport, windUnit: WindSpeedUnit): ReportPopupContent {
    const { report } = placed;
    const source = placed.origin === 'spc'
        ? 'SPC storm reports'
        : ['NWS local storm report', report.source].filter(Boolean).join(' · ');
    return {
        color: stormReportColor(report.kind),
        title: reportTitleCase(report.typeText) || 'Storm report',
        subtitle: [placed.place, formatDateUTC(report.timeMs)].filter(Boolean).join(' at '),
        magnitude: stormReportMagnitude(report, windUnit),
        remark: report.remark,
        source,
    };
}

/** The list offered when one click covers several reports; each row's id is the report's key. */
export function stormReportListHtml(reports: readonly PlacedReport[], windUnit: WindSpeedUnit, mapTime: string): string {
    return popCard(
        popHeader({ title: `${reports.length} reports near here`, subtitle: `At map time, ${mapTime}` })
        + popList(reports.map((placed) => {
            const magnitude = placed.report.hailIn !== null || placed.report.windKt !== null
                ? stormReportMagnitude(placed.report, windUnit)?.replace(/ (hail|wind)$/, '')
                : null;
            return {
                id: placed.key,
                title: [reportTitleCase(placed.report.typeText) || 'Storm report', magnitude].filter(Boolean).join(' '),
                subtitle: [placed.place, formatDateUTC(placed.report.timeMs)].filter(Boolean).join(', '),
                color: stormReportColor(placed.report.kind),
                shape: 'dot' as const,
            };
        })),
        { size: 'md' },
    );
}
