'use client';

import { useId, useRef, type KeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { OpenMeteoHour } from '@edgewarn/web-utils/net';
import { temperatureColor } from '@/components/Dashboard/daily-forecast/chart-config';
import { assessHour, RISK_ABBREVIATION, barRatios, feelsLike, formatDegrees, formatTemp, type Season, type Unit } from './heatCold';
import { hourLabel } from '../utils/timeLabels';
import type { Metric } from './useHeatColdModel';
import { Segmented } from '@/components/UI/Controls/Segmented';
import styles from './heatCold.module.css';

const SCROLL_FRACTION = 0.8;

interface Props {
  timeline: OpenMeteoHour[];
  zone: string;
  unit: Unit;
  metric: Metric;
  onMetricChange: (metric: Metric) => void;
  selectedTime: string | null;
  onSelect: (time: string) => void;
  season: Season | null;
}

export function HourlyRiskBars({ timeline, zone, unit, metric, onMetricChange, selectedTime, onSelect }: Props) {
  const gradientId = useId();
  const stripRef = useRef<HTMLDivElement>(null);
  const columns = useRef<(HTMLButtonElement | null)[]>([]);
  const values = timeline.map(hour => metric === 'feels' ? feelsLike(hour) : hour.temperature);
  const ratios = barRatios(values);
  const selectedIndex = Math.max(0, timeline.findIndex(hour => hour.time === selectedTime));
  // Colors follow the daily forecast chart's temperature gradient (always graded in °F).
  const colors = values.map(value => value == null ? null : temperatureColor(value, '°F'));
  const label = (hour: OpenMeteoHour, index: number) => index === 0 ? 'Now' : hourLabel(hour.time, zone);

  function move(index: number) {
    const next = Math.max(0, Math.min(timeline.length - 1, index));
    onSelect(timeline[next].time);
    columns.current[next]?.focus();
  }
  function onKeyDown(event: KeyboardEvent) {
    const next = event.key === 'ArrowRight' ? selectedIndex + 1 : event.key === 'ArrowLeft' ? selectedIndex - 1
      : event.key === 'Home' ? 0 : event.key === 'End' ? timeline.length - 1 : null;
    if (next == null) return;
    event.preventDefault();
    move(next);
  }
  function scrollBy(direction: number) {
    const strip = stripRef.current;
    strip?.scrollBy({ left: direction * strip.clientWidth * SCROLL_FRACTION, behavior: 'smooth' });
  }

  return <section className={styles.bars} aria-labelledby="hourly-title">
    <div className={styles.barsHead}>
      <h2 id="hourly-title" className={styles.heading}>Next 24 hours</h2>
      <div className={styles.barsTools}>
        <Segmented classNames={{ group: styles.segmented, option: styles.segment }} label="Show" value={metric} onChange={onMetricChange} options={[{ value: 'temperature', label: 'Air' }, { value: 'feels', label: 'Feels like' }]} />
        <div className={styles.steppers}>
          <button type="button" className={styles.step} tabIndex={-1} aria-hidden="true" onClick={() => scrollBy(-1)}><ChevronLeft size={20} /></button>
          <button type="button" className={styles.step} tabIndex={-1} aria-hidden="true" onClick={() => scrollBy(1)}><ChevronRight size={20} /></button>
        </div>
      </div>
    </div>
    <div
      ref={stripRef}
      className={styles.strip}
      role="radiogroup"
      aria-label="Hourly risk. Use the left and right arrow keys to choose an hour."
      onKeyDown={onKeyDown}
    >
      {timeline.map((hour, index) => {
        const assessed = assessHour(hour);
        const checked = index === selectedIndex;
        const color = colors[index];
        const nextColor = colors[index + 1];
        const y = (position: number) => `${(1 - ratios[position]) * 100}%`;
        const id = `${gradientId}-${index}`;
        return <button
          key={hour.time}
          ref={node => { columns.current[index] = node; }}
          type="button"
          role="radio"
          aria-checked={checked}
          tabIndex={checked ? 0 : -1}
          className={styles.column}
          aria-label={`${label(hour, index)}, ${formatTemp(values[index], unit)} ${metric === 'feels' ? 'feels like' : 'air temperature'}, ${assessed.level} risk`}
          onClick={() => onSelect(hour.time)}
        >
          <span className={styles.value}>{formatDegrees(values[index], unit)}</span>
          <span className={styles.track}><span className={styles.plot}>
            <svg className={styles.plotSvg} aria-hidden="true" focusable="false">
              {color && nextColor && <>
                <defs><linearGradient id={id} gradientUnits="userSpaceOnUse" x1="50%" x2="150%" y1="0" y2="0"><stop offset="0" stopColor={color} /><stop offset="1" stopColor={nextColor} /></linearGradient></defs>
                <line className={styles.trend} x1="50%" y1={y(index)} x2="150%" y2={y(index + 1)} stroke={`url(#${id})`} />
              </>}
              {color && <circle className={styles.point} cx="50%" cy={y(index)} fill={color} />}
            </svg>
          </span></span>
          <span className={styles.time}>{index === 0 ? 'Now' : hourLabel(hour.time, zone)}</span>
          <span className={styles.word}>{RISK_ABBREVIATION[assessed.level]}</span>
        </button>;
      })}
    </div>
    {/* A visually hidden wrapper: the clip on a bare table does not stop it widening the page. */}
    <div className={styles.srOnly}>
      <table>
        <caption>Hourly temperature and risk for the next 24 hours</caption>
        <thead><tr><th>Time</th><th>Air</th><th>Feels like</th><th>Risk</th></tr></thead>
        <tbody>{timeline.map((hour, index) => <tr key={hour.time}>
          <td>{label(hour, index)}</td><td>{formatTemp(hour.temperature, unit)}</td><td>{formatTemp(feelsLike(hour), unit)}</td><td>{assessHour(hour).level}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
}
