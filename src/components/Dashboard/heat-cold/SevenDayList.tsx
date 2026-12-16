import { formatDegrees, type DaySummary, type Unit } from './heatCold';
import styles from './heatCold.module.css';

export function SevenDayList({ days, unit }: { days: DaySummary[]; unit: Unit }) {
  return <section className={styles.panel} aria-labelledby="week-title">
    <h2 id="week-title" className={styles.heading}>Next 7 days</h2>
    <ol className={styles.days}>
      {days.map(day => <li key={day.key} className={styles.day}>
        <span className={styles.dayName}>{day.label}{day.partial && <small className={styles.partial}> (rest of day)</small>}</span>
        <span className={styles.dayRisk}>
          <span className={`${styles.swatch} ${styles.tone}`} data-season={day.season ?? undefined} data-level={day.level} aria-hidden="true" />
          {day.level}
        </span>
        <span className={styles.dayRange}>
          <span className={styles.srOnly}>High {formatDegrees(day.highFeels, unit)}, low {formatDegrees(day.lowFeels, unit)} feels like</span>
          <span aria-hidden="true">{formatDegrees(day.highFeels, unit)} / {formatDegrees(day.lowFeels, unit)}</span>
        </span>
      </li>)}
    </ol>
  </section>;
}
