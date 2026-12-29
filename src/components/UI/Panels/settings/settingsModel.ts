/**
 * What the map's Settings window holds: five sections you drill into, two pages a level further down, and every row
 * with the words search matches on. The window
 * (`useSettingsPanes.tsx`) renders these; this file has no React. The search and counts also serve /models' own list.
 */
import type { AppSettings } from '@/hooks/useSettings';
import { DEFAULT_SETTINGS } from '@/hooks/useSettings';
import { GOES_SATELLITE_NAMES } from '@/config/goes';
import type { DisplayUnits } from '@/utils/units/displayUnits';

export type SectionId = 'map' | 'alerts' | 'units' | 'view' | 'data';
type PageId = 'pal' | 'server';

type Kind =
    | 'toggle' | 'segment' | 'range'
    | 'chips' | 'location' | 'tone' | 'dismissed'
    | 'saveView' | 'opacities' | 'subpage' | 'colorTable' | 'rangeText'
    | 'cache' | 'tips' | 'keys' | 'servers';

export interface SegmentOption<V = unknown> {
    label: string;
    value: V;
}

export interface SettingItem {
    id: string;
    kind: Kind;
    label: string;
    description?: string;
    /** Extra words search matches on. */
    keywords: string;
    /** The stored keys this row writes, for "N changed" and the section's reset. */
    keys: readonly (keyof AppSettings)[];
    /** The control spans the row under its label. */
    wide?: boolean;
    /** Needs a mouse or keyboard; left out on phones. */
    desktopOnly?: boolean;
    /** toggle, segment, range: the key the control reads and writes. */
    setting?: keyof AppSettings;
    /** toggle: the stored values for on and off when they are not true and false. */
    onOff?: readonly [unknown, unknown];
    options?: readonly SegmentOption[];
    /** range */
    min?: number;
    max?: number;
    step?: number;
    unit?: string;
    /** subpage */
    page?: string;
    /** saveView: the key that is set to `saved` when the view (`setting`) is kept. */
    startup?: 'startupView' | 'modelsStartup';
    /** colorTable: the product whose table the row sets. */
    table?: ColorTableRow;
}

export interface ColorTableRow {
    source: 'nexrad' | 'mrms';
    product: string;
}

export interface Section {
    id: string;
    name: string;
    /** A line under the rows. */
    note?: string;
    items: readonly SettingItem[];
}

export interface Page {
    id: string;
    name: string;
    parent: string;
    items: readonly SettingItem[];
}

export const toggle = (id: string, setting: keyof AppSettings, label: string, description: string | undefined, keywords: string, extra: Partial<SettingItem> = {}): SettingItem =>
    ({ id, kind: 'toggle', setting, label, description, keywords, keys: [setting], ...extra });

export const segment = (id: string, setting: keyof AppSettings, label: string, options: readonly SegmentOption[], keywords: string, extra: Partial<SettingItem> = {}): SettingItem =>
    ({ id, kind: 'segment', setting, label, options, keywords, keys: [setting], ...extra });

const same = <V extends string>(...values: V[]): SegmentOption<V>[] => values.map((value) => ({ label: value, value }));

