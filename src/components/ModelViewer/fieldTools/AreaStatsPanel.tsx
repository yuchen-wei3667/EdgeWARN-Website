'use client';

import { useState } from 'react';
import { X } from 'lucide-react';
import { formatStat, MIN_CORNERS, type AreaSummary } from './areaStats';
import type { useAreaStats } from './useAreaStats';
import styles from './FieldTools.module.css';

interface Props {
    area: ReturnType<typeof useAreaStats>;
}

const PERCENTILE_LABELS: ReadonlyArray<[number, string]> = [[10, '10th'], [25, '25th'], [50, 'Median'], [75, '75th'], [90, '90th']];

/** Area statistics of the field on screen, beside the selected panel's map. */
export function AreaStatsPanel({ area }: Props) {
    const { status, summary, units, field, draft } = area;
    if (!area.open) return null;
    return (
        <section className={styles.area} aria-label="Area statistics">
            <div className={styles.head}>
                <div>
                    <h3 className={styles.title}>Area statistics</h3>
                    {field && <p className={styles.sub}>{field.label}{units ? ` · ${units}` : ''}</p>}
                </div>
                <button type="button" className={styles.icon} aria-label="Close area statistics" onClick={area.close}><X aria-hidden="true" /></button>
            </div>
            <div className={styles.actions}>
                <button type="button" className={styles.action} aria-pressed={area.drawing} onClick={area.start}>{area.area ? 'Redraw' : 'Draw area'}</button>
                <button type="button" className={styles.action} onClick={area.fromView}>Use view</button>
                {area.drawing && <button type="button" className={styles.action} disabled={draft.corners.length < MIN_CORNERS} onClick={area.finish}>Finish</button>}
                <button type="button" className={styles.action} disabled={!area.area && !area.drawing} onClick={area.clear}>Clear</button>
            </div>
            {area.categorical && <p className={styles.hint}>This field is a category, so it has no statistics. Pick a numeric field.</p>}
            {status === 'drawing' && <p className={styles.hint}>Click the map to add corners. Click the first corner, double-click or press Enter to finish. Backspace removes the last corner; Esc stops.</p>}
            {status === 'idle' && !area.categorical && <p className={styles.hint}>Draw an area on the map, or use the visible map.</p>}
            {status === 'loading' && <p className={styles.hint} role="status">Reading the field…</p>}
            {status === 'error' && <p className={styles.problem} role="status">{area.error}</p>}
            {/* Keyed by field: a new field clears its threshold, and the box with it. */}
            {summary && <Summary key={area.fieldKey ?? ''} summary={summary} units={units} threshold={area.threshold} onThreshold={area.setThreshold} />}
        </section>
    );
}

interface SummaryProps {
    summary: AreaSummary;
    units: string;
    threshold: number | null;
    onThreshold: (value: number | null) => void;
}

function Summary({ summary, units, threshold, onThreshold }: SummaryProps) {
    const { stats, histogram, coverage } = summary;
    const [text, setText] = useState(threshold === null ? '' : String(threshold));
    if (stats.count === 0) return <p className={styles.hint} role="status">No cell of this field lies inside the area.</p>;
    const rows: Array<[string, string]> = [
        ['Cells', stats.count.toLocaleString('en-US')],
        ['Area km²', Math.round(stats.areaKm2).toLocaleString('en-US')],
        ['Mean', formatStat(stats.mean)],
        ['Std dev', formatStat(stats.stdDev)],
        ['Min', formatStat(stats.min)],
        ['Max', formatStat(stats.max)],
        ...PERCENTILE_LABELS.map(([p, label]): [string, string] => [label, formatStat(stats.percentiles[p] ?? null)]),
    ];
    if (stats.missing > 0) rows.push(['No data', stats.missing.toLocaleString('en-US')]);
    const peak = histogram ? Math.max(...histogram.fractions) : 0;
    return (
        <>
            <dl className={styles.grid}>
                {rows.map(([label, value]) => <div key={label} className={styles.row}><dt>{label}</dt><dd>{value}</dd></div>)}
            </dl>
            <label className={styles.coverage}>
                Area at or above
                <input
                    className={styles.input}
                    type="number"
                    step="any"
                    inputMode="decimal"
                    value={text}
                    placeholder={formatStat(stats.percentiles[50] ?? null).replace(/,/g, '')}
                    onChange={(event) => {
                        setText(event.target.value);
                        const value = event.target.value.trim() === '' ? NaN : Number(event.target.value);
                        onThreshold(Number.isFinite(value) ? value : null);
                    }}
                />
                {units}
                {coverage !== null && <output>{formatStat(coverage * 100)}% · {Math.round(coverage * stats.areaKm2).toLocaleString('en-US')} km²</output>}
            </label>
            {histogram && (
                <figure className={styles.chart}>
                    <div className={styles.bars} role="img" aria-label={`Histogram of ${histogram.counts.length} bins from ${formatStat(histogram.edges[0])} to ${formatStat(histogram.edges[histogram.edges.length - 1])} ${units}, by area`}>
                        {histogram.fractions.map((fraction, k) => (
                            <div
                                key={k}
                                className={styles.bar}
                                data-over={threshold !== null && histogram.edges[k] >= threshold}
                                style={{ height: `${peak > 0 ? (fraction / peak) * 100 : 0}%` }}
                                title={`${formatStat(histogram.edges[k])} to ${formatStat(histogram.edges[k + 1])} ${units}: ${formatStat(fraction * 100)}% of the area`}
                            />
                        ))}
                    </div>
                    <figcaption className={styles.axis}><span>{formatStat(histogram.edges[0])}</span><span>{units}</span><span>{formatStat(histogram.edges[histogram.edges.length - 1])}</span></figcaption>
                </figure>
            )}
        </>
    );
}
