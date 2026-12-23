import type { RiverCategory } from '@/utils/rivers/riverStage';
import { RIVER_MARK_BOX, riverMark } from './riverMarkPaths';

/** The map's river gauge mark on a page. `className` sets its size; the text beside it says what it means. */
export function RiverMark({ now, peak = null, className }: { now: RiverCategory | null; peak?: RiverCategory | null; className: string }) {
    const { paths, scale } = riverMark(now, peak);
    const span = RIVER_MARK_BOX / scale;
    const start = (RIVER_MARK_BOX - span) / 2;
    return (
        <svg className={className} viewBox={`${start} ${start} ${span} ${span}`} fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {paths.map((path, index) => <path key={index} {...path} />)}
        </svg>
    );
}
