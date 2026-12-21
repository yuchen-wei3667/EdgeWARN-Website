import { convertMetersPerSecond, type WindSpeedUnit } from '@edgewarn/web-utils/met';
import { convertCelsius, tempLabel, windLabel } from '../units/displayUnits.ts';

/**
 * What a cross section can show: the inputs each field is worked out from, its value at one sample, and the round
 * values, in the person's own units, that its contour lines sit on.
 */

export type SectionInput = 'temperature' | 'humidity' | 'wind' | 'vertical';

/** Open-Meteo's variable families for each input, in the order to try them (`<family>_<level>hPa`). */
export const SECTION_INPUTS: Record<SectionInput, readonly (readonly string[])[]> = {
    temperature: [['temperature']],
    humidity: [['relative_humidity']],
    wind: [['wind_u_component', 'wind_v_component'], ['wind_speed', 'wind_direction']],
    // Stored in m/s, positive up (NOAA's VVEL is Pa/s, positive down).
    vertical: [['vertical_velocity']],
};

/** The air at one sample and level. An input the field did not ask for is NaN. */
export interface SectionAir {
    /** hPa, °C and %. */
    p: number;
    t: number;
    rh: number;
    /** Wind toward east and north, and upward motion, m/s. */
    u: number;
    v: number;
    w: number;
}

export interface SectionUnits { tempUnit: 'C' | 'F'; windSpeedUnit: WindSpeedUnit }

/** The values a field's lines and labels use, in display units. */
export interface SectionScale {
    unit: string;
    /** The field's own value in display units. */
    toDisplay: (value: number) => number;
    decimals: number;
    /** Ascending, in display units: a line on each. */
    edges: readonly number[];
    /** Edges drawn heavier and labelled. */
    isMajor: (edge: number) => boolean;
}

export type SectionFieldId = 'temperature' | 'relative_humidity' | 'wind_speed' | 'vertical_velocity';

export interface SectionField {
    id: SectionFieldId;
    label: string;
    inputs: readonly SectionInput[];
    /** The colormap (by key in the bundled set), in the units `value` gives. */
    colormap: string;
    value: (air: SectionAir) => number;
    scale: (units: SectionUnits) => SectionScale;
}

const KELVIN = 273.15;
/** Every `step` from `low` to `high`. */
const every = (step: number, low: number, high: number): number[] => Array.from({ length: Math.round((high - low) / step) + 1 }, (_, k) => low + k * step);
const multipleOf = (step: number) => (edge: number): boolean => edge % step === 0;

/** Isotherms: 5 °C or 10 °F apart, on whole tens so freezing (0 °C) and 0 °F are among them. */
const temperatureScale = ({ tempUnit }: SectionUnits): SectionScale => ({
    unit: tempLabel({ tempUnit }), decimals: 0, toDisplay: (k) => convertCelsius(k - KELVIN, { tempUnit }),
    ...(tempUnit === 'C' ? { edges: every(5, -90, 50), isMajor: multipleOf(10) } : { edges: every(10, -130, 120), isMajor: multipleOf(20) }),
});

const windScale = ({ windSpeedUnit }: SectionUnits): SectionScale => {
    const step = windSpeedUnit === 'km/h' ? 20 : 10;
    return {
        unit: windLabel(windSpeedUnit), decimals: 0, toDisplay: (ms) => convertMetersPerSecond(ms, windSpeedUnit),
        edges: every(step, step, step * 20), isMajor: multipleOf(step * 2),
    };
};

/** Uneven on purpose: a global model's broad ascent is a few cm/s where a storm in a 3 km model passes 10 m/s. */
const VERTICAL_EDGES = [0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10];

export const SECTION_FIELDS: readonly SectionField[] = [
    { id: 'temperature', label: 'Temperature', inputs: ['temperature'], colormap: 'RAP_Temperature', value: ({ t }) => t + KELVIN, scale: temperatureScale },
    {
        id: 'relative_humidity', label: 'Humidity', inputs: ['humidity'], colormap: 'RAP_RelativeHumidity', value: ({ rh }) => rh,
        scale: () => ({ unit: '%', decimals: 0, toDisplay: (v) => v, edges: every(10, 10, 90), isMajor: (edge) => edge === 50 || edge === 70 || edge === 90 }),
    },
    { id: 'wind_speed', label: 'Wind', inputs: ['wind'], colormap: 'RAP_Wind_HL', value: ({ u, v }) => Math.hypot(u, v), scale: windScale },
    {
        id: 'vertical_velocity', label: 'Vertical motion', inputs: ['vertical'], colormap: 'Model_Advection', value: ({ w }) => w,
        scale: () => ({
            unit: 'm/s', decimals: 2, toDisplay: (v) => v,
            edges: [...VERTICAL_EDGES.map((v) => -v).reverse(), ...VERTICAL_EDGES], isMajor: (edge) => [0.1, 0.5, 2, 10].includes(Math.abs(edge)),
        }),
    },
];

export const sectionField = (id: SectionFieldId): SectionField => SECTION_FIELDS.find((f) => f.id === id)!;

/**
 * Where a display value falls among a scale's edges: `k` on edge `k`, in between by share of the band. Lines at whole
 * numbers of this are lines on the edges, however unevenly the edges are spaced.
 */
export function bandPosition(value: number, edges: readonly number[]): number {
    if (!Number.isFinite(value)) return Number.NaN;
    let k = 0;
    while (k < edges.length - 2 && value >= edges[k + 1]) k++;
    return k + (value - edges[k]) / (edges[k + 1] - edges[k]);
}
