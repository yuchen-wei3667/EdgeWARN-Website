import { MapPin } from 'lucide-react';
import { ForecastAge } from '../ForecastAge';
import dashboardStyles from '../dashboard.module.css';
import widgetStyles from '../hourly-forecast/hourly-forecast.module.css';
import styles from './severe.module.css';

interface Props { place: string; updatedAt: string | null; errors: string[] }

export function SevereHeader({ place, updatedAt, errors }: Props) {
  return <header className={`${dashboardStyles.tenDayHeader} ${widgetStyles.header}`}>
    <div>
      <h1>Severe weather</h1>
      <p><span className={styles.place}><MapPin size={14} aria-hidden="true" />{place}</span></p>
    </div>
    <div className={widgetStyles.headerActions}>
      {updatedAt && <ForecastAge updatedAt={updatedAt} />}
    </div>
    {errors.length > 0 && <ul className={styles.errors}>{errors.map(error => <li key={error}>{error}</li>)}</ul>}
  </header>;
}