'use client';

import { useId, type CSSProperties } from 'react';
import type { ForecastBundle } from '@/components/Forecast/types';
import type { SourceState } from '../types';
import { useMinuteClock } from '../hooks/useMinuteClock';
import { hourlyPopAriaLabel, hourlyPopLabel, hourlyTempLabel, withoutDuplicateNextHour } from '../utils/hourlyDisplay';
import { buildStrip, popShown, STRIP_COLUMN, STRIP_HEIGHT, type Strip } from './today';
import { WeatherGlyph } from './WeatherGlyph';
import styles from './home.module.css';

/** Chance of precipitation under an hour; blank (but holding the row) below the shown threshold. */
function Pop({ value }: { value: number | null }) {
  const shown = popShown(value);
  if (!shown) return <span className={styles.pop} />;
  return <span className={styles.pop}><span aria-hidden="true">{hourlyPopLabel(value)}</span><span className={styles.srOnly}>{hourlyPopAriaLabel(value)}</span></span>;
}

function LineStrip({ strip }: { strip: Strip }) {
  const gradient = useId();
  const count = strip.hours.length;
  const width = STRIP_COLUMN * count;
  const cols = { '--hd-cols': count } as CSSProperties;
  return (
    <div className={styles.strip}>
      {strip.night && (
        <div className={styles.nightBand} aria-hidden="true" data-edge={strip.night.label === 'Sunrise' ? 'end' : 'start'}
          style={{ '--hd-from': strip.night.from, '--hd-to': strip.night.to } as CSSProperties}>
          <span>{strip.night.label}</span>
        </div>
      )}
      <div className={styles.plot}>
        <svg viewBox={`0 0 ${width} ${STRIP_HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={width} y2="0">
              {strip.hours.map((hour, index) => (
                <stop key={hour.time} offset={(index + 0.5) / count} className={hour.night ? styles.stopNight : styles.stopDay} />
              ))}
            </linearGradient>
          </defs>
          <path d={strip.path} stroke={`url(#${gradient})`} />
        </svg>
        <ol className={styles.temps} style={cols} role="img" aria-label={strip.ariaLabel}>
          {strip.hours.map((hour, index) => (
            <li key={hour.time} data-now={index === 0} style={{ '--hd-y': hour.y } as CSSProperties}>
              <span className={styles.tempLabel}>{hourlyTempLabel(hour.temp)}</span>
              <span className={styles.dot} data-night={hour.night} />
            </li>
          ))}
        </ol>
      </div>
      <ol className={styles.columns} style={cols} aria-label="Hourly conditions">
        {strip.hours.map((hour, index) => (
          <li key={hour.time} className={styles.column} data-now={index === 0}>
            <WeatherGlyph category={hour.category} />
            <span className={styles.hourLabel}>{hour.label}</span>
            {strip.showPop && <Pop value={hour.pop} />}
          </li>
        ))}
      </ol>
    </div>
  );
}

function BarStrip({ strip }: { strip: Strip }) {
  return (
    <ol className={styles.phoneHours} aria-label={strip.ariaLabel}>
      {strip.hours.map((hour, index) => (
        <li key={hour.time} className={styles.phoneHour} data-now={index === 0} style={{ '--hd-y': hour.y } as CSSProperties}>
          <span className={styles.hourLabel}>{hour.label}</span>
          <WeatherGlyph category={hour.category} />
          <span className={styles.phoneTemp}>{hourlyTempLabel(hour.temp)}</span>
          {strip.showPop && <Pop value={hour.pop} />}
          <span className={styles.barBox} aria-hidden="true"><span className={styles.bar} data-night={hour.night} /></span>
        </li>
      ))}
    </ol>
  );
}

/** "Next 12 hours": a temperature line over a day and night band on desktop, a scrolling row of bars on a phone. */
export function TodayHours({ state, phone }: { state: SourceState<ForecastBundle | null>; phone: boolean }) {
  const now = useMinuteClock();
  const data = state.data;
  const strip = data ? buildStrip(withoutDuplicateNextHour(data.hourly, now), data.location.lat, data.location.lon, now) : null;

  if (!strip) return null;
  return (
    <section className={styles.hours} aria-labelledby="today-hours-title">
      <div className={styles.sectionHead}>
        <h2 id="today-hours-title">Next 12 hours</h2>
        {strip.summary && <p>{strip.summary}</p>}
      </div>
      {/* Focusable so keyboard users can scroll it; snaps per hour and fades at its edges. */}
      <div className={styles.scroller} tabIndex={0} aria-label="Next 12 hours, scrolls sideways">{phone ? <BarStrip strip={strip} /> : <LineStrip strip={strip} />}</div>
    </section>
  );
}
