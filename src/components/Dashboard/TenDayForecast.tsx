import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { ForecastAlertBanner } from './ForecastAlertBanner';
import { DailyForecastCard } from './daily-forecast/DailyForecastCard';
import { DailyForecastExpanded } from './daily-forecast/DailyForecastExpanded';
import { TenDayList, type ListDay } from './daily-forecast/TenDayList';
import { dayHazards } from './daily-forecast/dayHazards';
import { useForecastClock } from './daily-forecast/useForecastClock';
import { useForecastPreferences } from './DailyForecastPreferences';
import { useDashboard } from './DashboardProvider';
import { useDailyOutlooks } from './hooks/useDailyOutlooks';
import { PHONE_QUERY } from './breakpoints';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { selectDay } from '@/components/Forecast/daily-details/derive';
import { localDateKey } from '@/components/Forecast/daily-details/time';
import { detailsForDailyForecast, forecastDaysWithHourlyFallback, fetchOpenMeteoDailyForecastWithUv, type OpenMeteoDailyForecast } from '@/utils/api/open-meteo-daily';
import type { ForecastBundle } from '@/components/Forecast/types';
import type { NWSAlertFeature } from '@/types';
import type { OutlookHit, SourceState } from './types';
import { PageHead } from './home/PageHead';
import { StateCard } from './home/StateCard';
import { RowsSkeleton } from './home/Skeletons';
import { pageState } from './home/pageState';
import { clockTime } from './utils/timeLabels';
import homeStyles from './home/home.module.css';
import styles from './dashboard.module.css';

type Props = { state: SourceState<ForecastBundle | null>; alerts?: NWSAlertFeature[]; outlook?: OutlookHit[] };

const NO_OUTLOOK: OutlookHit[] = [];
const DAYS_SHOWN = 10;
const fullDateFormat = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
// Day keys are local calendar dates, so format them as UTC to keep the date from shifting.
const fullDate = (key: string) => fullDateFormat.format(new Date(`${key}T12:00:00Z`));

export function TenDayForecast(props: Props) {
  const location = props.state.data?.location;
  return <TenDayForecastContent key={location ? `${location.lat},${location.lon}` : 'no-location'} {...props} />;
}

function TenDayForecastContent({ state, alerts, outlook = NO_OUTLOOK }: Props) {
  const { location, forecastFailure } = useDashboard();
  const [extension, setExtension] = useState<{ bundle: ForecastBundle; forecast: OpenMeteoDailyForecast; error?: string } | null>(null);
  const [expandedDate, setExpandedDate] = useState<string | null>(null);
  const { settings } = useForecastPreferences();
  const phone = useMediaQuery(PHONE_QUERY);
  const now = useForecastClock();
  const bundle = state.data;
  const supplemental = extension?.bundle === bundle ? extension : null;
  const outlooks = useDailyOutlooks(bundle?.location ?? null, outlook, phone);

  useEffect(() => {
    if (!bundle) return;
    const controller = new AbortController();
    const { lat, lon, timeZone } = bundle.location;
    void fetchOpenMeteoDailyForecastWithUv(lat, lon, timeZone, controller.signal).then(forecast => {
      if (!controller.signal.aborted) setExtension({ bundle, forecast });
    }).catch(() => {
      if (!controller.signal.aborted) setExtension({ bundle, forecast: { days: [], uvIntervals: [] }, error: bundle.daily.length >= 10 ? 'UV forecast is temporarily unavailable.' : 'Extended forecast days and UV are temporarily unavailable.' });
    });
    return () => controller.abort();
  }, [bundle]);

  // Computed once per forecast and extension, and again when the local date changes.
  const today = bundle ? localDateKey(now, bundle.location.timeZone) : null;
  const days = useMemo(
    () => bundle ? forecastDaysWithHourlyFallback(bundle.daily, supplemental?.forecast, bundle.details, bundle.location.timeZone) : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `today` re-derives the day list at midnight.
    [bundle, supplemental, today],
  );
  const listDays = useMemo(() => {
    if (!phone || !bundle) return [];
    return days.slice(0, DAYS_SHOWN).map((row, index): ListDay => {
      const forecastDetails = detailsForDailyForecast(row, bundle.details, supplemental?.forecast);
      const day = selectDay(forecastDetails, row.key, bundle.location.timeZone, now, supplemental?.forecast.uvIntervals, supplemental?.forecast.details?.series.cloudCover);
      return { row, fullDate: fullDate(row.key), day, forecastDetails, hazards: dayHazards(row, day, outlooks.byDay[index + 1] ?? NO_OUTLOOK, settings) };
    });
  }, [phone, bundle, days, supplemental, now, outlooks.byDay, settings]);

  const page = pageState(location, state, forecastFailure);
  const head = <PageHead id="ten-day-forecast-title" title="10-Day" meta={state.updatedAt && bundle ? <span>Updated {clockTime(state.updatedAt, bundle.location.timeZone)}</span> : null} />;

  if (page !== 'ready' || !bundle) {
    return <section aria-labelledby="ten-day-forecast-title">
      {head}
      {page === 'loading' ? <RowsSkeleton label="Loading the 10-day forecast" rows={DAYS_SHOWN} />
        : <StateCard kind={page === 'empty' ? 'empty' : page === 'unsupported' ? 'unsupported' : 'error'} />}
    </section>;
  }

  const temperatures = days.flatMap(day => [day.high, day.low]).filter((value): value is number => value != null);
  const minTemperature = (temperatures.length ? Math.min(...temperatures) : 0) - 5;
  const maxTemperature = (temperatures.length ? Math.max(...temperatures) : 1) + 5;

  const notice = state.error && (
    <p className={homeStyles.notice} role="status">
      <AlertTriangle aria-hidden="true" />
      <span>{state.error}{state.stale ? ' Showing the latest available forecast.' : ''}</span>
    </p>
  );

  const banner = <ForecastAlertBanner alerts={alerts} timeZone={bundle.location.timeZone} />;

  const notes = <>
    {supplemental?.error && <p className={homeStyles.sourceNote} role="status">{supplemental.error}</p>}
    {phone && outlooks.error && <p className={homeStyles.sourceNote} role="status">{outlooks.error}</p>}
    {days.some(day => day.source === 'Open-Meteo') && <p className={homeStyles.sourceNote}>Extended forecast data from Open-Meteo.</p>}
  </>;

  if (phone) {
    return <section aria-labelledby="ten-day-forecast-title">
      {head}
      {notice}
      {banner}
      <TenDayList days={listDays} bundle={bundle} units={settings} />
      {notes}
    </section>;
  }

  return (
    <section className={styles.tenDayForecast} aria-labelledby="ten-day-forecast-title">
      {head}
      {notice}
      {banner}

      <div className={`${styles.tenDayGrid} ${styles.tenDayGridDaily}`} aria-label="Daily weather forecast">
        {days.map(day => <DailyForecastCard key={day.key} day={day} expanded={expandedDate === day.key} onToggle={() => setExpandedDate(previous => previous === day.key ? null : day.key)} minimum={minTemperature} maximum={maxTemperature} units={settings}>
          {expandedDate === day.key && <DailyForecastExpanded daily={day} bundle={bundle} details={detailsForDailyForecast(day, bundle.details, supplemental?.forecast)} uvIntervals={supplemental?.forecast.uvIntervals} cloudCoverIntervals={supplemental?.forecast.details?.series.cloudCover} alerts={alerts} loading={state.loading} />}
        </DailyForecastCard>)}
      </div>

      {notes}
    </section>
  );
}
