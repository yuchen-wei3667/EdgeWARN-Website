import type { CSSProperties } from 'react';
import { RIVER_STAGE_COLORS } from '@/components/Map/constants';
import { RIVER_CATEGORIES, RIVER_CATEGORY_LABELS, RIVER_TUBE_FLOOD, RIVER_TUBE_LEVELS, type RiverCategory } from '@/utils/rivers/riverStage';
import styles from './riverStageKey.module.css';

function Tube({ now, peak }: { now: RiverCategory; peak?: RiverCategory }) {
    return (
        <span
            className={styles.tube}
            aria-hidden="true"
            style={{
                '--rk-level': RIVER_TUBE_LEVELS[now], '--rk-water': RIVER_STAGE_COLORS[now], '--rk-flood': RIVER_TUBE_FLOOD,
                ...(peak ? { '--rk-peak': RIVER_TUBE_LEVELS[peak], '--rk-peak-water': RIVER_STAGE_COLORS[peak] } : {}),
            } as CSSProperties}
        >
            {peak && <i data-peak />}
            <i />
        </span>
    );
}

/** What the river gauges on the map mean: the fill is the water now, the paler column where the forecast takes it. */
export function RiverStageKey() {
    return (
        <div className={styles.key}>
            <ul className={styles.levels}>
                {RIVER_CATEGORIES.map((category) => <li key={category}><Tube now={category} />{RIVER_CATEGORY_LABELS[category]}</li>)}
                <li><Tube now="none" peak="moderate" />Forecast to rise</li>
            </ul>
            <p className={styles.note}>The tick marks flood stage. Gauges with no flooding appear as you zoom in. With a model on, move the timeline past now and the gauges fill to the level NWS forecasts by then.</p>
        </div>
    );
}
