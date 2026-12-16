import type { CSSProperties } from 'react';
import { WeatherIcon } from '@/components/Forecast/forecast-utils';
import { WeatherAtmosphere, weatherAtmosphereHost } from '@/components/Forecast/WeatherAtmosphere';
import type { DisplayUnits } from '@/components/Forecast/daily-details/units';
import { hourlyTimeLabel } from '../utils/hourlyDisplay';
import { HOURLY_WIDGETS } from './widgets';
import type { HourlyWidgetId, HourlyWidgetRow } from './types';
import styles from './hourly-forecast.module.css';

export function HourlyForecastRow({ row, widgets, units, accent, alert }: { row: HourlyWidgetRow; widgets: HourlyWidgetId[]; units: DisplayUnits; accent: string | null; alert?: string }) {
  const { hour } = row;
  return <article className={`${styles.row} ${hour.isNow ? styles.now : ''} ${weatherAtmosphereHost}`}
    data-empty={widgets.length === 0 || undefined}
    style={{ '--configured-slots': widgets.length, ...(accent ? { boxShadow: `inset 4px 0 0 ${accent}, 0 14px 34px rgba(0,0,0,.14)` } : {}) } as CSSProperties}
    title={alert ? `Active alert: ${alert}` : undefined}>
    <WeatherAtmosphere category={hour.category} seed={`hourly-${hour.time}`} windSpeedMph={hour.windSpeedMph} windDirectionDegrees={hour.windDirectionDegrees} />
    <time className={styles.time} dateTime={hour.time}>{hourlyTimeLabel(hour)}</time>
    <span className={styles.condition} role="img" aria-label={hour.shortForecast || 'Weather condition unavailable'}><span aria-hidden="true"><WeatherIcon category={hour.category} size={42} /></span></span>
    {widgets.map((id, index) => {
      const definition = HOURLY_WIDGETS[id];
      const value = definition.format(row, units);
      return <div key={id} className={styles.slot} data-slot-index={index + 1} data-widget={id} role="img" aria-label={value.accessible} title={value.accessible}>
        <span className={styles.value} aria-hidden="true">{definition.render(row, value)}</span>
      </div>;
    })}
  </article>;
}
