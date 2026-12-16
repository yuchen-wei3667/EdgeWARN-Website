import { Cloud, Droplets, Wind } from 'lucide-react';
import { WindDirectionArrow } from '../WindDirectionArrow';
import { windArrowRotation } from '../utils/wind-arrow';
import { widgetAvailable } from './data';
import { formatWidget, WIDGET_LABELS } from './format';
import styles from './hourly-forecast.module.css';
import { HOURLY_WIDGET_IDS, type HourlyWidgetDefinition, type HourlyWidgetId } from './types';

export const HOURLY_WIDGETS = Object.fromEntries(HOURLY_WIDGET_IDS.map(id => [id, {
  label: WIDGET_LABELS[id],
  available: row => widgetAvailable(id, row),
  format: (row, units) => formatWidget(id, row, units),
  render: (row, value) => value.missing ? '—' : <>
    {id === 'wind' && value.text !== 'Calm' && windArrowRotation(row.hour.windDirectionDegrees, row.hour.windSpeedMph) != null && <WindDirectionArrow directionDegrees={row.hour.windDirectionDegrees} speedMph={row.hour.windSpeedMph} />}
    {id === 'precipProbability' && <Droplets size={14} aria-hidden="true" />}
    {id === 'cloudCover' && <Cloud size={14} aria-hidden="true" />}
    {id === 'windGust' && <Wind size={14} aria-hidden="true" />}
    <span>{(() => {
      const suffix = value.text.match(/^(.*?)( (?:mph|km\/h|kts|RH|DP|in|mm))$/);
      return suffix ? <>{suffix[1]}<span className={styles.suffix}>{suffix[2]}</span></> : value.text;
    })()}</span>
  </>,
} satisfies HourlyWidgetDefinition])) as Record<HourlyWidgetId, HourlyWidgetDefinition>;
