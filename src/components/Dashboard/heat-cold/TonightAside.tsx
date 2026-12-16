import { formatTemp, isWarmNight, reliefText, RISK_COPY, stretchText, type Night, type Season, type Stretch, type Unit } from './heatCold';
import { hourLabel } from '../utils/timeLabels';
import styles from './heatCold.module.css';

interface Props { night: Night | null; stretch: Stretch | null; zone: string; unit: Unit; season: Season | null }

export function TonightAside({ night, stretch, zone, unit, season }: Props) {
  return <aside className={`${styles.aside} ${styles.panel}`} aria-labelledby="tonight-title">
    <h2 id="tonight-title" className={styles.heading}>Tonight</h2>
    {night?.lowAir != null && night.lowAirTime
      ? <p className={styles.tonightLow}>Low {formatTemp(night.lowAir, unit)} at {hourLabel(night.lowAirTime, zone)}.</p>
      : <p className={styles.tonightLow}>Overnight low unavailable.</p>}
    {season === 'heat' && night && <p>{reliefText(night.lowAir)}</p>}
    {season === 'cold' && night?.lowFeels != null && <p>Feels like {formatTemp(night.lowFeels, unit)} at the coldest.</p>}
    {season && (season === 'cold' || isWarmNight(night?.lowAir ?? null)) && <p>{RISK_COPY[season].night}</p>}
    {stretch && <p>{stretchText(stretch)}</p>}
  </aside>;
}
