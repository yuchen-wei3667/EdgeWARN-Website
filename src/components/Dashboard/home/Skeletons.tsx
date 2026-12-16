import styles from './home.module.css';

/**
 * Loading reserves the final layout on the card surfaces, so nothing jumps when data arrives. Static blocks, no
 * shimmer: they are seen on every visit and only hold space. One status line tells assistive tech what is loading.
 */
export function TodaySkeleton({ label }: { label: string }) {
  return <>
    <p className={styles.srOnly} role="status">{label}</p>
    <div aria-hidden="true">
      <span className={`${styles.skel} ${styles.skelPill}`} />
      <div className={styles.skelHero}>
        <span className={`${styles.skel} ${styles.skelLine} ${styles.skelPlace}`} />
        <span className={`${styles.skel} ${styles.skelTemp}`} />
        <span className={`${styles.skel} ${styles.skelLine} ${styles.skelLong}`} />
        <span className={`${styles.skel} ${styles.skelLine} ${styles.skelShort}`} />
      </div>
      <div className={`${styles.card} ${styles.skelHours}`} />
      <div className={styles.lower}>
        <div className={`${styles.card} ${styles.skelRadar}`} />
      </div>
    </div>
  </>;
}

/** A card of `rows` placeholder rows: the first Hourly rows, or the ten 10-Day rows. */
export function RowsSkeleton({ label, rows }: { label: string; rows: number }) {
  return <>
    <p className={styles.srOnly} role="status">{label}</p>
    <div className={`${styles.card} ${styles.skelRows}`} aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => <span key={index} className={styles.skelRow}><span className={`${styles.skel} ${styles.skelLine}`} /></span>)}
    </div>
  </>;
}
