'use client';

import { useId, type CSSProperties, type ReactNode } from 'react';
import Link from 'next/link';
import { CloudLightning, Droplets, Snowflake, ThermometerSnowflake, ThermometerSun, TriangleAlert, Wind } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { DailyRow, ForecastBundle } from '@/components/Forecast/types';
import { additionalDetails, extrema, summary, uvCategory } from '@/components/Forecast/daily-details/derive';
import type { DayDetails, ForecastDetails } from '@/components/Forecast/daily-details/types';
import { convertWindLabel, fahrenheitLabel, formatValue, type DisplayUnits } from '@/components/Forecast/daily-details/units';
import { WeatherGlyph } from '../home/WeatherGlyph';
import type { DayHazards, HazardKind } from './dayHazards';
import homeStyles from '../home/home.module.css';

export interface ListDay { row: DailyRow; fullDate: string; day: DayDetails; forecastDetails: ForecastDetails | undefined; hazards: DayHazards }

/** The open day lives in the address, so Back returns to it. */
const DAY_PARAM = 'day';
/** Rain chances under this are left blank in the row. */
const POP_SHOWN = 20;

const OFFICIAL_CHIP: Record<string, string> = { spc: 'Storms', 'wpc-ero': 'Flooding', 'wpc-winter': 'Winter' };
const DERIVED_CHIP: Record<HazardKind, string> = { storm: 'Storms', winter: 'Winter', heat: 'Heat', cold: 'Cold', wind: 'Wind', rain: 'Rain' };

/** The glyph a chip shows in place of its word when the card is tight. */
const CHIP_ICON: Record<string, ReactNode> = {
  Storms: <CloudLightning aria-hidden="true" />,
  Flooding: <Droplets aria-hidden="true" />,
  Rain: <Droplets aria-hidden="true" />,
  Winter: <Snowflake aria-hidden="true" />,
  Cold: <ThermometerSnowflake aria-hidden="true" />,
  Heat: <ThermometerSun aria-hidden="true" />,
  Wind: <Wind aria-hidden="true" />,
  Outlook: <TriangleAlert aria-hidden="true" />,
};

/** One word per hazard day ("Storms", "Cold"), so the chip never wraps or clips at any text size. */
function chipFor(hazards: DayHazards): { word: string; kind: string } | null {
  if (hazards.official) return { word: OFFICIAL_CHIP[hazards.official.kind] ?? 'Outlook', kind: hazards.official.kind === 'spc' ? 'storm' : hazards.official.kind };
  const derived = hazards.derived[0];
  return derived ? { word: DERIVED_CHIP[derived.kind], kind: derived.kind } : null;
}

/**
 * 10-Day on a phone: ten rows in one card, each with day, glyph, rain chance, low, a range bar placed on the
 * ten-day low-to-high span, and high. A tap opens that day in place; one day is open at a time.
 */
