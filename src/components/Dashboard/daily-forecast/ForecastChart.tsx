'use client';

import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { accumulation, availableVariables, coverageLabel, precipitationName, resolveVariable } from '@/components/Forecast/daily-details/derive';
import { VARIABLES, VARIABLE_FIELDS, type DayDetails, type ForecastVariable } from '@/components/Forecast/daily-details/types';
import { localTime } from '@/components/Forecast/daily-details/time';
import type { DisplayUnits } from '@/components/Forecast/daily-details/units';
import { formatValue } from '@/components/Forecast/daily-details/units';
import type { PlanningTip } from '@/components/Forecast/daily-details/recommendations';
import { ChartRenderer } from './ChartRenderer';
import { chartConfiguration, VARIABLE_LABELS, type ChartConfiguration } from './chart-config';
import styles from './daily-forecast.module.css';
import { clockTime } from '../utils/timeLabels';

type ConfigurationBuilder = (day: DayDetails, variable: ForecastVariable, units: DisplayUnits) => ChartConfiguration;

/** Everything the chart, its picker and its readout share: the chosen variable, the inspected time and the readout rows. */
function useForecastChart(day: DayDetails, preferred: ForecastVariable, units: DisplayUnits, build: ConfigurationBuilder = chartConfiguration) {
  const id = useId();
  const [selection, setSelection] = useState<{ time: number; keyboard: boolean } | null>(null);
  const available = availableVariables(day);
  const variable = resolveVariable(day, preferred);
  const config = variable ? build(day, variable, units) : null;
  const times = config ? [...new Set(config.series.flatMap(s => s.intervals.map(i => Math.max(day.remainingStart, i.start))))].sort((a, b) => a - b) : [];
  const nearestIndex = (time: number) => times.reduce((best, candidate, index) => Math.abs(candidate - time) < Math.abs(times[best] - time) ? index : best, 0);
  const index = selection ? nearestIndex(selection.time) : 0;
  const time = times[index];
  const kind = precipitationName(day);
  const amount = config?.series.find(series => series.bars);
  const precipitationTotal = variable === 'precipitation' ? accumulation(day, 'precipitationAmount') : null;
  const selectedAmountInterval = amount?.intervals.find(interval => interval.start <= time && interval.end > time);
  const intervalHours = amount ? [...new Set(amount.intervals.map(i => (i.end - i.start) / 3_600_000))] : [];
  const rows = config?.series.map(series => {
    const interval = series.intervals.find(i => i.start <= time && i.end > time);
    const label = series.field === 'precipitationProbability' ? kind === 'rain' || kind === 'showers' ? 'Rain chance' : 'Precipitation chance' : series.field === 'precipitationAmount' ? kind === 'rain' || kind === 'showers' ? 'Expected rain' : 'Liquid equivalent' : series.label;
    const value = interval ? `${series.bars && series.unit !== '%' ? interval.value.toFixed(series.unit === 'in' ? 2 : 1) : Math.round(interval.value)}${series.unit === '%' || series.unit.startsWith('°') ? '' : ' '}${series.unit}` : 'Unavailable';
    return { label, value };
  }) ?? [];
  const keyboardReadout = `${time == null ? '' : localTime(time, day.timeZone)}. ${rows.map(row => `${row.label}: ${row.value}`).join('. ')}`;
  return { id, selection, setSelection, available, variable, config, times, nearestIndex, index, time, kind, amount, precipitationTotal, selectedAmountInterval, intervalHours, rows, keyboardReadout };
}
type ForecastChartModel = ReturnType<typeof useForecastChart>;

/** `labelVisible` drops the toolbar styling, so a caller can lay the label out as ordinary text. */
function VariablePicker({ model, onVariableChange, label = 'Forecast variable', labelVisible = false }: { model: ForecastChartModel; onVariableChange: (variable: ForecastVariable) => void; label?: string; labelVisible?: boolean }) {
  const { id, variable, available, setSelection } = model;
  return <div className={labelVisible ? undefined : styles.variableControl}>
    <label htmlFor={`${id}-variable`}>{label}</label>
    <div className={styles.variableSelect}>
      <select id={`${id}-variable`} value={variable ?? ''} disabled={!variable} onChange={event => { onVariableChange(event.target.value as ForecastVariable); setSelection(null); }}>
        {!variable && <option value="">Unavailable</option>}
        {VARIABLES.map(item => <option key={item} value={item} disabled={!available.includes(item)}>{VARIABLE_LABELS[item]}{available.includes(item) ? '' : ' (unavailable)'}</option>)}
      </select>
      <ChevronDown size={16} aria-hidden="true" />
    </div>
  </div>;
}

function InspectionReadout({ model, day, className }: { model: ForecastChartModel; day: DayDetails; className?: string }) {
  const { config, time, rows } = model;
  if (!config) return null;
  return <div className={className ? `${styles.inspection} ${className}` : styles.inspection} aria-label="Selected forecast time and values">
    <strong>{time == null ? 'No forecast time' : clockTime(time, day.timeZone)}</strong>
    <div className={styles.inspectionValues}>{rows.map(row => <div key={row.label}><span>{row.label}</span><b>{row.value}</b></div>)}</div>
  </div>;
}