export const SECTIONS: readonly Section[] = [
    {
        id: 'map',
        name: 'Map and playback',
        items: [
            segment('speed', 'playbackSpeed', 'Loop speed', [
                { label: '0.5×', value: 2000 }, { label: '1×', value: 1000 }, { label: '2×', value: 500 }, { label: '4×', value: 250 },
            ], 'playback animation frames fast slow'),
            toggle('latest', 'autoSnapToLatest', 'Jump to newest frame', 'When new radar arrives', 'auto snap latest live'),
            toggle('hover', 'showTooltip', 'Hover readout', 'Values under the cursor', 'tooltip cursor dbz value', { desktopOnly: true }),
            toggle('flash', 'warningFlash', 'Flash warning outlines', 'Pulses once, then holds the outline', 'blink pulse border polygon'),
            toggle('storm', 'showStormCast', 'StormProb forecasts', 'Cell paths and probabilities', 'stormcast tracks cells nowcast'),
            segment('stations', 'stationLabel', 'METAR labels', [
                { label: 'Temp', value: 'temp' }, { label: 'Dew', value: 'dew' }, { label: 'Wind', value: 'wind' }, { label: 'All', value: 'all' },
            ], 'metar observations dew point station plots', { wide: true }),
            toggle('quality', 'mapRenderQuality', 'Sharper map', 'Full display resolution, uses more battery', 'render quality retina hidpi performance', { onOff: ['native', 'performance'] }),
            segment('motion', 'motion', 'Motion', [
                { label: 'System', value: 'system' }, { label: 'Reduce', value: 'reduce' }, { label: 'Full', value: 'full' },
            ], 'animation reduced accessibility', { wide: true }),
            { id: 'dim', kind: 'range', setting: 'forecastRadarDim', label: 'Dim radar under model forecasts', unit: '%', min: 0, max: 100, step: 5, wide: true, keywords: 'forecast radar opacity fade', keys: ['forecastRadarDim'] },
        ],
    },
    {
        id: 'alerts',
        name: 'Alerts',
        items: [
            toggle('locAlerts', 'enableLocationAlerts', 'Alerts at my location', undefined, 'notify warning here gps'),
            { id: 'where', kind: 'location', label: 'My location', keywords: 'place home gps address', keys: [] },
            segment('check', 'locationPollMs', 'Check my location every', [
                { label: '30 s', value: 30_000 }, { label: '1 min', value: 60_000 }, { label: '5 min', value: 300_000 },
            ], 'poll interval refresh', { wide: true }),
            segment('severity', 'minimumAlertSeverity', 'Alert me from', same('Minor', 'Moderate', 'Severe', 'Extreme'), 'minimum severity level', { wide: true }),
            toggle('sound', 'enableAlertSounds', 'Alert sounds', undefined, 'audio mute noise'),
            { id: 'tone', kind: 'tone', setting: 'alertTone', label: 'Tone for tornado, severe and flash flood', wide: true, keywords: 'siren alarm eas chime sound ringtone', keys: ['alertTone'], options: [
                { label: 'Alarm', value: 'alarm' }, { label: 'EAS', value: 'eas' }, { label: 'Chime', value: 'chime' },
            ] },
            { id: 'volume', kind: 'range', setting: 'alertVolume', label: 'Volume', unit: '%', min: 0, max: 100, step: 5, wide: true, keywords: 'loud quiet sound', keys: ['alertVolume'] },
            { id: 'filters', kind: 'chips', setting: 'mapAlertSeverities', label: 'Warnings drawn on the map', wide: true, keywords: 'severity extreme severe moderate minor unknown polygons show hide', keys: ['mapAlertSeverities'] },
            { id: 'dismissed', kind: 'dismissed', label: 'Dismissed alerts', keywords: 'hidden restore', keys: [] },
        ],
    },
    {
        id: 'units',
        name: 'Units and time',
        items: [
            segment('temp', 'tempUnit', 'Temperature', [{ label: '°F', value: 'F' }, { label: '°C', value: 'C' }], 'celsius fahrenheit degrees'),
            segment('wind', 'windSpeedUnit', 'Wind', [{ label: 'mph', value: 'mph' }, { label: 'kt', value: 'kts' }, { label: 'km/h', value: 'km/h' }], 'knots speed gust'),
            segment('dist', 'distanceUnit', 'Distance', same('mi', 'nm', 'km'), 'miles kilometres nautical range'),
            segment('height', 'heightUnit', 'Heights', same('ft', 'kft', 'm'), 'feet metres tops altitude beam'),
            segment('hail', 'hailUnit', 'Hail size', same('in', 'mm'), 'mesh inches'),
            segment('pressure', 'pressureUnit', 'Pressure', same('inHg', 'mb'), 'millibars hectopascals hpa'),
            segment('precip', 'precipUnit', 'Rain and snow', same('in', 'mm'), 'precipitation rainfall snowfall'),
            segment('time', 'timeZone', 'Times', [{ label: 'Local', value: 'local' }, { label: 'UTC', value: 'utc' }], 'timezone zulu utc local'),
            segment('clock', 'clockFormat', 'Clock', [{ label: '12 h', value: '12h' }, { label: '24 h', value: '24h' }], 'am pm hour format'),
        ],
    },
    {
        id: 'view',
        name: 'Layers and colours',
        items: [
            segment('startup', 'startupView', 'Open the map with', [
                { label: 'Last session', value: 'last' }, { label: 'My view', value: 'saved' }, { label: 'Default', value: 'default' },
            ], 'startup launch home', { wide: true }),
            { id: 'save', kind: 'saveView', setting: 'savedView', startup: 'startupView', label: 'My view', description: 'Layers, zoom and place', keywords: 'bookmark home position', keys: ['savedView'] },
            { id: 'ops', kind: 'opacities', label: 'Default opacity', wide: true, keywords: 'transparency fade layers', keys: ['layerOpacity'] },
            segment('satellite', 'goesSatellite', 'Satellite', [
                { label: GOES_SATELLITE_NAMES.east, value: 'east' }, { label: GOES_SATELLITE_NAMES.west, value: 'west' },
            ], 'goes pacific western pacus', { wide: true }),
            segment('sector', 'goesSector', 'Satellite sector', [
                { label: 'CONUS', value: 'C' }, { label: 'Meso 1', value: 'M1' }, { label: 'Meso 2', value: 'M2' },
            ], 'goes satellite mesoscale', { wide: true }),
            { id: 'hideBelow', kind: 'range', setting: 'volumeHideBelowDbz', label: '3D volume: hide echoes below', unit: ' dBZ', min: 0, max: 40, step: 1, wide: true, keywords: 'volume threshold dbz', keys: ['volumeHideBelowDbz'] },
            segment('stretch', 'volumeHeightStretch', '3D volume height stretch', [{ label: '1×', value: 1 }, { label: '2×', value: 2 }, { label: '3×', value: 3 }], 'vertical exaggeration volume'),
            { id: 'pal', kind: 'subpage', page: 'pal', label: 'Colour tables', keywords: 'palette pal grlevelx colours colormap', keys: [] },
        ],
    },
    {
        id: 'data',
        name: 'Data and storage',
        items: [
            { id: 'server', kind: 'subpage', page: 'server', label: 'Data server', keywords: 'endpoint mirror backend api connection', keys: [] },
            { id: 'cache', kind: 'cache', label: 'Cached data', description: 'Model runs, radar tiles and alerts', keywords: 'storage clear space offline', keys: [] },
            { id: 'tips', kind: 'tips', label: 'Tour and tips', description: 'Tips you closed come back', keywords: 'help onboarding hints', keys: [] },
            { id: 'keys', kind: 'keys', label: 'Keyboard shortcuts', description: 'Press ? on the map', desktopOnly: true, keywords: 'hotkeys keys', keys: [] },
        ],
    },
];

