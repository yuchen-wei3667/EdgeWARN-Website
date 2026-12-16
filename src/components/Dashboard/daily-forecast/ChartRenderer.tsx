import { useId, useRef, type PointerEvent } from 'react';
import type { DayDetails } from '@/components/Forecast/daily-details/types';
import { localTime } from '@/components/Forecast/daily-details/time';
import { intervalPath, temperatureColor, type ChartConfiguration } from './chart-config';
import styles from './daily-forecast.module.css';

export function ChartRenderer({ day, config, inspectionTime, onInspect }: { day: DayDetails; config: ChartConfiguration; inspectionTime: number | null; onInspect: (time: number) => void }) {
  const id = useId();
  const dragBounds = useRef<DOMRect | null>(null);
  const dragging = useRef<number | null>(null);
  const x = (time: number) => (time - day.start) / (day.end - day.start) * 1000;
  const inspect = (event: PointerEvent<SVGSVGElement>) => {
    if (event.pointerType !== 'mouse' && dragging.current !== event.pointerId) return;
    const rect = dragBounds.current;
    if (!rect || !rect.width) return;
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    onInspect(day.start + ratio * (day.end - day.start));
  };
  const release = (event: PointerEvent<SVGSVGElement>) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); dragging.current = null; dragBounds.current = null; };
  const amount = config.series.find(s => s.secondary);
  const temperature = config.series.find(s => s.field === 'temperature');
  const temperatureIntervals = temperature?.intervals.map(interval => ({
    ...interval, start: Math.max(day.remainingStart, interval.start), end: Math.min(day.end, interval.end),
  })).filter(interval => interval.end > interval.start) ?? [];
  // Match the path's hourly anchors and constant tails before gaps/end of day.
  const temperatureStops = temperatureIntervals.flatMap((interval, index) => {
    const color = temperatureColor(interval.value, temperature!.unit);
    const stops = [{ time: interval.start, color }];
    if (temperatureIntervals[index + 1]?.start !== interval.end) stops.push({ time: interval.end, color });
    return stops;
  });
  return <div className={styles.chartFrame}>
    <div className={styles.axisUnits}><span>{config.unit}</span>{amount && <span>{amount.label} ({amount.unit})</span>}</div>
    <div className={styles.plotRow}>
      <div className={styles.yAxis} aria-hidden="true">{config.unit && [config.maximum, (config.maximum + config.minimum) / 2, config.minimum].map((n, i) => <span key={i}>{Math.round(n)}</span>)}</div>
      <svg className={styles.plot} viewBox="0 0 1000 200" preserveAspectRatio="none" role="img" aria-labelledby={`${id}-title ${id}-desc`}
        onPointerEnter={event => { dragBounds.current = event.currentTarget.getBoundingClientRect(); }}
        onPointerLeave={() => { if (dragging.current == null) dragBounds.current = null; }}
        onPointerDown={event => { dragBounds.current = event.currentTarget.getBoundingClientRect(); dragging.current = event.pointerId; event.currentTarget.setPointerCapture(event.pointerId); inspect(event); }}
        onPointerMove={inspect} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={() => { dragging.current = null; }}>
        <title id={`${id}-title`}>{day.date} forecast: {config.series.map(s => s.label).join(', ')}</title>
        <desc id={`${id}-desc`}>Local calendar day. Straight lines connect adjacent forecast readings; gaps indicate unavailable data. Hover or drag to inspect values. Use arrow keys while the chart is focused. Amount bars span their original accumulation intervals.</desc>
        {temperature && <defs>
          <linearGradient id={`${id}-temperature`} gradientUnits="userSpaceOnUse" x1="0" x2="1000" y1="0" y2="0" spreadMethod="pad">
            {temperatureStops.map((stop, index) => <stop key={index} offset={x(stop.time) / 1000} stopColor={stop.color} />)}
          </linearGradient>
        </defs>}
        {[0, 100, 200].map(y => <line key={y} x1="0" x2="1000" y1={y} y2={y} stroke="#ffffff" vectorEffect="non-scaling-stroke" />)}
        {day.isToday && <rect width={x(day.remainingStart)} height="200" fill="#475569" opacity=".23" />}
        {config.series.filter(s => s.bars).map(series => <g key={series.field}>{series.intervals.map(interval => {
          const left = x(Math.max(day.remainingStart, interval.start)), right = x(Math.min(day.end, interval.end));
          const height = interval.value / config.amountMaximum * 200;
          return <rect key={interval.start} x={left} width={Math.max(0, right - left - 2)} y={200 - height} height={height} fill={series.color} opacity=".38" />;
        })}</g>)}
        {config.series.filter(s => !s.bars).map(series => <path key={series.field} d={intervalPath(series.intervals, day.start, day.end, config.minimum, config.maximum, day.remainingStart)} fill="none" stroke={series.field === 'temperature' ? `url(#${id}-temperature)` : series.color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" strokeDasharray={series.dashed ? '6 4' : undefined} vectorEffect="non-scaling-stroke" />)}
        {inspectionTime != null && <line x1={x(inspectionTime)} x2={x(inspectionTime)} y1="0" y2="200" stroke="#ffffff" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
      </svg>
      <div className={styles.yAxis} aria-hidden="true">{amount && [config.amountMaximum, config.amountMaximum / 2, 0].map((n, i) => <span key={i}>{amount.unit === '%' ? Math.round(n) : n.toFixed(amount.unit === 'in' ? 2 : 1)}</span>)}</div>
    </div>
    <div className={styles.xAxis} aria-hidden="true">{[0, .25, .5, .75, 1].map(ratio => <span key={ratio}>{ratio === 1 ? 'Midnight' : localTime(day.start + (day.end - day.start) * ratio, day.timeZone).replace(':00', '')}</span>)}</div>
  </div>;
}