/** The plot with its keyboard and drag inspection, legend and interval notes. */
function ChartCanvas({ model, day }: { model: ForecastChartModel; day: DayDetails }) {
  const { config, variable, times, index, time, selection, setSelection, nearestIndex, keyboardReadout } = model;
  if (!config || !variable) return <div className={styles.unavailable} role="status">Detailed forecast data is currently unavailable.</div>;
  return <>
    <div className={styles.chartKeyboard} tabIndex={0} role="group" aria-label={`${VARIABLE_LABELS[variable]} chart. Use left and right arrow keys to inspect forecast times; Home and End jump to the first and last time.`} onKeyDown={event => {
      const next = event.key === 'ArrowRight' ? Math.min(times.length - 1, index + 1) : event.key === 'ArrowLeft' ? Math.max(0, index - 1) : event.key === 'Home' ? 0 : event.key === 'End' ? times.length - 1 : null;
      if (next == null || times[next] == null) return;
      event.preventDefault();
      setSelection({ time: times[next], keyboard: true });
    }}>
      <ChartRenderer day={day} config={config} inspectionTime={time ?? null} onInspect={instant => { const selected = times[nearestIndex(instant)]; if (selected != null && selected !== time) setSelection({ time: selected, keyboard: false }); }} />
    </div>
    <div className={styles.legend}>{config.series.map(series => <span key={series.field}><i style={{ borderColor: series.color, borderStyle: series.dashed ? 'dashed' : 'solid', borderWidth: series.bars ? '5px' : '1px' }} />{series.label}</span>)}</div>
    <span className={styles.srOnly} aria-live="polite">{selection?.keyboard ? keyboardReadout : ''}</span>
  </>;
}

/** Interval, provenance and coverage notes for the plotted variable. */
function ChartNotes({ model, day, units }: { model: ForecastChartModel; day: DayDetails; units: DisplayUnits }) {
  const { config, variable, kind, amount, precipitationTotal, selectedAmountInterval, intervalHours } = model;
  if (!config || !variable) return null;
  return <>
    {precipitationTotal && <p className={styles.intervalNote}>
      {day.isToday ? 'Remaining precipitation total' : 'Precipitation total'}: <strong>{formatValue(precipitationTotal.total, 'precipitationAmount', units)}</strong>
      {precipitationTotal.total != null && kind === 'precipitation' && ' · liquid equivalent'}
    </p>}
    {variable === 'temperature' && day.series.apparentTemperature.length > 0 && <p className={styles.intervalNote}>Feels like uses Steadman (1994) apparent temperature.</p>}
    {variable === 'cloudCover' && day.series.cloudCover.some(interval => interval.source === 'Open-Meteo') && <p className={styles.intervalNote}>Cloud cover uses Open-Meteo where NWS data is unavailable.</p>}
    {variable === 'uv' && day.series.uvIndex.some(interval => interval.source === 'Open-Meteo') && <p className={styles.intervalNote}>UV forecast from Open-Meteo.</p>}
    {amount && amount.unit !== '%' && <p className={styles.intervalNote}>{kind === 'rain' || kind === 'showers' ? 'Rainfall' : 'Liquid-equivalent'} totals represent {intervalHours.length === 1 ? `${Number(intervalHours[0].toFixed(1))}-hour` : 'their original'} forecast periods. {selectedAmountInterval && `Selected bar: ${clockTime(selectedAmountInterval.start, day.timeZone)}–${clockTime(selectedAmountInterval.end, day.timeZone)}.`}</p>}
    {coverageLabel(day, VARIABLE_FIELDS[variable]).includes('Partial coverage') && <p className={styles.coverage}>{coverageLabel(day, VARIABLE_FIELDS[variable])}</p>}
  </>;
}

export function ForecastChart({ day, preferred, onVariableChange, units, advice, details, loading }: { day: DayDetails; preferred: ForecastVariable; onVariableChange: (variable: ForecastVariable) => void; units: DisplayUnits; advice: PlanningTip[]; details: Array<{ label: string; value: string }>; loading: boolean }) {
  const model = useForecastChart(day, preferred, units);
  const { id, config } = model;
  return <section className={styles.chartSection} aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`}>Forecast details</h3>
    <div className={styles.chartBody}>
      <div className={styles.chartMain}>
      {loading ? <div className={styles.loading} role="status">Loading detailed forecast…</div> : <>
      <div className={styles.chartToolbar}>
        <VariablePicker model={model} onVariableChange={onVariableChange} />
        {config && <InspectionReadout model={model} day={day} />}
      </div>
      <ChartCanvas model={model} day={day} />
      <ChartNotes model={model} day={day} units={units} />
      </>}
      </div>
      <aside className={styles.chartAside} aria-label="Forecast at a glance">
        <section className={styles.asideSection}>
          <h4>Plan your day</h4>
          {advice.length ? <ul className={styles.advice}>{advice.map(item => <li key={item.label}><strong>{item.label}</strong><span>{item.text}</span></li>)}</ul> : <p>{day.points.length ? 'Check the forecast again closer to your plans for updated timing.' : 'Detailed guidance is unavailable for this date. Refer to the daily forecast and official alerts.'}</p>}
        </section>
        <section className={styles.asideSection}>
          <h4>Additional details</h4>
          {details.length ? <dl className={styles.details}>{details.map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl> : <p>Additional measurements are unavailable for this date.</p>}
        </section>
      </aside>
    </div>
  </section>;
}