const table = (id: string, label: string, source: ColorTableRow['source'], product: string): SettingItem =>
    ({ id, kind: 'colorTable', label, wide: true, keywords: `colour table palette pal ${label}`, keys: [], table: { source, product } });

export const PAGES: Record<PageId, Page> = {
    pal: {
        id: 'pal',
        name: 'Colour tables',
        parent: 'view',
        items: [
            table('pal_ref', 'Reflectivity', 'nexrad', 'DBZH'),
            table('pal_vel', 'Velocity', 'nexrad', 'VRADH'),
            table('pal_cc', 'Correlation coefficient', 'nexrad', 'RHOHV'),
            table('pal_zdr', 'Differential reflectivity', 'nexrad', 'ZDR'),
            table('pal_et', 'Echo tops', 'mrms', 'EchoTop_18_00.50'),
            { id: 'range', kind: 'rangeText', label: 'Reflectivity range', keywords: 'dbz scale', keys: [] },
        ],
    },
    server: {
        id: 'server',
        name: 'Data server',
        parent: 'data',
        items: [{ id: 'servers', kind: 'servers', label: 'Servers', wide: true, keywords: 'endpoint mirror', keys: [] }],
    },
};

export const sectionOf = (id: string): Section => SECTIONS.find((section) => section.id === id)!;

/** A searchable row and where it lives. */
export interface SearchEntry {
    item: SettingItem;
    section: Section;
    page: Page | null;
}

export const searchIndex = (sections: readonly Section[]): SearchEntry[] =>
    sections.flatMap((section) => section.items.map((item) => ({ item, section, page: null })));

/** The map's searchable rows: every section's, and the colour tables a level down. */
export const MAP_INDEX: readonly SearchEntry[] = [
    ...searchIndex(SECTIONS),
    ...PAGES.pal.items.map((item) => ({ item, section: sectionOf(PAGES.pal.parent), page: PAGES.pal })),
];

/** The search words, lower case. */
export const searchTerms = (query: string): string[] => query.trim().toLowerCase().split(/\s+/).filter(Boolean);

/** Rows whose label, description, section, options or keywords hold every term. */
export function searchSettings(terms: readonly string[], phone: boolean, index: readonly SearchEntry[] = MAP_INDEX): SearchEntry[] {
    if (terms.length === 0) return [];
    return index.filter(({ item, section, page }) => {
        if (phone && item.desktopOnly) return false;
        const hay = [item.label, item.description, section.name, page?.name, ...(item.options ?? []).map((o) => o.label), item.keywords]
            .filter(Boolean).join(' ').toLowerCase();
        return terms.every((term) => hay.includes(term));
    });
}

