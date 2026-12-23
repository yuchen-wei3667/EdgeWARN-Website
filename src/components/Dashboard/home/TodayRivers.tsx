'use client';

import { useEffect, useState, type CSSProperties, type PointerEvent } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { RIVER_STAGE_COLORS } from '@/components/Map/constants';
import { fetchRiverDetail, riverGaugeUrl } from '@/utils/api/nwps';
import { clampToRange } from '@/utils/helpers/math';
import { nearestInSeries, placeInSeries, SERIES_VIEW_H, SERIES_VIEW_W, type SeriesPoint } from '@/utils/helpers/series';
import { buildHydrograph } from '@/utils/rivers/hydrograph';
import {
  categoryAt, forecastPeak, formatStage, gaugeName, impactAt, RIVER_CATEGORY_LABELS, RIVER_TUBE_FLOOD, RIVER_TUBE_LEVELS, riverOutlook, riverRank,
  type RiverDetail, type RiverGauge,
} from '@/utils/rivers/riverStage';
import { DashboardMapLink } from '../DashboardMapLink';
import { useMinuteClock } from '../hooks/useMinuteClock';
import { riverMapHref } from '../utils/homeLinks';
import { notableRivers, riverDistance, riverStatus, type NearbyRiver } from '../utils/nearbyRivers';
import { dayClock, dayHour } from '../utils/timeLabels';
import styles from './home.module.css';

/** An end label this near to "Now" gives way, as a part of the chart's width. */
const NOW_ROOM = 0.14;

const vars = (values: Record<string, string | number>) => values as CSSProperties;

/** The map's gauge in small: water to the level now, a paler column up to the forecast, a tick at flood stage. */
function Tube({ gauge }: { gauge: RiverGauge }) {
  const now = gauge.observed?.category ?? null;
  const peak = gauge.peak && riverRank(gauge.peak.category) > riverRank(now ?? 'none') ? gauge.peak.category : null;
  return (
    <span className={styles.riverTube} aria-hidden="true" style={vars({ '--hd-tube-flood': RIVER_TUBE_FLOOD })}>
      {peak && <i data-peak style={vars({ '--hd-tube-level': RIVER_TUBE_LEVELS[peak], '--hd-river': RIVER_STAGE_COLORS[peak] })} />}
      {now && <i style={vars({ '--hd-tube-level': RIVER_TUBE_LEVELS[now], '--hd-river': RIVER_STAGE_COLORS[now] })} />}
    </span>
  );
}

/** The level over the last two days and the official forecast after it. The pointer, or a finger, reads any point. */
function RiverChart({ detail, name, outlook, zone, now }: { detail: RiverDetail; name: string; outlook: string; zone: string; now: number }) {
  const [read, setRead] = useState<SeriesPoint | null>(null);
  const chart = buildHydrograph(detail, now);
  if (!chart) return <p className={styles.riverNote}>This gauge has not sent enough readings to draw.</p>;
  const { scale } = chart;

  const readAt = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 0) return;
    const fraction = clampToRange((event.clientX - box.left) / box.width, 0, 1);
    setRead(nearestInSeries(chart.points, scale.t0 + fraction * (scale.t1 - scale.t0)));
  };
  const lift = (event: PointerEvent<HTMLDivElement>) => { if (event.pointerType !== 'mouse') setRead(null); };
  const [x, y] = read ? placeInSeries(scale, read) : [0, 0];
  const category = read && RIVER_CATEGORY_LABELS[categoryAt(read.v, detail.thresholds)].toLowerCase();

  return (
    <div className={styles.riverChart} style={vars({ '--hd-now': chart.nowX })}>
      <p className={styles.riverRead} aria-hidden="true">
        {read
          ? <><b>{formatStage(read.v, detail.units)}</b><span>{`${dayClock(read.t, zone)}${read.t > chart.forecastFrom ? ', forecast' : ''}, ${category}`}</span></>
          : <span>{detail.forecast.length > 0 ? 'Level, then the official forecast (dashed)' : 'Level over the past 5 days'}</span>}
      </p>
      <div className={styles.riverPlot} role="img" aria-label={`${name}. ${outlook}`} data-read={read ? '' : undefined}
        style={vars({ '--hd-x': x, '--hd-y': y })}
        onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); readAt(event); }}
        onPointerMove={readAt} onPointerUp={lift} onPointerCancel={lift} onPointerLeave={() => setRead(null)}>
        {chart.bands.map(band => (
          <div key={band.category} className={styles.riverBand} style={vars({ '--hd-top': band.top, '--hd-bottom': 1 - band.bottom, '--hd-river': RIVER_STAGE_COLORS[band.category] })}>
            {band.labelled && <span>{band.category === 'minor' ? `Flood stage ${formatStage(band.start, detail.units)}` : band.category === 'action' ? 'Action stage' : RIVER_CATEGORY_LABELS[band.category]}</span>}
          </div>
        ))}
        <svg viewBox={`0 0 ${SERIES_VIEW_W} ${SERIES_VIEW_H}`} preserveAspectRatio="none" aria-hidden="true">
          <path d={chart.forecast.line} data-forecast />
          <path d={chart.observed.line} />
        </svg>
        <i className={styles.riverNow} />
        <i className={styles.riverCursor} />
        <i className={styles.riverDot} />
      </div>
      <div className={styles.riverAxis} aria-hidden="true">
        <span>{chart.nowX > NOW_ROOM && dayHour(scale.t0, zone)}</span>
        <span data-now data-end={chart.nowX > 1 - NOW_ROOM ? '' : undefined}>Now</span>
        <span>{chart.nowX < 1 - NOW_ROOM && dayHour(scale.t1, zone)}</span>
      </div>
    </div>
  );
}

