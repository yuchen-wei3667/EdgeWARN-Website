'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Download } from 'lucide-react';
import { hafsTrackModel } from '@edgewarn/web-utils/models';
import { burnInText } from '@/utils/models/export/compose';
import { applyLeads, defaultModelSelection, parseAutomationParams } from '@/utils/models/export/automation';
import { automationStatus } from '@/utils/models/export/automationStatus';
import { jobProgressText } from '@/utils/models/export/job';
import { estimateCompareCost } from '@/components/ModelViewer/compare/comparePanels';
import { isComparisonPanel } from '@/components/ModelViewer/viewerComparison';
import { ExportRenderer } from '@/components/ModelViewer/export/ExportRenderer';
import { useExportEnvironment } from '@/components/ModelViewer/export/useExportEnvironment';
import { useExportRun } from '@/components/ModelViewer/export/useExportRun';
import { useStormTracks } from '@/components/ModelViewer/tracks/useStormTracks';
import type { HafsModel } from '@edgewarn/web-utils/models';
import styles from './AutomationExport.module.css';

const GUIDE_URL = '/automation/models?help=1';
const FILE_LABELS: Record<string, string> = { png: 'PNG', jpeg: 'JPEG', jpg: 'JPEG', webp: 'WebP', mp4: 'MP4', webm: 'WebM' };
const EXPIRED = 'The export was cleared after 30 minutes. Reload the page to run it again.';

/**
 * `/automation/models`: runs the export a link describes and offers the file. Scripts read `data-export-status`
 * (idle, running, done, error, cancelled), `data-export-progress`, `data-export-name` and `data-export-error` on the
 * root, then the `href` of `a#export-download`.
 */
