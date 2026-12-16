'use client';

import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { OpenMeteoHour } from '@edgewarn/web-utils/net';
import { assessHour, feelsLike, formatTemp, formatWind, type Unit } from './heatCold';
import { hourLabel } from '../utils/timeLabels';
import homeStyles from '../home/home.module.css';
import styles from './heatCold.module.css';

const STORAGE_KEY = 'heat-cold:details-open';
const peak = (values: (number | null)[]) => { const valid = values.filter((value): value is number => value != null); return valid.length ? Math.max(...valid) : null; };
const percent = (value: number | null) => value == null ? '—' : `${Math.round(value)}%`;

interface Props { timeline: OpenMeteoHour[]; selected: OpenMeteoHour | null; zone: string; unit: Unit }

/**
 * The dashboard's one disclosure pattern: a button with aria-expanded, and a region whose height and the chevron
 * move together over 220 ms. Air temperature always comes before feels like.
 */
export function MoreDetails({ timeline, selected, zone, unit }: Props) {
  const regionId = useId();
  // Only rendered after the forecast loads on the client, so reading storage here cannot mismatch SSR.
  const [open, setOpen] = useState(() => {
    try { return window.localStorage.getItem(STORAGE_KEY) === 'open'; } catch { return false; }
  });
  function toggle() {
    const next = !open;
    setOpen(next);
    try { window.localStorage.setItem(STORAGE_KEY, next ? 'open' : 'closed'); } catch { /* storage unavailable */ }
  }

  const index = selected ? timeline.findIndex(hour => hour.time === selected.time) : -1;
  const when = selected ? (index === 0 ? 'Now' : hourLabel(selected.time, zone)) : '';
  const sentence = selected
    ? `${when}: air ${formatTemp(selected.temperature, unit)}, feels like ${formatTemp(feelsLike(selected), unit)}, humidity ${percent(selected.humidity)}, wind ${formatWind(selected.windSpeed, unit)}. ${assessHour(selected).level} risk.`
    : '';

  return <div className={styles.details}>
    <button type="button" className={`${styles.summary} ${homeStyles.press}`} aria-expanded={open} aria-controls={regionId} onClick={toggle}>
      More details<ChevronDown className={homeStyles.chev} aria-hidden="true" />
    </button>
    <div id={regionId} className={homeStyles.region} data-open={open} inert={!open}>
      <div>
        {selected && <section className={styles.detailBlock}>
          <h3 className={styles.subheading}>{when}</h3>
          <dl className={styles.facts}>
            <div><dt>Air temperature</dt><dd>{formatTemp(selected.temperature, unit)}</dd></div>
            <div><dt>Feels like</dt><dd>{formatTemp(feelsLike(selected), unit)}</dd></div>
            <div><dt>Humidity</dt><dd>{percent(selected.humidity)}</dd></div>
            <div><dt>Wind</dt><dd>{formatWind(selected.windSpeed, unit)}</dd></div>
          </dl>
          {open && <p className={styles.srOnly} role="status">{sentence}</p>}
        </section>}
        <section className={styles.detailBlock}>
          <h3 className={styles.subheading}>Peaks in the next 24 hours</h3>
          <dl className={styles.facts}>
            <div><dt>Air temperature</dt><dd>{formatTemp(peak(timeline.map(hour => hour.temperature)), unit)}</dd></div>
            <div><dt>Feels like</dt><dd>{formatTemp(peak(timeline.map(feelsLike)), unit)}</dd></div>
            <div><dt>Humidity</dt><dd>{percent(peak(timeline.map(hour => hour.humidity)))}</dd></div>
            <div><dt>Wind</dt><dd>{formatWind(peak(timeline.map(hour => hour.windSpeed)), unit)}</dd></div>
          </dl>
        </section>
      </div>
    </div>
  </div>;
}
