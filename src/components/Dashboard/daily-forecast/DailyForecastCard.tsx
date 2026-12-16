import { useId, type ReactNode } from 'react';
import { ChevronDown, Droplets } from 'lucide-react';
import { WeatherIcon } from '@/components/Forecast/forecast-utils';
import { WeatherAtmosphere, weatherAtmosphereHost } from '@/components/Forecast/WeatherAtmosphere';
import { fahrenheitLabel, convertWindLabel, type DisplayUnits } from '@/components/Forecast/daily-details/units';
import type { DailyRow } from '@/components/Forecast/types';
import { WindDirectionArrow } from '../WindDirectionArrow';
import { parseWindLabel } from '../utils/wind-arrow';
import styles from '../dashboard.module.css';

export function DailyForecastCard({ day, expanded, onToggle, minimum, maximum, units, children }: { day: DailyRow; expanded: boolean; onToggle: () => void; minimum: number; maximum: number; units: DisplayUnits; children: ReactNode }) {
  const id = useId();
  const wind = parseWindLabel(day.wind);
  const windLabel = convertWindLabel(day.wind, units);
  const compactWindLabel = windLabel
    .replace(/^[NSEW]{1,3}\s+/i, '')
    .replace(/^\d+–(?=\d)/, '')
    .replace(/(\d)\s+(mph|kts|km\/h)$/i, '$1$2');
  const range = Math.max(maximum - minimum, 1);
  const low = day.low ?? day.high ?? minimum, high = day.high ?? day.low ?? maximum;
  return <article className={`${styles.tenDayCard} ${styles.dailyForecastCard} ${weatherAtmosphereHost}`}>
    <WeatherAtmosphere category={day.category} seed={`daily-${day.key}`} windSpeedMph={wind.speedMph} windDirectionDegrees={wind.directionDegrees} />
    <div className={styles.dailyForecastVisual}>
    <button type="button" id={`${id}-header`} aria-expanded={expanded} aria-controls={`${id}-panel`} onClick={onToggle} className={styles.dailyForecastHeader}>
      <span className={`${styles.tenDayDate} ${styles.tenDayDateDay}`}><strong>{day.day}</strong><span>{day.date}</span></span>
      <WeatherIcon category={day.category} size={42} />
      <span className={styles.tenDayCondition}>{day.shortForecast || 'Forecast unavailable'}</span>
      <span className={styles.dailyForecastTemperatures}>
        <span className={styles.tenDayLow} aria-label={`Period low ${fahrenheitLabel(day.low, units)}${units.tempUnit}`}><span>{fahrenheitLabel(day.low, units)}</span></span>
        <span className={styles.tenDayRange} aria-hidden="true"><span style={{ left: `${(low - minimum) / range * 100}%`, width: `${Math.max((high - low) / range * 100 * .75, 5)}%` }} /></span>
        <span className={styles.tenDayHigh} aria-label={`Period high ${fahrenheitLabel(day.high, units)}${units.tempUnit}`}><strong>{fahrenheitLabel(day.high, units)}</strong></span>
      </span>
      <span className={styles.tenDayWind} aria-label={`Wind ${windLabel}`}><WindDirectionArrow {...wind} /><span className={styles.tenDayWindFull}>{windLabel}</span><span className={styles.tenDayWindCompact} aria-hidden="true">{compactWindLabel}</span></span>
      <span className={styles.dailyForecastEnd}>
        <span className={styles.tenDayPrecipitation} aria-label={day.precipitation == null ? 'Precipitation chance unavailable' : `Precipitation chance ${Math.round(day.precipitation)} percent`}><Droplets size={14} aria-hidden="true" /><span>{day.precipitation == null ? '—' : `${Math.round(day.precipitation)}%`}</span></span>
        <ChevronDown className={styles.forecastCardChevron} aria-hidden="true" />
      </span>
    </button>
    </div>
    <div id={`${id}-panel`} role="region" aria-labelledby={`${id}-header`} hidden={!expanded} className={styles.dailyForecastPanel}>{expanded ? children : null}</div>
  </article>;
}
