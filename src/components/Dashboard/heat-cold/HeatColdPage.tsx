'use client';

import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useDashboard } from '../DashboardProvider';
import { PHONE_QUERY } from '../breakpoints';
import { HazardSwitch, PageHead } from '../home/PageHead';
import { StateCard } from '../home/StateCard';
import { clockTime } from '../utils/timeLabels';
import { CalmSummary } from './CalmSummary';
import { HeatColdHeader } from './HeatColdHeader';
import { HourlyRiskBars } from './HourlyRiskBars';
import { MoreDetails } from './MoreDetails';
import { RiskSign } from './RiskSign';
import { Segmented } from '@/components/UI/Controls/Segmented';
import { SevenDayList } from './SevenDayList';
import { TonightAside } from './TonightAside';
import { useHeatColdModel } from './useHeatColdModel';
import styles from './heatCold.module.css';

export function HeatColdPage() {
  const { location } = useDashboard();
  return <HeatColdContent key={location ? `${location.lat},${location.lon}` : 'no-location'} />;
}

function Skeleton() {
  return <div role="status" aria-label="Loading the forecast">
    <span className={`${styles.skeleton} ${styles.skeletonSign}`} />
    <span className={`${styles.skeleton} ${styles.skeletonBars}`} />
  </div>;
}

/** The Heat & Cold side of the Hazards tab. On a phone it sits in the home frame under the Severe / Heat & Cold switch. */
function HeatColdContent() {
  const m = useHeatColdModel();
  const phone = useMediaQuery(PHONE_QUERY);
  const sign = m.top.kind === 'sign' ? m.top.sign : null;
  const season = sign?.season ?? null;
  const units = <Segmented classNames={{ group: styles.segmented, option: styles.segment }} label="Temperature units" value={m.unit} onChange={m.setUnit} options={[{ value: 'F', label: '°F' }, { value: 'C', label: '°C' }]} />;

  return <div className={styles.page} data-season={season ?? 'neutral'}>
    {phone
      ? <>
        <HazardSwitch />
        <PageHead title="Heat & Cold" actions={units} meta={m.updatedAt ? <span>Updated <time dateTime={m.updatedAt}>{clockTime(m.updatedAt, m.zone)}</time></span> : null} />
      </>
      : <HeatColdHeader place={m.placeName} updatedAt={m.updatedAt} zone={m.zone} units={units} />}
    {m.status === 'no-location' && <StateCard kind="empty" />}
    {m.status === 'loading' && <Skeleton />}
    {m.status === 'error' && <StateCard kind="error" title="Can’t load the hourly forecast." onAction={m.retry} />}
    {m.status === 'empty' && <StateCard kind="error" title="No forecast hours yet." body="Check back after the next update." onAction={m.retry} />}
    {m.status === 'ready' && <>
      {m.top.kind === 'sign' ? <RiskSign sign={m.top.sign} zone={m.zone} /> : <CalmSummary message={m.top.message} />}
      <div className={styles.panel}>
      <HourlyRiskBars timeline={m.timeline} zone={m.zone} unit={m.unit} metric={m.metric} onMetricChange={m.setMetric} selectedTime={m.selected?.time ?? null} onSelect={m.select} season={season} />
      <MoreDetails timeline={m.timeline} selected={m.selected} zone={m.zone} unit={m.unit} />
      </div>
      <div className={styles.lower}>
        <SevenDayList days={m.days} unit={m.unit} />
        <TonightAside night={m.tonight} stretch={m.stretch} zone={m.zone} unit={m.unit} season={season} />
      </div>
    </>}
  </div>;
}
