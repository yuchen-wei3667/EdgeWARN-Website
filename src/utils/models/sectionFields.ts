import { convertMetersPerSecond, dewpointFromRelativeHumidity, equivalentPotentialTemperature, mixingRatioHpa, thetaK, type WindSpeedUnit } from '@edgewarn/web-utils/met';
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
    /** Wind toward east and north, m/s. */
    u: number;
    v: number;
    /** The same wind toward B along the line, and into the page across it (A on the left), m/s. */
    along: number;
    across: number;
    /** Upward motion, m/s. */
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

export type SectionFieldId = 'temperature' | 'theta_e' | 'theta' | 'relative_humidity' | 'dewpoint' | 'mixing_ratio' | 'wind_speed' | 'wind_along' | 'wind_across' | 'vertical_velocity';

export interface SectionField {
    id: SectionFieldId;
    label: string;
    /** The menu's heading it is listed under. */
    group: 'Temperature' | 'Moisture' | 'Motion';
    inputs: readonly SectionInput[];
    value: (air: SectionAir) => number;
    scale: (units: SectionUnits) => SectionScale;
    /** Glyphs over the bands: which way the wind blows, or whether the air rises or sinks. */
    overlay?: 'barbs' | 'arrows';
    /** What a positive and a negative value mean, for the readout to say in place of a sign. */
    ways?: readonly [positive: string, negative: string];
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

const dewpointScale = ({ tempUnit }: SectionUnits): SectionScale => ({
    unit: tempLabel({ tempUnit }), decimals: 0, toDisplay: (celsius) => convertCelsius(celsius, { tempUnit }), colors: SECTION_PALETTES.moisture,
    edges: tempUnit === 'C' ? every(5, -35, 25) : every(10, -40, 80), isLined: true, isMajor: multipleOf(tempUnit === 'C' ? 10 : 20), isSmoothed: true,
});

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
/** One side of a wind that has two, for the parts along and across the line. */
const PART_EDGES: Record<WindSpeedUnit, { edges: readonly number[]; major: readonly number[] }> = {
    kts: { edges: [10, 20, 30, 50, 70, 100], major: [20, 50, 100] },
    mph: { edges: [10, 20, 40, 60, 80, 120], major: [20, 60, 120] },
    'km/h': { edges: [20, 40, 60, 100, 140, 200], major: [40, 100, 200] },
};
const inWindUnit = ({ windSpeedUnit }: SectionUnits) => ({ unit: windLabel(windSpeedUnit), decimals: 0, toDisplay: (ms: number) => convertMetersPerSecond(ms, windSpeedUnit) });

const windPartScale = (units: SectionUnits): SectionScale => ({
    ...inWindUnit(units), edges: mirrored(PART_EDGES[units.windSpeedUnit].edges), colors: SECTION_PALETTES.windPart,
    isLined: true, isMajor: (edge) => PART_EDGES[units.windSpeedUnit].major.includes(Math.abs(edge)), isSmoothed: true,
});

/** In menu order, group by group. */
export const SECTION_FIELDS: readonly SectionField[] = [
    { id: 'temperature', group: 'Temperature', label: 'Temperature', inputs: ['temperature'], value: ({ t }) => t, scale: temperatureScale },
    { id: 'theta_e', group: 'Temperature', label: 'Theta-E', inputs: ['temperature', 'humidity'], value: (air) => equivalentPotentialTemperature(air.p, air.t, dewpointOf(air)), scale: potentialScale },
    { id: 'theta', group: 'Temperature', label: 'Theta', inputs: ['temperature'], value: ({ p, t }) => thetaK(p, t), scale: potentialScale },
    {
        id: 'relative_humidity', group: 'Moisture', label: 'Humidity', inputs: ['humidity'], value: ({ rh }) => rh,
        scale: () => ({
            unit: '%', decimals: 0, toDisplay: (v) => v, edges: every(10, 10, 90), colors: SECTION_PALETTES.humidity,
            isLined: true, isMajor: (edge) => edge === 50 || edge === 70 || edge === 90, isSmoothed: true,
        }),
    },
    { id: 'dewpoint', group: 'Moisture', label: 'Dewpoint', inputs: ['temperature', 'humidity'], value: dewpointOf, scale: dewpointScale },
    {
        id: 'mixing_ratio', group: 'Moisture', label: 'Mixing ratio', inputs: ['temperature', 'humidity'], value: (air) => mixingRatioHpa(air.p, dewpointOf(air)),
        scale: () => ({
            unit: 'g/kg', decimals: 1, toDisplay: (v) => v, edges: [0.5, 1, 2, 3, 4, 6, 8, 10, 12, 14, 16, 18, 20], colors: SECTION_PALETTES.moisture,
            isLined: true, isMajor: (edge) => [1, 4, 8, 12, 16, 20].includes(edge), isSmoothed: true,
        }),
    },
    {
        id: 'wind_speed', group: 'Motion', label: 'Wind', inputs: ['wind'], overlay: 'barbs', value: ({ u, v }) => Math.hypot(u, v),
        scale: (units) => ({
            ...inWindUnit(units), edges: WIND_EDGES[units.windSpeedUnit], colors: SECTION_PALETTES.wind,
            isLined: true, isMajor: multipleOf(units.windSpeedUnit === 'km/h' ? 40 : 20), isSmoothed: true,
        }),
    },
    { id: 'wind_along', group: 'Motion', label: 'Wind along the line', inputs: ['wind'], overlay: 'barbs', value: ({ along }) => along, scale: windPartScale, ways: ['toward B', 'toward A'] },
    { id: 'wind_across', group: 'Motion', label: 'Wind across the line', inputs: ['wind'], overlay: 'barbs', value: ({ across }) => across, scale: windPartScale, ways: ['into the page', 'out of the page'] },
    {
        id: 'vertical_velocity', group: 'Motion', label: 'Vertical motion', inputs: ['vertical'], overlay: 'arrows', value: ({ w }) => w, ways: ['up', 'down'],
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
