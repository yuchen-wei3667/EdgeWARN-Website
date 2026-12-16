'use client';

import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AlertTriangle, ChevronDown } from 'lucide-react';
import { ForecastAlertBanner } from './ForecastAlertBanner';
import type { ForecastBundle, HourlyCard } from '@/components/Forecast/types';
import type { NWSAlertFeature } from '@/types';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useForecastClock } from './daily-forecast/useForecastClock';
import { getEventColors } from '@edgewarn/web-utils/alerts';
import { alertsForHourlyCard, hourlyTimeLabel, withoutDuplicateNextHour } from './utils/hourlyDisplay';
import type { DashboardLocation, SourceState } from './types';
import { localDateKey, validDateKey, zonedDayBounds } from '@/components/Forecast/daily-details/time';
import { fahrenheitLabel, type DisplayUnits } from '@/components/Forecast/daily-details/units';
import { useDashboard } from './DashboardProvider';
import { useForecastPreferences } from './DailyForecastPreferences';
import { useHourlyWidgetPreferences } from './hourly-forecast/useHourlyWidgetPreferences';
import { prepareHourlyWidgets } from './hourly-forecast/data';
import { HOURLY_WIDGETS } from './hourly-forecast/widgets';
import type { HourlyWidgetId, HourlyWidgetRow } from './hourly-forecast/types';
import { HourlyForecastRow } from './hourly-forecast/HourlyForecastRow';
import { HourlyWidgetSettings } from './hourly-forecast/HourlyWidgetSettings';
import { PHONE_QUERY } from './breakpoints';
import { PageHead } from './home/PageHead';
import { StateCard } from './home/StateCard';
import { RowsSkeleton } from './home/Skeletons';
import { WeatherGlyph } from './home/WeatherGlyph';
import { pageState } from './home/pageState';
import { clockTime } from './utils/timeLabels';
import homeStyles from './home/home.module.css';
import styles from './dashboard.module.css';
import { prefersReducedMotion } from '@/utils/helpers/dom';

/** A phone row shows the time, glyph and temperature, then the first two columns the user chose. */
const PHONE_COLUMNS = 2;
const SKELETON_ROWS = 8;

interface Day { key: string; name: string; date: string; hours: HourlyCard[] }

const accentFor = (alert: NWSAlertFeature | undefined) => (alert ? getEventColors(alert.properties.event, alert.properties.severity).border : null);

