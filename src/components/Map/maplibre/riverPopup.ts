import { RIVER_STAGE_COLORS } from '@/components/Map/constants';
import { getSettings } from '@/hooks/useSettings';
import { riverGaugeUrl } from '@/utils/api/nwps';
import { buildHydrograph } from '@/utils/rivers/hydrograph';
import {
    categoryAt, forecastPeak, formatStage, gaugeName, impactAt, RIVER_CATEGORY_LABELS, riverHeadline, riverOutlook, stageAt, worstCategory,
    type RiverDetail, type RiverGauge,
} from '@/utils/rivers/riverStage';
import { formatClockTime, formatHourMark, formatWeekday, zoneLabel } from '@/utils/units/displayUnits';
import { popActionButton, popCard, popExternalLink, popFoot, popHeader, popReadings, popRow, popSource, popText, type PopupReading } from '../popups/popupHtml';
import { popHydrograph } from '../popups/popupHydrograph';
import { popSeriesLoading } from '../popups/popupSeries';

/** The footer button that moves the map's time to the crest. */
export const CREST_ACTION = 'river-crest';

/** Still loading, the gauge in full, or null when NOAA could not be reached. */
export type RiverDetailState = 'loading' | RiverDetail | null;

/** `Fri 7 AM`: forecasts step 6 hours, so minutes would claim too much. */
export const riverHour = (t: number): string => {
    const units = getSettings();
    return `${formatWeekday(t, units)} ${formatHourMark(t, units)}${units.clockFormat === '24h' ? ':00' : ''}`;
};

/** `Fri 7:15 AM EST`, for a reading. */
export const riverClock = (t: number): string => {
    const units = getSettings();
    return `${formatWeekday(t, units)} ${formatClockTime(t, units)} ${zoneLabel(t, units)}`;
};

const CHART_LABEL = 'Level and forecast';

function readings(gauge: RiverGauge, detail: RiverDetail | null, now: number): PopupReading[] {
    const latest = detail?.observed[detail.observed.length - 1]?.v ?? gauge.observed?.value;
    const peak = detail ? forecastPeak(detail.forecast, now)?.point : gauge.peak && { v: gauge.peak.value, t: gauge.peak.t };
    const units = detail?.units ?? gauge.units;
    const number = (value: number) => formatStage(value, units).replace(` ${units}`, '');
    const color = (value: number) => (detail ? RIVER_STAGE_COLORS[categoryAt(value, detail.thresholds)] : undefined);
    const items: PopupReading[] = [];
    if (latest !== undefined) items.push({ label: 'Now', value: number(latest), unit: units, dot: color(latest) });
    if (peak) items.push({ label: 'Forecast', value: number(peak.v), unit: units, dot: color(peak.v) });
    if (detail?.thresholds.minor !== undefined) items.push({ label: 'Flood stage', value: number(detail.thresholds.minor), unit: units });
    return items;
}

function chartHtml(gauge: RiverGauge, detail: RiverDetail, now: number): string {
    const chart = buildHydrograph(detail, now);
    if (!chart) return popSource('This gauge has not sent enough readings to draw.');
    const units = getSettings();
    return popHydrograph({
        chart,
        label: detail.forecast.length > 0 ? CHART_LABEL : 'Level, past 5 days',
        summary: `Times in ${zoneLabel(now, units)}`,
        start: formatWeekday(chart.scale.t0, units),
        end: formatWeekday(chart.scale.t1, units),
        description: `${gaugeName(gauge)}. ${riverOutlook(detail, now, riverHour)}`,
        bandLabel: (band) => (band.category === 'action' ? 'Action' : band.category === 'minor' ? `Flood stage ${formatStage(band.start, detail.units)}` : RIVER_CATEGORY_LABELS[band.category]),
    });
}

/** What floods at the level the water is at or headed for. */
function impactHtml(detail: RiverDetail, now: number): string {
    const latest = detail.observed[detail.observed.length - 1]?.v ?? -Infinity;
    const top = Math.max(latest, forecastPeak(detail.forecast, now)?.point.v ?? -Infinity);
    if (!Number.isFinite(top) || categoryAt(top, detail.thresholds) === 'none') return '';
    const impact = impactAt(detail.impacts, top);
    return impact ? popText(`At ${formatStage(impact.value, detail.units)}: ${impact.text}`, { clamp: true }) : '';
}

/**
 * River and place, the outlook in a sentence, now against the forecast high and flood stage, the chart, what
 * floods at that level, then the level at the map's time (filled in by the layer while it is not now).
 */
export function riverPopupHtml(gauge: RiverGauge, state: RiverDetailState, now: number, canShowCrest: boolean): string {
    const detail = state === 'loading' ? null : state;
    const observed = gauge.observed?.category ?? 'none';
    const peak = gauge.peak?.category ?? 'none';
    const issued = detail?.issuedAt ? `Forecast issued ${riverClock(detail.issuedAt)}${detail.center ? ` by the ${detail.center}` : ''}` : null;
    return popCard(
        popHeader({
            icon: 'waves',
            tone: RIVER_STAGE_COLORS[worstCategory(gauge)],
            title: riverHeadline(observed, peak),
            subtitle: [gaugeName(gauge), gauge.state].filter(Boolean).join(', '),
        })
        + popReadings(readings(gauge, detail, now))
        + (detail ? popText(riverOutlook(detail, now, riverHour)) : '')
        + (state === 'loading' ? popSeriesLoading(CHART_LABEL, 'plot-tall') : detail ? chartHtml(gauge, detail, now) : popSource('NOAA did not answer, so the chart is missing. Close this and press the gauge again to retry.'))
        + (detail ? `<div data-river-maptime hidden>${popRow('At the map time', '')}</div>${impactHtml(detail, now)}` : '')
        + (issued ? popSource(issued) : '')
        + popFoot((canShowCrest ? popActionButton('Set the map time to the forecast high', CREST_ACTION) : '') + popExternalLink('NWS gauge page', riverGaugeUrl(gauge.lid))),
        { size: 'xxl' },
    );
}

/** Write the level at the map's time into an open popup, or hide the row when the map is at now. */
export function setRiverMapTime(root: HTMLElement, detail: RiverDetail, t: number | null): void {
    const row = root.querySelector<HTMLElement>('[data-river-maptime]');
    if (!row) return;
    const value = t === null ? null : stageAt(detail, t);
    row.hidden = t === null || value === null;
    if (t === null || value === null) return;
    const [label, text] = row.querySelectorAll('span');
    label.textContent = `Map time, ${riverHour(t)}`;
    text.textContent = `${formatStage(value, detail.units)}, ${RIVER_CATEGORY_LABELS[categoryAt(value, detail.thresholds)].toLowerCase()}`;
}
