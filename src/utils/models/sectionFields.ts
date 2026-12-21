import { convertMetersPerSecond, dewpointFromRelativeHumidity, equivalentPotentialTemperature, type WindSpeedUnit } from '@edgewarn/web-utils/met';
import { SECTION_PALETTES } from '../../config/crossSection.ts';
import { convertCelsius, tempLabel, windLabel } from '../units/displayUnits.ts';

/**
 * What a cross section can show: the inputs each field is worked out from, its value at one sample, and the round
 * values, in the person's own units, where its colours change and its lines sit.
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

/** How a field is banded, in display units. */
export interface SectionScale {
    unit: string;
    /** The field's own value in display units. */
    toDisplay: (value: number) => number;
    decimals: number;
    /** Where one colour gives way to the next, ascending. */
    edges: readonly number[];
    /** One more than there are edges; the first and last are open-ended. */
    colors: readonly string[];
    /** Whether lines are drawn on the edges: not for a field so patchy that they would hide it. */
    isLined: boolean;
    /** Edges whose lines are heavier and labelled, and that the colour bar labels first. */
    isMajor: (edge: number) => boolean;
    /** The one edge drawn heaviest: freezing. */
    strong?: number;
    /** Whether rounding in the copy is smoothed out along the line; not for storm-sized features a cell or two wide. */
    isSmoothed: boolean;
}

export type SectionFieldId = 'temperature' | 'theta_e' | 'relative_humidity' | 'wind_speed' | 'vertical_velocity';

export interface SectionField {
    id: SectionFieldId;
    label: string;
    inputs: readonly SectionInput[];
    value: (air: SectionAir) => number;
    scale: (units: SectionUnits) => SectionScale;
}

/** Every `step` from `low` to `high`. */
const every = (step: number, low: number, high: number): number[] => Array.from({ length: Math.round((high - low) / step) + 1 }, (_, k) => low + k * step);
const multipleOf = (step: number) => (edge: number): boolean => edge % step === 0;
const mirrored = (edges: readonly number[]): number[] => [...edges.map((edge) => -edge).reverse(), ...edges];

/** Isotherms 5 °C or 10 °F apart, with freezing its own edge in either unit so the palette turns green there. */
const temperatureScale = ({ tempUnit }: SectionUnits): SectionScale => ({
    unit: tempLabel({ tempUnit }), decimals: 0, toDisplay: (celsius) => convertCelsius(celsius, { tempUnit }),
    colors: SECTION_PALETTES.temperature, isLined: true, isSmoothed: true,
    ...(tempUnit === 'C'
        ? { edges: every(5, -65, 40), isMajor: multipleOf(10), strong: 0 }
        : { edges: [...every(10, -100, 20), 32, ...every(10, 40, 110)], isMajor: multipleOf(20), strong: 32 }),
});

/** Dry air has no dewpoint; the driest air a copy stores as 0% is taken as this humid, which moves its θe by well under 1 K. */
const DRIEST_RH = 1;
const dewpointOf = ({ t, rh }: SectionAir): number => dewpointFromRelativeHumidity(t, Math.max(DRIEST_RH, rh));

/** 5 K apart through the troposphere, then wider: above it θ and θe climb so fast that even lines would be solid. */
const potentialScale = (): SectionScale => ({
    unit: 'K', decimals: 0, toDisplay: (v) => v, edges: [...every(5, 270, 340), 350, 360, 380], colors: SECTION_PALETTES.potential,
    isLined: true, isMajor: multipleOf(20), isSmoothed: true,
});

/** Ten apart where most winds are, wider in the jet: every unit has as many bands, so they share the palette. */
const WIND_EDGES: Record<WindSpeedUnit, readonly number[]> = {
    kts: [...every(10, 10, 100), 120, 140, 160],
    mph: [...every(10, 10, 80), ...every(20, 100, 180)],
    'km/h': [...every(20, 20, 200), 240, 280, 320],
};
const inWindUnit = ({ windSpeedUnit }: SectionUnits) => ({ unit: windLabel(windSpeedUnit), decimals: 0, toDisplay: (ms: number) => convertMetersPerSecond(ms, windSpeedUnit) });

export const SECTION_FIELDS: readonly SectionField[] = [
    { id: 'temperature', label: 'Temperature', inputs: ['temperature'], value: ({ t }) => t, scale: temperatureScale },
    { id: 'theta_e', label: 'Theta-E', inputs: ['temperature', 'humidity'], value: (air) => equivalentPotentialTemperature(air.p, air.t, dewpointOf(air)), scale: potentialScale },
    {
        id: 'relative_humidity', label: 'Humidity', inputs: ['humidity'], value: ({ rh }) => rh,
        scale: () => ({
            unit: '%', decimals: 0, toDisplay: (v) => v, edges: every(10, 10, 90), colors: SECTION_PALETTES.humidity,
            isLined: true, isMajor: (edge) => edge === 50 || edge === 70 || edge === 90, isSmoothed: true,
        }),
    },
    {
        id: 'wind_speed', label: 'Wind', inputs: ['wind'], value: ({ u, v }) => Math.hypot(u, v),
        scale: (units) => ({
            ...inWindUnit(units), edges: WIND_EDGES[units.windSpeedUnit], colors: SECTION_PALETTES.wind,
            isLined: true, isMajor: multipleOf(units.windSpeedUnit === 'km/h' ? 40 : 20), isSmoothed: true,
        }),
    },
    {
        id: 'vertical_velocity', label: 'Vertical motion', inputs: ['vertical'], value: ({ w }) => w,
        scale: () => ({
            // Uneven on purpose: a global model's broad ascent is a few cm/s, a storm in a 3 km model passes 5 m/s.
            unit: 'm/s', decimals: 2, toDisplay: (v) => v, edges: mirrored([0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5]), colors: SECTION_PALETTES.vertical,
            isLined: false, isMajor: (edge) => [0.05, 0.2, 1, 5].includes(Math.abs(edge)), isSmoothed: false,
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