/** "Monday, November 16" for a day key, in the forecast's zone (keys are local dates, so format as UTC). */
const longDate = (key: string) => new Date(`${key}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });

export function HourlyForecast({ location, state, alerts }: { location: DashboardLocation | null; state: SourceState<ForecastBundle | null>; alerts?: NWSAlertFeature[] }) {
  const searchParams = useSearchParams();
  const { forecastFailure } = useDashboard();
  const now = useForecastClock();
  const phone = useMediaQuery(PHONE_QUERY);
  const preferences = useHourlyWidgetPreferences();
  const { settings: units } = useForecastPreferences();
  const adapted = useMemo(() => state.data ? prepareHourlyWidgets(state.data) : null, [state.data]);
  const requestedDate = searchParams.get('date');
  const clearParams = new URLSearchParams(searchParams.toString());
  clearParams.delete('date');
  const allHoursHref = `/dashboard/hourly${clearParams.size ? `?${clearParams}` : ''}`;
  const dateHref = (date: string) => { const params = new URLSearchParams(searchParams.toString()); params.set('date', date); return `/dashboard/hourly?${params}`; };
  const page = pageState(location, state, forecastFailure);
  const forecast = page === 'ready' ? state.data : null;

  const days = useMemo(() => {
    if (!forecast) return [];
    const list: Day[] = [];
    for (const hour of withoutDuplicateNextHour(forecast.hourly)) {
      const date = new Date(hour.time);
      const key = localDateKey(hour.time, forecast.location.timeZone);
      const day = list.find(entry => entry.key === key);
      if (day) day.hours.push(hour);
      else list.push({
        key,
        name: date.toLocaleDateString('en-US', { weekday: 'long', timeZone: forecast.location.timeZone }),
        date: date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: forecast.location.timeZone }),
        hours: [hour],
      });
    }
    return list;
  }, [forecast]);

  const customize = adapted ? <HourlyWidgetSettings {...preferences} available={adapted.available} phone={phone} /> : null;
  const head = <PageHead id="hourly-forecast-title" title="Hourly" actions={customize} meta={forecast?.hourlyUpdatedAt ? <span>Updated {clockTime(forecast.hourlyUpdatedAt, forecast.location.timeZone)}</span> : null} />;

  if (!forecast || !adapted) {
    return <section aria-labelledby="hourly-forecast-title">
      {head}
      {page === 'loading' ? <RowsSkeleton label="Loading the hourly forecast" rows={SKELETON_ROWS} />
        : <StateCard kind={page === 'empty' ? 'empty' : page === 'unsupported' ? 'unsupported' : 'error'} />}
    </section>;
  }

  const selected = requestedDate && validDateKey(requestedDate) ? days.find(day => day.key === requestedDate) ?? null : null;
  const bounds = selected ? zonedDayBounds(selected.key, forecast.location.timeZone) : null;
  const partial = selected && bounds ? Date.parse(selected.hours[0].time) > bounds.start + 60_000 || Date.parse(selected.hours.at(-1)!.time) + 3_600_000 < bounds.end - 60_000 : false;
  const badDate = requestedDate != null && !selected;

  return <section className={phone ? undefined : styles.tenDayForecast} aria-labelledby="hourly-forecast-title">
    {head}
    {state.error && <p className={homeStyles.notice} role="status"><AlertTriangle aria-hidden="true" /><span>{state.error}{state.stale ? ' Showing the latest available forecast.' : ''}</span></p>}
    <ForecastAlertBanner alerts={alerts} timeZone={forecast.location.timeZone} now={now} />
    {badDate && <div className={homeStyles.notice} role="status">
      <span>
        {validDateKey(requestedDate) ? `There is no hourly forecast for ${longDate(requestedDate)}.` : 'That date isn’t valid.'} Choose a day:
        <span className={homeStyles.dayChips}>{days.map(day => <Link key={day.key} href={dateHref(day.key)} className={homeStyles.press}>{day.name}</Link>)}</span>
      </span>
    </div>}
    {phone
      ? <PhoneDays days={days} selectedKey={selected?.key ?? null} rows={adapted.rows} widgets={preferences.widgets} units={units} alerts={alerts} now={now} />
      : <div className={styles.tenDayGrid} aria-label="Hourly weather forecast">
        {(requestedDate ? (selected ? [selected] : []) : days).map(day => <Fragment key={day.key}>
          <h2 className={styles.hourlyDayHeader}>{longDate(day.key)}</h2>
          {day.hours.map(hour => {
            const urgent = alertsForHourlyCard(alerts, hour, now)[0];
            return <HourlyForecastRow key={hour.time} row={adapted.rows.get(Date.parse(hour.time))!} widgets={preferences.widgets} units={units} accent={accentFor(urgent)} alert={urgent?.properties.event} />;
          })}
        </Fragment>)}
      </div>}
    {selected && <p className={homeStyles.sourceNote}>
      <Link href={allHoursHref} className={`${homeStyles.btn} ${homeStyles.btnQuiet} ${homeStyles.press}`}>All available hours</Link>
      {partial ? ' This day has partial hourly coverage.' : ''}
    </p>}
    <p className={homeStyles.sourceNote}>Current observation and official hourly forecast from the National Weather Service.</p>
  </section>;
}

/** Phone: today open, every later day folded into a disclosure. A `?date=` link opens that day and scrolls to it. */
function PhoneDays({ days, selectedKey, rows, widgets, units, alerts, now }: {
  days: Day[];
  selectedKey: string | null;
  rows: Map<number, HourlyWidgetRow>;
  widgets: HourlyWidgetId[];
  units: DisplayUnits;
  alerts: NWSAlertFeature[] | undefined;
  now: number;
}) {
  const [open, setOpen] = useState<Set<string>>(() => new Set([selectedKey ?? days[0]?.key].filter((key): key is string => !!key)));
  const [scrolledTo, setScrolledTo] = useState<string | null>(null);
  const refs = useRef(new Map<string, HTMLElement>());
  // A new ?date= opens its day (state adjusted during render, not in an effect).
  if (selectedKey && selectedKey !== scrolledTo && !open.has(selectedKey)) setOpen(current => new Set(current).add(selectedKey));

  useEffect(() => {
    if (!selectedKey || selectedKey === scrolledTo) return;
    const node = refs.current.get(selectedKey);
    if (!node) return;
    const reduce = prefersReducedMotion();
    node.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
    // eslint-disable-next-line react-hooks/set-state-in-effect -- remembers the day already scrolled to.
    setScrolledTo(selectedKey);
  }, [selectedKey, scrolledTo]);

  const columns = widgets.filter(id => id !== 'temperature').slice(0, PHONE_COLUMNS);
  const toggle = (key: string) => setOpen(current => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  return <div aria-label="Hourly weather forecast">
    {days.map((day, index) => {
      const expanded = open.has(day.key);
      const regionId = `hourly-day-${day.key}`;
      const temps = day.hours.map(hour => hour.temperature);
      const full = day.hours.length >= 24;
      const summary = full ? `${fahrenheitLabel(Math.min(...temps), units)} – ${fahrenheitLabel(Math.max(...temps), units)}` : day.date;
      return <section key={day.key} className={`${homeStyles.card} ${homeStyles.acc}`} ref={node => { if (node) refs.current.set(day.key, node); else refs.current.delete(day.key); }}>
        <button type="button" className={`${homeStyles.acchead} ${homeStyles.press}`} aria-expanded={expanded} aria-controls={regionId} onClick={() => toggle(day.key)}>
          <h2>{index === 0 ? 'Today' : day.name}</h2>
          <span>{summary}<ChevronDown className={homeStyles.chev} aria-hidden="true" /></span>
        </button>
        <div id={regionId} className={homeStyles.region} data-open={expanded} inert={!expanded}>
          <div className={homeStyles.hgrid}>{expanded && day.hours.map(hour => <PhoneRow key={hour.time} hour={hour} row={rows.get(Date.parse(hour.time))} columns={columns} units={units} alert={alertsForHourlyCard(alerts, hour, now)[0]} />)}</div>
        </div>
      </section>;
    })}
  </div>;
}

function PhoneRow({ hour, row, columns, units, alert }: { hour: HourlyCard; row: HourlyWidgetRow | undefined; columns: HourlyWidgetId[]; units: DisplayUnits; alert: NWSAlertFeature | undefined }) {
  const accent = accentFor(alert);
  return <div className={homeStyles.hrow} data-now={hour.isNow} title={alert ? `Active alert: ${alert.properties.event}` : undefined} style={accent ? { '--hd-row-alert': accent } as CSSProperties : undefined}>
    {accent && <span className={homeStyles.hrowAlert} aria-hidden="true" />}
    <time dateTime={hour.time}>{hourlyTimeLabel(hour)}</time>
    <WeatherGlyph category={hour.category} />
    <b aria-label={`${fahrenheitLabel(hour.temperature, units)}${hour.shortForecast ? `, ${hour.shortForecast}` : ''}`}>{fahrenheitLabel(hour.temperature, units)}</b>
    {columns.map(id => {
      const value = row ? HOURLY_WIDGETS[id].format(row, units) : null;
      // A value the forecast does not have is left blank, not drawn as a dash.
      return <span key={id} className={homeStyles.hrowValue} data-widget={id} aria-label={value && !value.missing ? value.accessible : undefined}>{value && !value.missing ? value.text : ''}</span>;
    })}
    {Array.from({ length: PHONE_COLUMNS - columns.length }, (_, index) => <span key={`gap-${index}`} />)}
  </div>;
}
