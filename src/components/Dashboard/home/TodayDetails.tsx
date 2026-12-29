'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import type { ForecastBundle } from '@/components/Forecast/types';
import type { DashboardLocation, NearbyStorm, OutlookHit, SourceState } from '../types';
import { DashboardMapLink } from '../DashboardMapLink';
import { DASHBOARD_LOCATION_PARAM, withLocationParam } from '../utils/locationParam';
import { radarMapHref, riverMapHref } from '../utils/homeLinks';
import { riversValue, type NearbyRiver } from '../utils/nearbyRivers';
import { temperatureOutlook } from '../utils/homeOutlooks';
import { otherOutlookRows, radarSummary, severeOutlookValue } from './today';
import { TodayRadarMap } from './TodayRadar';
import styles from './home.module.css';

/** The radar card is one link to the map; only a small corner mark says it leaves the dashboard. */
export function TodayRadarCard({ location, storms, precipRateInHr, onTimestampChange }: {
  location: DashboardLocation;
  storms: SourceState<NearbyStorm[]>;
  precipRateInHr: number | null | undefined;
  onTimestampChange: (timestamp: string | null) => void;
}) {
  const href = radarMapHref(location);
  const caption = radarSummary(storms, precipRateInHr);
  return (
    <DashboardMapLink href={href} source="radar" className={`${styles.card} ${styles.radarCard} ${styles.press}`}>
      <span className={styles.cardHead}>
        <span className={styles.cardTitle}>
          <span className={styles.cardHeading}>Radar</span>
          {caption && <span className={styles.cardCaption}>{caption}</span>}
        </span>
        <span className={styles.srOnly}>. Open the map (leaves the dashboard)</span>
      </span>
      <span className={styles.radarFrame}>
        <TodayRadarMap location={location} href={href} onTimestampChange={onTimestampChange} />
        <span className={styles.cornerMark} aria-hidden="true"><ArrowUpRight /></span>
      </span>
    </DashboardMapLink>
  );
}

const unit = (value: number | null | undefined, suffix: string) => (value != null ? `${value}${suffix}` : null);

/** Readings, plus rows that open the Hazards tab on the matching side of its switch and the river gauges on the map. */
export function TodayDetailsCard({ forecast, outlook, rivers, location }: {
  forecast: SourceState<ForecastBundle | null>;
  outlook: SourceState<OutlookHit[]>;
  rivers: SourceState<NearbyRiver[]>;
  location: DashboardLocation;
}) {
  const riverLevels = riversValue(rivers);
  const param = useSearchParams().get(DASHBOARD_LOCATION_PARAM);
  const current = forecast.data?.current;
  const heatCold = temperatureOutlook(forecast.data);
  const readings = ([
    ['Dew point', unit(current?.dewPoint, '°')],
    ['Pressure', unit(current?.pressure, ' in')],
    ['Visibility', unit(current?.visibility, ' mi')],
    ['Humidity', unit(current?.humidity, '%')],
    ...otherOutlookRows(outlook.data),
  ] as Array<[string, string | null]>).filter((row): row is [string, string] => row[1] != null);

  return (
    <section className={`${styles.card} ${styles.detailsCard}`} aria-labelledby="today-details-title">
      <h2 id="today-details-title">Details</h2>
      <dl className={styles.facts}>
        {readings.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <ul className={styles.linkRows}>
        {heatCold && (
          <li>
            <Link className={`${styles.linkRow} ${styles.press}`} href={withLocationParam('/dashboard/heat-cold', param)}>
              <span>Heat &amp; cold</span><span>{heatCold.title}<ChevronRight aria-hidden="true" /></span>
            </Link>
          </li>
        )}
        <li>
          <Link className={`${styles.linkRow} ${styles.press}`} href={withLocationParam('/dashboard/extreme-weather', param)}>
            <span>Severe outlook</span><span>{severeOutlookValue(outlook)}<ChevronRight aria-hidden="true" /></span>
          </Link>
        </li>
        {riverLevels && (
          <li>
            <DashboardMapLink href={riverMapHref(location)} source="river-details" className={`${styles.linkRow} ${styles.press}`}>
              <span>Rivers</span><span>{riverLevels}<ArrowUpRight aria-hidden="true" /><span className={styles.srOnly}> (leaves the dashboard)</span></span>
            </DashboardMapLink>
          </li>
        )}
      </ul>
    </section>
  );
}
