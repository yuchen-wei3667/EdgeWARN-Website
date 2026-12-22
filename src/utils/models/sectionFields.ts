import { convertMetersPerSecond, dewpointFromRelativeHumidity, equivalentPotentialTemperature, mixingRatioHpa, thetaK, type WindSpeedUnit } from '@edgewarn/web-utils/met';
import { createColormapTextureData, findColormapByKey } from '@edgewarn/web-utils/colormap';
import type { Colormap } from '../../types/index.ts';
import { convertCelsius, tempLabel, windLabel } from '../units/displayUnits.ts';

/**
 * What a cross section can show: the inputs each field is worked out from, its value at one sample, its colours, and
 * the round values, in the person's own units, that its lines and colour bar mark.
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

/** How a field is coloured and lined, in display units. */
export interface SectionScale {
    unit: string;
    /** The field's own value in display units. */
    toDisplay: (value: number) => number;
    decimals: number;
    /** The few values worth a labelled line, ascending; none for a field so patchy that lines would hide it. */
    lines: readonly number[];
    /** The colour bar's marks, ascending; the lines within its colours are among them. */
    ticks: readonly number[];
    /** The marks sit at even steps of the colours, whatever their values, instead of the colours running evenly with the value. */
    isStepped?: boolean;
    /** The one line drawn heaviest: freezing. */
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
    /**
     * The bundled colormap (`public/colormaps.json`) the models map draws this quantity with: what to add to its values
     * for the field's own units, or the range in those units it is stretched onto.
     */
    colormap: { name: string; offset?: number; range?: readonly [number, number] };
    /** Glyphs over the colours: which way the wind blows, or whether the air rises or sinks. */
    overlay?: 'barbs' | 'arrows';
    /** What a positive and a negative value mean, for the readout to say in place of a sign. */
    ways?: readonly [positive: string, negative: string];
}

/** Every `step` from `low` to `high`. */
const every = (step: number, low: number, high: number): number[] => Array.from({ length: Math.round((high - low) / step) + 1 }, (_, k) => low + k * step);
const mirrored = (values: readonly number[]): number[] => [...values.map((value) => -value).reverse(), ...values];

const KELVIN_TO_CELSIUS = -273.15;

/** The colours stop at -30 °C; the coldest line is past them, to give the one-coloured air above some shape. */
const temperatureScale = ({ tempUnit }: SectionUnits): SectionScale => ({
    unit: tempLabel({ tempUnit }), decimals: 0, toDisplay: (celsius) => convertCelsius(celsius, { tempUnit }), isSmoothed: true,
    ...(tempUnit === 'C'
        ? { ticks: every(10, -30, 40), lines: [-40, -20, 0, 20], strong: 0 }
        : { ticks: [-20, 0, 20, 32, ...every(20, 40, 100)], lines: [-40, 0, 32, 60], strong: 32 }),
});

/** Dry air has no dewpoint; the driest air a copy stores as 0% is taken as this humid, which moves its θe by well under 1 K. */
const DRIEST_RH = 1;
const dewpointOf = ({ t, rh }: SectionAir): number => dewpointFromRelativeHumidity(t, Math.max(DRIEST_RH, rh));

const dewpointScale = ({ tempUnit }: SectionUnits): SectionScale => ({
    unit: tempLabel({ tempUnit }), decimals: 0, toDisplay: (celsius) => convertCelsius(celsius, { tempUnit }), isSmoothed: true,
    ...(tempUnit === 'C'
        ? { ticks: every(10, -30, 30), lines: [-20, 0, 20] }
        : { ticks: every(20, -20, 80), lines: [0, 40, 60] }),
});

/** No lines above the troposphere, where θ and θe climb so fast that they would run together. */
const potentialScale = (): SectionScale => ({
    unit: 'K', decimals: 0, toDisplay: (v) => v, ticks: every(20, 260, 380), lines: [280, 300, 320, 340], isSmoothed: true,
});
const POTENTIAL_COLORMAP = { name: 'RAP_ThetaE_Surface' };

const WIND_MARKS: Record<WindSpeedUnit, { ticks: readonly number[]; lines: readonly number[] }> = {
    kts: { ticks: every(20, 0, 140), lines: [40, 80, 120] },
    mph: { ticks: every(20, 0, 160), lines: [40, 80, 120] },
    'km/h': { ticks: every(40, 0, 240), lines: [80, 160, 240] },
};
/** The parts along and across the line, which have two ways. */
const PART_MARKS: Record<WindSpeedUnit, { ticks: readonly number[]; lines: readonly number[] }> = {
    kts: { ticks: every(25, -100, 100), lines: [-100, -50, 50, 100] },
    mph: { ticks: every(25, -100, 100), lines: [-100, -50, 50, 100] },
    'km/h': { ticks: every(50, -150, 150), lines: [-150, -100, 100, 150] },
};
/** Just over 100 kt either way, m/s. */
const PART_COLORMAP = { name: 'Model_Difference', range: [-51.5, 51.5] } as const;
const inWindUnit = ({ windSpeedUnit }: SectionUnits) => ({ unit: windLabel(windSpeedUnit), decimals: 0, toDisplay: (ms: number) => convertMetersPerSecond(ms, windSpeedUnit) });

const windPartScale = (units: SectionUnits): SectionScale => ({ ...inWindUnit(units), ...PART_MARKS[units.windSpeedUnit], isSmoothed: true });

/**
 * In menu order, group by group. The map changes its temperature and wind scales with the level; a section shows every
 * level at once, so it takes the low-level temperature scale, with its sharp change at freezing, and the mid-level wind
 * scale.
 */