/** One gauge in full. Keyed by gauge, so a pick starts from its own loading state. */
function RiverPanel({ gauge, zone }: { gauge: RiverGauge; zone: string }) {
  const now = useMinuteClock();
  const [detail, setDetail] = useState<RiverDetail | 'loading' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let left = false;
    fetchRiverDetail(gauge.lid).then(value => { if (!left) setDetail(value); }, () => { if (!left) setDetail('error'); });
    return () => { left = true; };
  }, [gauge.lid, attempt]);

  const name = gaugeName(gauge);
  if (detail === 'error') {
    return (
      <div className={styles.riverPanel}>
        <h3>{name}</h3>
        <p className={styles.riverNote}>Can’t load this river’s forecast.</p>
        <button type="button" className={`${styles.btn} ${styles.btnQuiet} ${styles.press}`} onClick={() => { setDetail('loading'); setAttempt(value => value + 1); }}>Try again</button>
      </div>
    );
  }
  if (detail === 'loading') {
    return (
      <div className={styles.riverPanel} aria-busy="true">
        <h3>{name}</h3>
        <span className={`${styles.skel} ${styles.riverSkeleton}`} aria-label="Loading the river forecast" role="status" />
      </div>
    );
  }

  const outlook = riverOutlook(detail, now, t => dayHour(t, zone));
  const latest = detail.observed.at(-1)?.v ?? -Infinity;
  const top = Math.max(latest, forecastPeak(detail.forecast, now)?.point.v ?? -Infinity);
  const impact = categoryAt(top, detail.thresholds) === 'none' ? null : impactAt(detail.impacts, top);
  return (
    <div className={styles.riverPanel}>
      <h3>{name}</h3>
      <p className={styles.riverOutlook}>{outlook}</p>
      <RiverChart detail={detail} name={name} outlook={outlook} zone={zone} now={now} />
      {impact && <p className={styles.riverNote}><b>{`At ${formatStage(impact.value, detail.units)}`}</b> {impact.text}</p>}
      <p className={styles.riverSource}>
        {detail.issuedAt && `Forecast issued ${dayClock(detail.issuedAt, zone)}. `}
        <a href={riverGaugeUrl(gauge.lid)} target="_blank" rel="noopener noreferrer">NWS gauge page<ArrowUpRight aria-hidden="true" /></a>
      </p>
    </div>
  );
}

/**
 * Rivers near the location that are at or headed for flood stage. Nothing shows on a calm day; the Details card
 * says so in one row. Picking a river draws its level and forecast beside the list.
 */
export function TodayRivers({ rivers, timeZone }: { rivers: NearbyRiver[]; timeZone: string }) {
  const [picked, setPicked] = useState<string | null>(null);
  const shown = notableRivers(rivers);
  if (!shown.length) return null;
  const current = shown.find(river => river.gauge.lid === picked) ?? shown[0];
  return (
    <section className={`${styles.card} ${styles.rivers}`} aria-labelledby="today-rivers-title">
      <div className={styles.cardHead}>
        <h2 id="today-rivers-title">Rivers near you</h2>
        <DashboardMapLink href={riverMapHref(current.gauge)} source="rivers" className={`${styles.riverMapLink} ${styles.press}`}>
          See on the map<ArrowUpRight aria-hidden="true" /><span className={styles.srOnly}> (leaves the dashboard)</span>
        </DashboardMapLink>
      </div>
      <div className={styles.riverBody}>
        <ul className={styles.riverList}>
          {shown.map(river => (
            <li key={river.gauge.lid}>
              <button type="button" className={`${styles.riverRow} ${styles.press}`} aria-pressed={river === current} onClick={() => setPicked(river.gauge.lid)}>
                <Tube gauge={river.gauge} />
                <span>
                  <b>{riverStatus(river.gauge)}</b>
                  <span>{gaugeName(river.gauge)}</span>
                  <span>{riverDistance(river)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        <RiverPanel key={current.gauge.lid} gauge={current.gauge} zone={timeZone} />
      </div>
    </section>
  );
}
