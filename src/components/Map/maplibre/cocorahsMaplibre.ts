import type { CoCoRaHSFeature } from '@/types';
import { formatDateUTC } from '@edgewarn/web-utils/time';
import { popCard, popHeader, popReadings, type PopupReading } from '../popups/popupHtml';
import { formatPrecipInches, type DisplayUnits } from '@/utils/units/displayUnits';

type CoCoRaHSAmountBin = 'zero' | 'light' | 'moderate' | 'heavy' | 'extreme';

export function getCoCoRaHSAmountBin(value: number | null): CoCoRaHSAmountBin {
    if (value === null || value <= 0) return 'zero';
    if (value < 0.5) return 'light';
    if (value < 1.5) return 'moderate';
    if (value < 3) return 'heavy';
    return 'extreme';
}

const MARKER_COLORS = {
    zero: '#94a3b8',
    light: '#38bdf8',
    moderate: '#22c55e',
    heavy: '#f59e0b',
    extreme: '#ef4444',
} as const;

/** Every colour a marker can take, so the layer can draw one sprite per colour up front. */
export const COCORAHS_MARKER_COLORS: readonly string[] = Object.values(MARKER_COLORS);

export function getCoCoRaHSMarkerColor(feature: CoCoRaHSFeature): string {
    return MARKER_COLORS[getCoCoRaHSAmountBin(feature.properties.precipitation24h)];
}

/** An amount in inches as Settings › Units › Rain and snow shows it; inches when not given. */
export function formatCoCoRaHSAmount(value: number | null, units: Pick<DisplayUnits, 'precipUnit'> = { precipUnit: 'in' }): string {
    if (value === null || !Number.isFinite(value)) return '--';
    if (value === 0) return formatPrecipInches(0, units);
    // A trace is "some, too little to measure": it has no amount, so it takes no unit.
    if (value > 0 && value < 0.01) return 'Trace';
    return formatPrecipInches(value, units);
}

/** "0.84 in" as a number and its unit; "Trace" and blanks read as words. */
function amountReading(label: string, value: number | null, units: Pick<DisplayUnits, 'precipUnit'>, small = false): PopupReading {
    if (value === null || !Number.isFinite(value)) return { label, value: 'N/R', small: true };
    const [number, unit] = formatCoCoRaHSAmount(value, units).split(' ');
    return { label, value: number, unit, small };
}

/**
 * Station, report time, 24-hour precipitation, then snow and depth side by side. Precipitation is
 * what colours the marker, so it is the one large number.
 */
export function buildCoCoRaHSPopupHtml(feature: CoCoRaHSFeature, units: Pick<DisplayUnits, 'precipUnit'> = { precipUnit: 'in' }): string {
    const { properties } = feature;
    return popCard(
        popHeader({
            icon: 'drop',
            tone: getCoCoRaHSMarkerColor(feature),
            title: properties.stationName || properties.stationId,
            subtitle: `Observed ${formatDateUTC(properties.valid)}`,
        })
        + popReadings([amountReading('24 h precip', properties.precipitation24h, units)])
        + popReadings([amountReading('New snow', properties.snow24h, units, true), amountReading('Snow depth', properties.snowDepth, units, true)], { ruled: true }),
    );
}

export function getCoCoRaHSFeatureSignature(feature: CoCoRaHSFeature): string {
    return [
        feature.id,
        feature.properties.valid,
        feature.properties.precipitation24h ?? 'null',
        feature.geometry.coordinates[0],
        feature.geometry.coordinates[1],
    ].join('|');
}

export function getCoCoRaHSSamplingCellSizePx(zoom: number): number {
    if (zoom < 4) return 18;
    if (zoom < 5) return 14;
    if (zoom < 6) return 10;
    if (zoom < 7) return 6;
    return 0;
}

export function getCoCoRaHSMarkerRadius(zoom: number): number {
    if (zoom < 6) return 3;
    if (zoom < 8) return 4;
    return 5;
}
