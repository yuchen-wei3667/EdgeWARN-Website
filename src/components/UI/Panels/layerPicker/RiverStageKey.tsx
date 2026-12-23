import { RiverMark } from '@/components/Map/rivers/RiverMark';
import { RIVER_CATEGORIES, RIVER_CATEGORY_LABELS } from '@/utils/rivers/riverStage';
import styles from './riverStageKey.module.css';

/** What the river gauges on the map mean: solid is the level now, an outline where the forecast takes it. */
export function RiverStageKey() {
    return (
        <div className={styles.key}>
            <ul className={styles.levels}>
                {RIVER_CATEGORIES.map((category) => <li key={category}><RiverMark now={category} className={styles.mark} />{RIVER_CATEGORY_LABELS[category]}</li>)}
                <li><RiverMark now="none" peak="moderate" className={styles.mark} />Forecast to rise</li>
            </ul>
            <p className={styles.note}>The outline is a forecast, solid is the level now. Gauges with no flooding appear as you zoom in.</p>
        </div>
    );
}