/** Hits grouped under their section, or "Section › Page" for a page a level down. */
export function groupHits(hits: readonly SearchEntry[]): Array<{ label: string; hits: SearchEntry[] }> {
    const groups: Array<{ label: string; hits: SearchEntry[] }> = [];
    for (const hit of hits) {
        const label = hit.page ? `${hit.section.name} › ${hit.page.name}` : hit.section.name;
        let group = groups.find((g) => g.label === label);
        if (!group) groups.push(group = { label, hits: [] });
        group.hits.push(hit);
    }
    return groups;
}

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Rows in a section whose stored value differs from the default. */
export function changedCount(section: Section, settings: AppSettings): number {
    return section.items.filter((item) => item.keys.some((key) => !equal(settings[key], DEFAULT_SETTINGS[key]))).length;
}

export const sectionKeys = (section: Section): (keyof AppSettings)[] => section.items.flatMap((item) => [...item.keys]);

export type UnitPreset = 'US' | 'Metric' | 'Aviation';
export const UNIT_PRESETS: Record<UnitPreset, DisplayUnits> = {
    US: { tempUnit: 'F', windSpeedUnit: 'mph', distanceUnit: 'mi', heightUnit: 'ft', hailUnit: 'in', pressureUnit: 'inHg', precipUnit: 'in', timeZone: 'local', clockFormat: '12h' },
    Metric: { tempUnit: 'C', windSpeedUnit: 'km/h', distanceUnit: 'km', heightUnit: 'm', hailUnit: 'mm', pressureUnit: 'mb', precipUnit: 'mm', timeZone: 'local', clockFormat: '24h' },
    Aviation: { tempUnit: 'C', windSpeedUnit: 'kts', distanceUnit: 'nm', heightUnit: 'ft', hailUnit: 'in', pressureUnit: 'inHg', precipUnit: 'in', timeZone: 'utc', clockFormat: '24h' },
};

/** The preset the units match, or null for a mix. */
export function presetOf(settings: AppSettings): UnitPreset | null {
    return (Object.keys(UNIT_PRESETS) as UnitPreset[]).find((name) =>
        (Object.entries(UNIT_PRESETS[name]) as [keyof DisplayUnits, string][]).every(([key, value]) => settings[key] === value)) ?? null;
}

const optionLabel = (sectionId: SectionId, itemId: string, value: unknown): string =>
    sectionOf(sectionId).items.find((item) => item.id === itemId)?.options?.find((option) => option.value === value)?.label ?? String(value);

/** Facts the summaries need that are not settings. */
interface SummaryFacts {
    placeName: string | null;
    customTables: number;
    serverName: string;
    cacheMb: number | null;
}

/** The line under each section's name: what is set, in a few words. */
export function sectionSummary(id: SectionId, s: AppSettings, facts: SummaryFacts): string {
    switch (id) {
        case 'map': {
            const extras = [s.warningFlash && 'flash', s.showStormCast && 'StormProb', s.mapRenderQuality === 'native' && 'sharper'].filter(Boolean).join(', ');
            return `${optionLabel('map', 'speed', s.playbackSpeed)} loop, ${extras || 'extras off'}`;
        }
        case 'alerts':
            return s.enableLocationAlerts
                ? `On${facts.placeName ? ` at ${facts.placeName}` : ''}, ${s.minimumAlertSeverity.toLowerCase()} and up, ${s.enableAlertSounds ? `${optionLabel('alerts', 'tone', s.alertTone).toLowerCase()} at ${s.alertVolume}%` : 'silent'}`
                : 'Off';
        case 'units': {
            const preset = presetOf(s);
            const head = preset ?? `°${s.tempUnit}, ${optionLabel('units', 'wind', s.windSpeedUnit)}, ${s.distanceUnit}`;
            return `${head}, ${s.timeZone === 'utc' ? 'UTC' : 'local time'}`;
        }
        case 'view': {
            const opens = optionLabel('view', 'startup', s.startupView).toLowerCase();
            const c = facts.customTables;
            return `Opens with ${opens}${c ? `, ${c} custom colour table${c > 1 ? 's' : ''}` : ''}`;
        }
        case 'data':
            return `${facts.serverName}, ${facts.cacheMb === null ? 'cache size unknown' : facts.cacheMb > 0 ? `${facts.cacheMb} MB cached` : 'nothing cached'}`;
    }
}
