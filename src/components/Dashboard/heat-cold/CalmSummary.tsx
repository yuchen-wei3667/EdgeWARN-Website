import styles from './heatCold.module.css';

export function CalmSummary({ message }: { message: string }) {
  return <p className={styles.calm} role="status">{message}</p>;
}
