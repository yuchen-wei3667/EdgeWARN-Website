/**
 * What the /models Settings panel holds: six sections, by the feature they change. Rows shared with the interactive
 * map (units, hover readout, render quality, motion) are the map's own rows, so both pages show and write one value.
 * No React here; `modelsCatalog.ts` adds the icons and `ViewerSettings.tsx` renders it.
 */
import type { AppSettings } from '@/hooks/useSettings';
import { EXPORT_IMAGE_FORMATS, EXPORT_LIMITS } from '../../../config/models/export.ts';
import { searchIndex, sectionOf, segment, toggle, type Section, type SettingItem } from '../../UI/Panels/settings/settingsModel.ts';

const shared = (sectionId: string, itemId: string, extra: Partial<SettingItem> = {}): SettingItem =>
    ({ ...sectionOf(sectionId).items.find((item) => item.id === itemId)!, ...extra });

export type ModelsSectionId = 'map' | 'lines' | 'points' | 'export' | 'units' | 'storage';

export const MODELS_SECTIONS: readonly (Section & { id: ModelsSectionId })[] = [
    {
        id: 'map',
        name: 'Map and playback',
        note: 'Hover readout, sharper map and motion also change the interactive map.',
        items: [
            { id: 'opacity', kind: 'range', setting: 'modelsOpacity', label: 'Field opacity', unit: '%', min: 10, max: 100, step: 5, wide: true, keywords: 'transparency fade fill colour layer', keys: ['modelsOpacity'] },
            segment('speed', 'modelsStepMs', 'Loop speed', [
                { label: '0.5×', value: 1400 }, { label: '1×', value: 700 }, { label: '2×', value: 350 }, { label: '4×', value: 175 },
            ], 'playback animation steps fast slow'),
            toggle('repeat', 'modelsRepeat', 'Repeat loop', 'Starts over after the last step', 'playback animation stop end'),
            segment('ahead', 'modelsPreload', 'Steps loaded ahead', [
                { label: '3', value: 3 }, { label: '6', value: 6 }, { label: '12', value: 12 },
            ], 'preload cache data smooth network', { description: 'More plays smoother, uses more data' }),
            shared('map', 'hover'),
            shared('map', 'quality'),
            shared('map', 'motion'),
        ],
    },
    {
        id: 'lines',
        name: 'Contours and wind',
        items: [
            toggle('isobars', 'modelsIsobars', 'Isobars on surface fields', 'With Highs and Lows', 'mslp pressure lines'),
            toggle('heights', 'modelsHeightContours', 'Height contours', 'On upper-air fields', 'gph geopotential dam 500 mb'),
            segment('weight', 'modelsContourWeight', 'Line weight', [
                { label: 'Thin', value: 'thin' }, { label: 'Normal', value: 'normal' }, { label: 'Bold', value: 'bold' },
            ], 'contour isobar thickness width'),
            toggle('labels', 'modelsContourLabels', 'Line labels', undefined, 'contour isobar values numbers'),
            segment('barbs', 'modelsWindSpacing', 'Barbs and streamlines', [
                { label: 'Sparse', value: 'sparse' }, { label: 'Normal', value: 'normal' }, { label: 'Dense', value: 'dense' },
            ], 'wind density spacing flow', { wide: true }),
        ],
    },
    {
        id: 'points',
        name: 'Meteogram and locations',
        items: [
            segment('range', 'modelsMeteogramRange', 'Meteograms open with', [
                { label: 'Next 48 hours', value: '48h' }, { label: 'Full run', value: 'full' },
            ], 'chart point range forecast', { wide: true }),
            segment('plume', 'modelsPlume', 'Ensemble meteograms show', [
                { label: 'Single forecast', value: 'off' }, { label: 'Spread band', value: 'band' },
            ], 'plume members mean deviation', { wide: true, description: 'The band reads two more fields at every step' }),
            toggle('pins', 'modelsPins', 'Location pins', 'Values at your saved locations', 'markers places map saved'),
        ],
    },
    {
        id: 'export',
        name: 'Export',
        note: 'New exports start with these. You can still change them in the studio.',
        items: [
            segment('format', 'modelsExportFormat', 'Image type', EXPORT_IMAGE_FORMATS.map(({ id, label }) => ({ label, value: id })), 'file png jpeg jpg webp picture'),
            segment('size', 'modelsExportSize', 'Shape', [
                { label: 'Landscape', value: 'landscape' }, { label: 'Portrait', value: 'portrait' }, { label: 'Story', value: 'story' }, { label: 'Square', value: 'square' },
            ], 'size resolution instagram video 1080', { wide: true }),
            segment('fps', 'modelsExportFps', 'Video frames per second', EXPORT_LIMITS.fpsChoices.map((value) => ({ label: String(value), value })), 'fps speed mp4 webm'),
        ],
    },
    {
        id: 'units',
        name: 'Units and time',
        note: 'Temperature, wind, distance and clock also change the interactive map.',
        items: [
            shared('units', 'temp'),
            shared('units', 'wind'),
            shared('units', 'dist', { description: 'Measuring tools' }),
            toggle('local', 'modelsLocalTime', 'Show local time', 'Beside UTC valid times', 'timezone zulu utc zone'),
            shared('units', 'clock', { description: 'For local time' }),
        ],
    },
    {
        id: 'storage',
        name: 'Startup and storage',
        items: [
            segment('startup', 'modelsStartup', 'Open Models with', [
                { label: 'Default', value: 'default' }, { label: 'Last session', value: 'last' }, { label: 'My view', value: 'saved' },
            ], 'startup launch home', { wide: true, description: 'A link always opens what it names' }),
            { id: 'save', kind: 'saveView', setting: 'modelsSavedView', startup: 'modelsStartup', label: 'My view', description: 'Model, field, layers and place, on the newest run', keywords: 'bookmark home position', keys: ['modelsSavedView'] },
            shared('data', 'cache'),
            shared('data', 'keys', { description: 'Press ? on this page' }),
        ],
    },
];

export const MODELS_INDEX = searchIndex(MODELS_SECTIONS);

/** What a segment row says for the stored value. */
function choice(s: AppSettings, sectionId: ModelsSectionId, itemId: string): string {
    const item = MODELS_SECTIONS.find((section) => section.id === sectionId)!.items.find((candidate) => candidate.id === itemId)!;
    return item.options!.find((option) => option.value === s[item.setting!])?.label ?? '';
}

/** The line under each section's name: what is set, in a few words. */
export function modelsSummary(id: ModelsSectionId, s: AppSettings, cacheMb: number | null): string {
    switch (id) {
        case 'map': return `${s.modelsOpacity}% opacity, ${choice(s, 'map', 'speed')} loop`;
        case 'lines': {
            const on = [s.modelsIsobars && 'isobars', s.modelsHeightContours && 'heights'].filter(Boolean).join(' and ') || 'automatic lines off';
            return `${on[0].toUpperCase()}${on.slice(1)}, ${choice(s, 'lines', 'weight').toLowerCase()} lines`;
        }
        case 'points': return `${choice(s, 'points', 'range')}, pins ${s.modelsPins ? 'on' : 'off'}`;
        case 'export': return `${choice(s, 'export', 'format')}, ${choice(s, 'export', 'size').toLowerCase()}, ${s.modelsExportFps} fps`;
        case 'units': return `°${s.tempUnit}, ${choice(s, 'units', 'wind')}, ${s.modelsLocalTime ? 'UTC and local time' : 'UTC'}`;
        case 'storage': return `Opens with ${choice(s, 'storage', 'startup').toLowerCase()}${cacheMb ? `, ${cacheMb} MB cached` : ''}`;
    }
}
