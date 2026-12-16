import { hafsDatasetId, getDataset, intensityCategory } from '@edgewarn/web-utils/models';
import type { HafsModel } from '@edgewarn/web-utils/models';
import { pad2 } from '../../helpers/format.ts';

/** One track dot as the layer carries it. */
export interface StormDot {
    model: HafsModel;
    validMs: number;
    leadHours: number;
    lat: number;
    /** Degrees east, -180..180. */
    lon: number;
    windKt: number | null;
    pressureHpa: number | null;
}

const MISSING = '—';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const CATEGORY_NAMES = { td: 'Tropical depression', ts: 'Tropical storm', '1': 'Category 1 hurricane', '2': 'Category 2 hurricane', '3': 'Category 3 hurricane', '4': 'Category 4 hurricane', '5': 'Category 5 hurricane' } as const;

/** "Oct 29, 18:00Z" for a valid time. */
function validText(ms: number): string {
    const d = new Date(ms);
    return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}Z`;
}

/** "24.30°N 80.10°W": hemisphere letters, not signs. */
function positionText(lat: number, lon: number): string {
    return `${Math.abs(lat).toFixed(2)}°${lat < 0 ? 'S' : 'N'} ${Math.abs(lon).toFixed(2)}°${lon < 0 ? 'W' : 'E'}`;
}

/** The words a track-dot popup shows: a title, then label and value rows. A value the track file lacks reads as a dash. */
export function stormDotText(dot: StormDot): { title: string; rows: { label: string; value: string }[] } {
    const category = intensityCategory(dot.windKt);
    return {
        title: getDataset(hafsDatasetId(dot.model)).label,
        rows: [
            { label: 'Valid', value: validText(dot.validMs) },
            { label: 'Lead', value: `+${Math.round(dot.leadHours)} h` },
            { label: 'Position', value: positionText(dot.lat, dot.lon) },
            { label: 'Max wind', value: dot.windKt === null ? MISSING : `${Math.round(dot.windKt)} kt` },
            { label: 'Min pressure', value: dot.pressureHpa === null ? MISSING : `${Math.round(dot.pressureHpa)} hPa` },
            { label: 'Category', value: category === null ? MISSING : CATEGORY_NAMES[category] },
        ],
    };
}
