/**
 * The river chart for a gauge's popup (styles in popup.css): the observed level, the official forecast dashed
 * after it, the flood categories as bands behind, and two uprights, one for now and one for the map's time.
 * `attachSeriesScrub` in popupSeries.ts reads points off it like any popup chart.
 */
import { RIVER_STAGE_COLORS } from '@/components/Map/constants';
import { escapeHtml } from '@/utils/helpers/html';
import { SERIES_VIEW_H, SERIES_VIEW_W } from '@/utils/helpers/series';
import type { Hydrograph, HydrographBand } from '@/utils/rivers/hydrograph';

const percent = (fraction: number): string => `${(fraction * 100).toFixed(2)}%`;

/** The nearest an end label may come to "Now" before it gives way, as a part of the width. */
const NOW_ROOM = 0.14;

interface PopupHydrograph {
    chart: Hydrograph;
    label: string;
    summary: string;
    start: string;
    end: string;
    description: string;
    bandLabel: (band: HydrographBand) => string;
}

export function popHydrograph({ chart, label, summary, start, end, description, bandLabel }: PopupHydrograph): string {
    const bands = chart.bands.map((band) => `<i class="ew-pop__band" style="--pp-c:${RIVER_STAGE_COLORS[band.category]};--pp-top:${percent(band.top)};--pp-bottom:${percent(1 - band.bottom)}">`
        + `${band.labelled ? `<span>${escapeHtml(bandLabel(band))}</span>` : ''}</i>`).join('');
    return '<div class="ew-pop__chart">'
        + `<div class="ew-pop__chart-head"><span>${escapeHtml(label)}</span><span data-pop-readout>${escapeHtml(summary)}</span></div>`
        + `<div class="ew-pop__plot" data-tall data-pop-scrub role="img" aria-label="${escapeHtml(description)}" style="--pp-now:${percent(chart.nowX)}">`
        + bands
        + `<svg viewBox="0 0 ${SERIES_VIEW_W} ${SERIES_VIEW_H}" preserveAspectRatio="none" aria-hidden="true">`
        + `<path class="ew-pop__area" d="${chart.observed.area}"/>`
        + `<path class="ew-pop__line" data-forecast d="${chart.forecast.line}"/><path class="ew-pop__line" d="${chart.observed.line}"/></svg>`
        + '<i class="ew-pop__now" aria-hidden="true"></i><i class="ew-pop__maptime" aria-hidden="true"></i>'
        + '<i class="ew-pop__cursor" aria-hidden="true"></i><i class="ew-pop__mark" aria-hidden="true"></i>'
        + '</div>'
        + `<div class="ew-pop__axis" data-now style="--pp-now:${percent(chart.nowX)}">`
        + `<span>${chart.nowX > NOW_ROOM ? escapeHtml(start) : ''}</span><span>Now</span><span>${chart.nowX < 1 - NOW_ROOM ? escapeHtml(end) : ''}</span></div>`
        + '</div>';
}

/** Move the map-time upright to `x` (0..1 from the left), or hide it when that is null. */
export function setHydrographMapTime(root: HTMLElement, x: number | null): void {
    const plot = root.querySelector<HTMLElement>('.ew-pop__plot[data-tall]');
    if (!plot) return;
    if (x === null) delete plot.dataset.maptime;
    else {
        plot.style.setProperty('--pp-maptime', percent(x));
        plot.dataset.maptime = '';
    }
}