export default function AutomationExport() {
    // The page renders on the client only, so the link is read once, here.
    const request = useMemo(() => parseAutomationParams(new URLSearchParams(window.location.search)), []);
    const { settings, leads, storm: stormParam, download, autostart, issues } = request;
    const env = useExportEnvironment();

    const fallback = useMemo(() => (settings.source.kind === 'model' ? settings.source.selection : defaultModelSelection()), [settings.source]);
    const trackModel = settings.source.kind === 'model' ? hafsTrackModel(settings.source.selection.model) : null;
    const trackModels = useMemo(() => (trackModel ? [trackModel as HafsModel] : []), [trackModel]);
    const stormTracks = useStormTracks(stormParam, trackModels);
    const hurricane = trackModel !== null;
    const noStorm = hurricane && stormTracks.listed && !stormTracks.selected;
    const tracksPending = hurricane && !!stormTracks.selected && !stormTracks.tracks.length && !stormTracks.error;

    const resolveTimes = useCallback((s: typeof settings, steps: Parameters<typeof applyLeads>[2]) => applyLeads(s, leads, steps), [leads]);
    const linkIssues = useMemo(() => [...issues, ...(env.error ? [env.error] : []), ...(noStorm ? ['No storm is available for this hurricane model right now.'] : [])], [issues, env.error, noStorm]);
    const run = useExportRun({
        settings, fallback, activeCompare: null, storm: stormTracks.selected,
        enabled: linkIssues.length === 0, strictFormat: true, resolveTimes,
    });
    const { catalog, entry, spec, result } = run;

    const runsError = !catalog.steps.length ? catalog.runs.error : null;
    const reason = run.expired ? EXPIRED : runsError ?? run.reason;
    const waiting = !runsError && !run.expired && (catalog.finding || !env.ready || tracksPending);
    const { status, progress, error } = automationStatus({
        issues: linkIssues, reason, waiting, autostart, jobState: run.jobState, running: run.running, hasResult: !!result,
    });

    const [started, setStarted] = useState(false);
    const { start } = run;
    const begin = useCallback(() => { setStarted(true); start(); }, [start]);
    const canStart = !!spec && env.ready && !tracksPending && linkIssues.length === 0;
    useEffect(() => {
        if (!autostart || started || !canStart) return;
        // Starting the export is the point of opening the link; the job runs outside React.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        begin();
    }, [autostart, canStart, started, begin]);

    const anchor = useRef<HTMLAnchorElement>(null);
    const clicked = useRef<string | null>(null);
    useEffect(() => {
        if (!download || !result || clicked.current === result.url) return;
        clicked.current = result.url;
        anchor.current?.click();
    }, [download, result]);

    const heading = useRef<HTMLHeadingElement>(null);
    useEffect(() => { heading.current?.focus(); }, [status]);

    const ext = result?.name.split('.').pop() ?? '';
    const fileLabel = FILE_LABELS[ext] ?? 'file';
    const progressLabel = run.jobState ? jobProgressText(run.jobState, FILE_LABELS[settings.format]) : 'Preparing';
    const progressStyle = { '--am-progress-value': progress } as CSSProperties;
    const summary = entry ? burnInText(entry, run.plan.times[0] ?? 0, null).title : '';
    const frames = run.plan.times.length;
    const cost = entry && isComparisonPanel(entry) ? Math.round(estimateCompareCost(entry.compare) * Math.max(frames, 1)) : null;

    let body;
    if (status === 'error') {
        body = (
            <>
                <h1 className={styles.title} ref={heading} tabIndex={-1}>{linkIssues.length ? 'This link has problems' : 'Export stopped'}</h1>
                {linkIssues.length > 1
                    ? <ul className={styles.issues}>{linkIssues.map(issue => <li key={issue}>{issue}</li>)}</ul>
                    : <p className={styles.note} data-tone="bad" role="alert">{error}</p>}
                <p className={styles.readout}>Every key and value is listed in the <a className={styles.link} href={GUIDE_URL}>usage guide</a>.</p>
            </>
        );
    } else if (status === 'done' && result) {
        body = (
            <>
                <h1 className={styles.title} ref={heading} tabIndex={-1}>{result.video ? 'Video ready' : 'Image ready'}</h1>
                <div className={styles.frame}>
                    {result.video
                        ? <video className={styles.media} src={result.url} controls loop muted playsInline aria-label="Video preview" />
                        // A blob URL of the file just made; next/image has nothing to optimise here.
                        // eslint-disable-next-line @next/next/no-img-element
                        : <img className={styles.media} src={result.url} alt={`Export preview: ${summary}`} />}
                </div>
                <p className={styles.readout}>{result.name}</p>
                <div className={styles.actions}>
                    <a id="export-download" ref={anchor} className={styles.button} data-kind="primary" href={result.url} download={result.name}>
                        <Download aria-hidden="true" />Download {fileLabel}
                    </a>
                </div>
            </>
        );
    } else if (status === 'cancelled') {
        body = (
            <>
                <h1 className={styles.title} ref={heading} tabIndex={-1}>Cancelled</h1>
                <div className={styles.actions}><button type="button" className={styles.button} onClick={begin} disabled={!canStart}>Start again</button></div>
            </>
        );
    } else if (status === 'running') {
        body = (
            <>
                <h1 className={styles.title} ref={heading} tabIndex={-1}>{run.running ? 'Generating' : 'Preparing'}</h1>
                <p className={styles.readout} aria-live="polite">{run.running ? progressLabel : reason ?? 'Preparing'}</p>
                <div className={styles.track} role="progressbar" aria-label="Export progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
                    <span className={styles.fill} style={progressStyle} />
                </div>
                {run.running && <div className={styles.actions}><button type="button" className={styles.button} onClick={run.cancel}>Cancel</button></div>}
            </>
        );
    } else {
        body = (
            <>
                <h1 className={styles.title} ref={heading} tabIndex={-1}>Ready to export</h1>
                <p className={styles.readout}>{summary}</p>
                <p className={styles.readout}>{settings.mode === 'video' ? `${frames} ${frames === 1 ? 'frame' : 'frames'} · ${(frames / settings.fps).toFixed(1)} s at ${settings.fps} fps` : 'One image'} · {run.plan.size.width} × {run.plan.size.height}{cost !== null ? ` · about ${cost} MB to read` : ''}</p>
                <div className={styles.actions}><button type="button" className={styles.button} data-kind="primary" onClick={begin} disabled={!canStart}>Start</button></div>
            </>
        );
    }

    return (
        <main className={styles.page} data-export-status={status} data-export-progress={progress.toFixed(3)} data-export-name={result?.name ?? ''} data-export-error={error}>
            <section className={styles.card} aria-label="Model export">
                <p className={styles.kicker}>EdgeWARN model export</p>
                {body}
            </section>
            {run.job && (
                <ExportRenderer
                    job={run.job} catalog={catalog} quality={env.quality} colormaps={env.colormaps}
                    tempUnit={env.tempUnit} windSpeedUnit={env.windSpeedUnit} storm={stormTracks.selected} tracks={stormTracks.tracks}
                    onState={run.onState} onDone={run.onDone} onFail={run.onFail}
                />
            )}
        </main>
    );
}
