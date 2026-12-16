import { ArrowUp, Minus } from 'lucide-react';
import { windArrowRotation, windArrowSize } from './utils/wind-arrow';
import styles from './dashboard.module.css';

export function WindDirectionArrow({ directionDegrees, speedMph }: { directionDegrees: number | null; speedMph: number | null }) {
  const rotation = windArrowRotation(directionDegrees, speedMph);
  return <span className={styles.windArrow} aria-hidden="true">
    {rotation == null ? <Minus size={14} /> : <ArrowUp size={windArrowSize(speedMph)} style={{ transform: `rotate(${rotation}deg)` }} />}
  </span>;
}
