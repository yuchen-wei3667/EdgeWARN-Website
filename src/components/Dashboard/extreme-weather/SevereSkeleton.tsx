import styles from './severe.module.css';

const ROWS = 3;

/** Stand-in while the SPC and WPC outlooks load. `sign` is false when an alert sign is already showing. */
export function SevereSkeleton({ sign = true }: { sign?: boolean }) {
  return <div className={styles.skeleton} role="status" aria-label="Loading severe weather outlooks">
    {sign && <span className={styles.skeletonSign} />}
    {Array.from({ length: ROWS }, (_, index) => <span key={index} className={styles.skeletonRow} />)}
  </div>;
}

/** Route-level fallback: carries the page wrapper so the tokens apply. */
export function SeverePageFallback() {
  return <div className={styles.page}><SevereSkeleton /></div>;
}
