'use client';

import { getModelField } from '@edgewarn/web-utils/models';
import type { WindSpeedUnit } from '@edgewarn/web-utils/met';
import { pointCsv, type PointResult } from './pointAnalysis';
import type { useModelViewer } from './useModelViewer';
import { Meteogram } from './Meteogram';
import styles from './ModelViewer.module.css';
import { canReduce } from '@/utils/models/ensembleOptions';
import { memberIds, MEMBER_READ_MB } from '@edgewarn/web-utils/models';

interface Props {
    viewer: ReturnType<typeof useModelViewer>;
    tempUnit: 'C' | 'F';
    windSpeedUnit: WindSpeedUnit;
}

function download(results: PointResult[], units: Parameters<typeof pointCsv>[1], name: string) {
    const url = URL.createObjectURL(new Blob([pointCsv(results, units)], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function PointAnalysisPanel({ viewer, tempUnit, windSpeedUnit }: Props) {
    const { point, analysis, dataset, selected, field, activeSteps: steps, activeIndex: index } = viewer;
    const units = { tempUnit, windSpeedUnit };
    const def = getModelField(field)!;
    const step = steps[index];
    const errors = analysis.chartResults.filter(r => r.status === 'error');
    const fromCopy = analysis.chartResults.filter(r => r.metadata?.provenance.source === 'om').length;
    const credit = dataset.pointSeries?.credit;

    return <div className={styles.analysis}>
        {!point ? <p className={styles.analysisEmpty}>Hold on the map to view a meteogram for that location.</p> : <>
            <div className={styles.analysisHeading}>
                <div><h2>{def.label}</h2><p>{point.lat.toFixed(3)}°, {point.lng.toFixed(3)}° · {dataset.shortLabel}</p></div>
                <div className={styles.analysisActions}>
                    <button className={styles.analysisQuiet} type="button" disabled={!analysis.chartResults.length} onClick={() => download([...analysis.chartResults, ...analysis.plumeResults], units, 'edgewarn-meteogram.csv')}>Export CSV</button>
                    {viewer.sounding?.ok
                        ? <a className={styles.analysisQuiet} href={viewer.sounding.href}>Open sounding</a>
                        : <button className={styles.analysisQuiet} type="button" disabled title={viewer.sounding?.reason ?? 'A sounding is not available for this comparison.'}>Open sounding</button>}
                </div>
            </div>
            {viewer.activeCompare ? <p role="status" className={styles.status}>The meteogram is not available for a comparison yet. Select a single-model panel to read a point over time.</p> : !selected || !step ? <p role="status" className={styles.status}>Choose a published model run to view the meteogram.</p> : <>
                <div className={styles.chartRange} role="group" aria-label="Forecast range">
                    <button className={styles.analysisButton} type="button" aria-pressed={!analysis.full} onClick={() => analysis.generate(false)}>Next 48 hours</button>
                    <button className={styles.analysisButton} type="button" aria-pressed={analysis.full} onClick={() => analysis.generate(true)}>Full run</button>
                </div>
                {dataset.ensemble && (canReduce(field, dataset.id) ? <div className={styles.ensembleSection}>
                    <div className={styles.productRow} role="group" aria-label="Ensemble plume">
                        <button className={styles.chip} type="button" aria-pressed={analysis.plume === 'off'} onClick={() => analysis.setPlume('off')}>Single forecast</button>
                        <button className={styles.chip} type="button" aria-pressed={analysis.plume === 'band'} onClick={() => analysis.setPlume('band')}>Spread band</button>
                        {!viewer.isPhone && <button className={styles.chip} type="button" aria-pressed={analysis.plume === 'members'} onClick={() => analysis.setPlume('members')}>Members</button>}
                    </div>
                    <p className={styles.costLine}>Member lines: {memberIds(dataset.ensemble).length} members × {analysis.chartSteps.filter(s => s.published).length} steps, about {Math.round(memberIds(dataset.ensemble).length * analysis.chartSteps.filter(s => s.published).length * MEMBER_READ_MB)} MB. {dataset.ensemble.stats === 'computed' ? 'Spread may also require reading all members.' : 'Spread uses published mean and standard deviation when available.'}</p>
                    {analysis.plume !== 'off' && analysis.plumeResults.length < analysis.plumeTotal && <p className={styles.status} role="status">Loading ensemble: {analysis.plumeResults.length} of {analysis.plumeTotal} samples</p>}
                    {analysis.plumeResults.some(r => r.status === 'error' || r.status === 'missing') && <p className={styles.status}>Some ensemble samples are unavailable; missing values appear as gaps.</p>}
                    {analysis.plumeResults.some(r => r.metadata?.ensemble && r.metadata.ensemble.membersUsed < r.metadata.ensemble.membersExpected) && <p className={styles.status}>Incomplete: some ensemble samples use fewer than all members.</p>}
                </div> : <p className={styles.status}>Spread bands are unavailable for winds and categories.</p>)}
                {!analysis.chartDone && <p className={styles.status} role="status">Loading forecast · {analysis.chartResults.length} of {analysis.chartSteps.length} steps</p>}
                <Meteogram results={analysis.chartResults} plumeResults={analysis.plumeResults} plume={analysis.plume} steps={analysis.chartSteps} units={units} field={def} selectedMinutes={step.minutes} localClock={viewer.localClock} onSeek={minutes => {
                    const k = steps.findIndex(s => s.minutes === minutes);
                    if (k >= 0) viewer.seekPanelStep(k);
                }} />
                {fromCopy > 0 && credit && <p className={styles.costLine}>
                    {fromCopy === analysis.chartResults.length ? 'Read from' : `${fromCopy} of ${analysis.chartResults.length} steps from`} Open-Meteo&apos;s copy of this run{fromCopy < analysis.chartResults.length ? ', the rest from NOAA' : ''}. <a href={credit.url} target="_blank" rel="noreferrer">{credit.text}</a>
                </p>}
                {errors.length > 0 && <div className={styles.analysisActions}><p className={styles.status}>{errors.length} samples could not load.</p><button className={styles.analysisButton} type="button" onClick={analysis.retry}>Retry</button></div>}
            </>}
        </>}
    </div>;
}