export const SECTION_FIELDS: readonly SectionField[] = [
    { id: 'temperature', group: 'Temperature', label: 'Temperature', inputs: ['temperature'], value: ({ t }) => t, scale: temperatureScale, colormap: { name: 'RAP_Temperature_LL', offset: KELVIN_TO_CELSIUS } },
    { id: 'theta_e', group: 'Temperature', label: 'Theta-E', inputs: ['temperature', 'humidity'], value: (air) => equivalentPotentialTemperature(air.p, air.t, dewpointOf(air)), scale: potentialScale, colormap: POTENTIAL_COLORMAP },
    { id: 'theta', group: 'Temperature', label: 'Potential temperature', inputs: ['temperature'], value: ({ p, t }) => thetaK(p, t), scale: potentialScale, colormap: POTENTIAL_COLORMAP },
    {
        id: 'relative_humidity', group: 'Moisture', label: 'Humidity', inputs: ['humidity'], value: ({ rh }) => rh, colormap: { name: 'RAP_RelativeHumidity' },
        scale: () => ({ unit: '%', decimals: 0, toDisplay: (v) => v, ticks: every(10, 0, 100), lines: [70, 90], isSmoothed: true }),
    },
    { id: 'dewpoint', group: 'Moisture', label: 'Dewpoint', inputs: ['temperature', 'humidity'], value: dewpointOf, scale: dewpointScale, colormap: { name: 'RAP_Dewpoint_2m', offset: KELVIN_TO_CELSIUS } },
    {
        // The map has no mixing ratio of its own: the dewpoint's colours, from dry to the most humid air there is.
        id: 'mixing_ratio', group: 'Moisture', label: 'Mixing ratio', inputs: ['temperature', 'humidity'], value: (air) => mixingRatioHpa(air.p, dewpointOf(air)), colormap: { name: 'RAP_Dewpoint_2m', range: [0, 24] },
        scale: () => ({ unit: 'g/kg', decimals: 1, toDisplay: (v) => v, ticks: every(2, 0, 24), lines: [4, 8, 12, 16], isSmoothed: true }),
    },
    {
        id: 'wind_speed', group: 'Motion', label: 'Wind', inputs: ['wind'], overlay: 'barbs', value: ({ u, v }) => Math.hypot(u, v), colormap: { name: 'RAP_Wind_ML' },
        scale: (units) => ({ ...inWindUnit(units), ...WIND_MARKS[units.windSpeedUnit], isSmoothed: true }),
    },
    { id: 'wind_along', group: 'Motion', label: 'Wind along the line', inputs: ['wind'], overlay: 'barbs', value: ({ along }) => along, scale: windPartScale, colormap: PART_COLORMAP, ways: ['toward B', 'toward A'] },
    { id: 'wind_across', group: 'Motion', label: 'Wind across the line', inputs: ['wind'], overlay: 'barbs', value: ({ across }) => across, scale: windPartScale, colormap: PART_COLORMAP, ways: ['into the page', 'out of the page'] },
    {
        id: 'vertical_velocity', group: 'Motion', label: 'Vertical motion', inputs: ['vertical'], overlay: 'arrows', value: ({ w }) => w, ways: ['up', 'down'], colormap: { name: 'Model_Advection' },
        // Stepped: a global model's broad ascent is a few cm/s, a storm in a 3 km model passes 5 m/s.
        scale: () => ({ unit: 'm/s', decimals: 2, toDisplay: (v) => v, ticks: mirrored([0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5]), isStepped: true, lines: [], isSmoothed: false }),
    },
];

export const sectionField = (id: SectionFieldId): SectionField => SECTION_FIELDS.find((f) => f.id === id)!;

/** Colours in a field's ramp: enough that no step between two shows. */
const RAMP_SIZE = 1024;
const GREY: Colormap = {
    name: 'Grey', description: 'Grey fallback', type: 'grey', units: '', interpolate: true,
    range: [0, 1], thresholds: [{ value: 0, rgb: [32, 32, 32] }, { value: 1, rgb: [240, 240, 240] }],
};

/** A field's colours, blended between the colormap's own as the map blends them. */
export interface SectionColors {
    /** RGBA bytes, lowest value first. */
    ramp: Uint8Array;
    /** Where a display value falls on the ramp: 0 at its start and 1 at its end, beyond them outside its range. */
    positionOf: (value: number) => number;
}

/** Where a value falls among uneven marks, 0 on the first and 1 on the last, in between by share of the way. */
export function steppedPosition(value: number, marks: readonly number[]): number {
    if (!Number.isFinite(value)) return Number.NaN;
    let k = 0;
    while (k < marks.length - 2 && value >= marks[k + 1]) k++;
    return (k + (value - marks[k]) / (marks[k + 1] - marks[k])) / (marks.length - 1);
}

/** The field's bundled colormap as a ramp over the scale; grey over the scale's marks when the catalog lacks it, as on the map. */
export function sectionColors({ colormap: { name, offset = 0, range } }: SectionField, scale: SectionScale, colormaps: readonly Colormap[]): SectionColors {
    const found = findColormapByKey([...colormaps], name), colormap = found ?? GREY;
    const { ticks } = scale;
    const ends = range ?? found?.range.map((value) => value + offset);
    const [low, high] = ends ? ends.map(scale.toDisplay) : [ticks[0], ticks[ticks.length - 1]];
    return {
        ramp: createColormapTextureData(colormap, colormap.range, RAMP_SIZE),
        positionOf: scale.isStepped ? (value) => steppedPosition(value, ticks) : (value) => (value - low) / (high - low),
    };
}
