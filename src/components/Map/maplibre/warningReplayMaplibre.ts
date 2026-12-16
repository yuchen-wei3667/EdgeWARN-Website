import { getEventColors } from '@edgewarn/web-utils/alerts';
import { VERIFYING_KINDS, warningSpan, type StormBasedWarning, type WarningVerification } from '@edgewarn/web-utils/net';
import { formatDateUTC, type TimeRange } from '@edgewarn/web-utils/time';
import { WARNING_VERIFY_MAX_SPAN_MS } from '@/config/obsLayers';
import { getAlertBorderWeight } from './nwsMaplibreStyle';
import { reportTitleCase } from './reportPopup';
import { popCard, popHeader, popReadings, popText } from '../popups/popupHtml';
import { popupIconSvg, type PopupIconName } from '../popups/popupIcons';
import { escapeHtml } from '@/utils/helpers/html';

/** Where a shown warning's verification stands. */
export type ReplayVerification =
    | { status: 'pending' }
    | { status: 'failed' }
    | { status: 'done'; result: WarningVerification | null };

/**
 * The polygons in effect at `timeMs` (start inclusive, end exclusive), one per VTEC event: when an update
 * replaced a polygon, the newest that had begun. Oldest event first.
 */
export function warningsInEffect(warnings: readonly StormBasedWarning[], timeMs: number): StormBasedWarning[] {
    const byEvent = new Map<string, { warning: StormBasedWarning; startMs: number }>();
    for (const warning of warnings) {
        const span = warningSpan(warning);
        if (!span || timeMs < span.startMs || timeMs >= span.endMs) continue;
        const held = byEvent.get(warning.eventKey);
        if (!held || span.startMs > held.startMs) byEvent.set(warning.eventKey, { warning, startMs: span.startMs });
    }
    return [...byEvent.values()].sort((a, b) => a.startMs - b.startMs).map(({ warning }) => warning);
}

/** The warning's name as the NWS alert layer spells it; the VTEC code when IEM sent no name. */
export function warningEventName(warning: StormBasedWarning): string {
    return warning.name?.trim() || `${warning.phenomena}.${warning.significance}`;
}

/** The time over which reports can verify these warnings: their spans together, at most the verification cap. */
export function verificationRange(warnings: readonly StormBasedWarning[]): TimeRange | null {
    const spans = warnings.map(warningSpan).filter((span): span is TimeRange => span !== null);
    if (spans.length === 0) return null;
    const startMs = Math.min(...spans.map((span) => span.startMs));
    const endMs = Math.min(Math.max(...spans.map((span) => span.endMs)), startMs + WARNING_VERIFY_MAX_SPAN_MS);
    return { startMs, endMs };
}

/** In-effect polygons as map features, coloured like the live NWS alerts. */
export function warningReplayFeatures(warnings: readonly StormBasedWarning[]): GeoJSON.FeatureCollection<GeoJSON.MultiPolygon> {
    return {
        type: 'FeatureCollection',
        features: warnings.map((warning) => {
            const name = warningEventName(warning);
            const colors = getEventColors(name, 'Unknown');
            return {
                type: 'Feature',
                geometry: { type: 'MultiPolygon', coordinates: warning.coordinates },
                properties: { id: warning.id, fill: colors.dot, border: colors.border, weight: getAlertBorderWeight(name, false) },
            };
        }),
    };
}

/** `Nov 30, 18:20 UTC to 19:15 UTC`; the end keeps its date when it falls on another UTC day. */
export function warningTimesText(startMs: number, endMs: number): string {
    const sameDay = new Date(startMs).toISOString().slice(0, 10) === new Date(endMs).toISOString().slice(0, 10);
    const end = sameDay ? `${new Date(endMs).toISOString().slice(11, 16)} UTC` : formatDateUTC(endMs);
    return `${formatDateUTC(startMs)} to ${end}`;
}

function verificationText(warning: StormBasedWarning, verification: ReplayVerification): { headline: string | null; detail: string | null } {
    if (!VERIFYING_KINDS[warning.phenomena]) return { headline: null, detail: 'This kind of warning is not verified against storm reports.' };
    if (verification.status === 'pending') return { headline: null, detail: 'Checking storm reports…' };
    const result = verification.status === 'done' ? verification.result : null;
    if (!result) return { headline: null, detail: 'Storm reports could not be loaded to verify this warning.' };
    if (!result.verified) return { headline: 'Not verified', detail: 'No severe report inside the polygon while it was in effect.' };
    const count = result.reports.length === 1 ? '1 report' : `${result.reports.length} reports`;
    const lead = result.leadMinutes === null ? '' : `Lead time ${Math.round(result.leadMinutes)} min · `;
    return { headline: 'Verified', detail: `${lead}${count} inside the polygon while it was in effect.` };
}

/** What a replayed warning's popup shows: event, office and times, then whether this polygon verified and its lead time. */
export function warningPopupContent(warning: StormBasedWarning, verification: ReplayVerification) {
    const name = warningEventName(warning);
    const span = warningSpan(warning);
    const flags = [warning.isEmergency ? 'Emergency' : null, warning.isPds ? 'Particularly dangerous situation' : null].filter(Boolean);
    const { headline, detail } = verificationText(warning, verification);
    const result = verification.status === 'done' && verification.result?.verified ? verification.result : null;
    return {
        color: getEventColors(name, 'Unknown').border,
        title: flags.length ? `${name} · ${flags.join(' · ')}` : name,
        subtitle: [`NWS ${warning.wfo}`, span ? warningTimesText(span.startMs, span.endMs) : null].filter(Boolean).join(', '),
        magnitude: headline,
        remark: detail,
        detection: warning.tags?.tornado ?? null,
        leadMinutes: result?.leadMinutes ?? null,
        reportCount: result?.reports.length ?? null,
    };
}

function warningIcon(phenomena: string): PopupIconName {
    if (phenomena === 'TO') return 'tornado';
    if (phenomena === 'SV') return 'zap';
    if (phenomena === 'FF') return 'drop';
    return 'warn';
}

export function warningPopupHtml(warning: StormBasedWarning, verification: ReplayVerification): string {
    const content = warningPopupContent(warning, verification);
    const detection = content.detection ? reportTitleCase(content.detection) : null;
    const chips = [
        detection ? `<span class="ew-pop__chip">${escapeHtml(detection)}</span>` : '',
        content.magnitude === 'Verified' ? `<span class="ew-pop__chip" data-tone="accent">${popupIconSvg('check')}Verified</span>` : '',
        content.magnitude === 'Not verified' ? '<span class="ew-pop__chip">Not verified</span>' : '',
    ].join('');
    const readings = content.reportCount === null ? '' : popReadings([
        ...(content.leadMinutes === null ? [] : [{ label: 'Lead time', value: String(Math.round(content.leadMinutes)), unit: 'min' }]),
        { label: 'Reports inside', value: String(content.reportCount) },
    ]);
    return popCard(
        popHeader({ icon: warningIcon(warning.phenomena), tone: content.color, title: content.title, subtitle: content.subtitle })
        + (chips ? `<div class="ew-pop__chips">${chips}</div>` : '')
        + (readings || (content.remark ? popText(content.remark) : '')),
        { size: 'mdw', edge: content.color },
    );
}