export function TenDayList({ days, bundle, units }: { days: ListDay[]; bundle: ForecastBundle; units: DisplayUnits }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const baseId = useId();
  const openKey = params.get(DAY_PARAM);
  const temps = days.flatMap(({ row }) => [row.high, row.low]).filter((value): value is number => value != null);
  const low = temps.length ? Math.min(...temps) : 0;
  const high = temps.length ? Math.max(...temps) : 1;
  const span = Math.max(1, high - low);
  const position = (value: number | null, fallback: number) => (value == null ? fallback : (value - low) / span);

  function toggle(key: string) {
    const next = new URLSearchParams(params.toString());
    if (openKey === key) next.delete(DAY_PARAM);
    else next.set(DAY_PARAM, key);
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  return (
    <section className={`${homeStyles.card} ${homeStyles.tlist}`} aria-label="Next 10 days">
      {days.map(({ row, fullDate, day, hazards }, index) => {
        const open = openKey === row.key;
        const regionId = `${baseId}-${row.key}`;
        const chip = chipFor(hazards);
        const pop = row.precipitation != null && row.precipitation >= POP_SHOWN ? `${Math.round(row.precipitation)}%` : '';
        const a = position(row.low, 0);
        const b = position(row.high, 1);
        return (
          <div key={row.key} className={homeStyles.trowWrap}>
            <button
              type="button"
              className={`${homeStyles.trow} ${homeStyles.press}`}
              aria-expanded={open}
              aria-controls={regionId}
              aria-label={`${fullDate}. ${row.shortForecast || 'Forecast unavailable'}. High ${fahrenheitLabel(row.high, units)}, low ${fahrenheitLabel(row.low, units)}.${pop ? ` Rain chance ${pop}.` : ''}${chip ? ` ${chip.word}.` : ''}`}
              onClick={() => toggle(row.key)}
            >
              <span className={homeStyles.tday}>{index === 0 ? 'Today' : row.day.slice(0, 3)}</span>
              <span className={homeStyles.tchip}>
                {chip && <span className={homeStyles.chip} data-kind={chip.kind}>{CHIP_ICON[chip.word]}<span>{chip.word}</span></span>}
              </span>
              <WeatherGlyph category={row.category} />
              <span className={homeStyles.tpop}>{pop}</span>
              <span className={homeStyles.tlo}>{fahrenheitLabel(row.low, units)}</span>
              <span className={homeStyles.range} aria-hidden="true"><i style={{ '--hd-a': a, '--hd-b': b } as CSSProperties} /></span>
              <span className={homeStyles.thi}>{fahrenheitLabel(row.high, units)}</span>
            </button>
            <div id={regionId} className={homeStyles.region} data-open={open} inert={!open}>
              <div>{open && <DayDetail row={row} day={day} hazards={hazards} bundle={bundle} units={units} />}</div>
            </div>
          </div>
        );
      })}
    </section>
  );
}

/** The opened day: what the detail panel held, as a sentence, the hazards, a few facts and a link to its hours. */
function DayDetail({ row, day, hazards, bundle, units }: { row: DailyRow; day: DayDetails; hazards: DayHazards; bundle: ForecastBundle; units: DisplayUnits }) {
  const params = useSearchParams();
  const hourly = new URLSearchParams(params.toString());
  hourly.delete(DAY_PARAM);
  hourly.set('date', row.key);
  const chance = extrema(day, 'precipitationProbability')?.max ?? row.precipitation;
  const gust = extrema(day, 'windGust')?.max;
  const uv = extrema(day, 'uvIndex')?.max;
  const facts: Array<[string, string]> = [
    ['Rain', chance == null ? '' : `${Math.round(chance)}%`],
    ['Wind', row.wind === '--' ? '' : `${convertWindLabel(row.wind, units)}${gust != null ? `, gusts ${formatValue(gust, 'windGust', units)}` : ''}`],
    ['UV index', uv == null ? '' : `${Math.round(uv)}, ${uvCategory(uv).toLowerCase()}`],
    ...additionalDetails(day, units).map(item => [item.label, item.value] as [string, string]),
  ].filter((fact): fact is [string, string] => !!fact[1]);
  const lines = [hazards.official ? `${hazards.official.headline}. ${hazards.official.source}.` : null, hazards.derived[0]?.headline ? `${hazards.derived[0].headline}.` : null].filter(Boolean);

  return (
    <div className={homeStyles.tdetail}>
      <p>{summary(day, row, units, bundle.current)}</p>
      {lines.map(line => <p key={line}>{line}</p>)}
      <dl className={homeStyles.facts}>
        {facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      {row.source === 'Open-Meteo' && <p>Extended forecast from Open-Meteo.</p>}
      <Link className={`${homeStyles.btn} ${homeStyles.btnQuiet} ${homeStyles.press}`} href={`/dashboard/hourly?${hourly}`}>Hourly forecast for this day</Link>
    </div>
  );
}
