'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { AppSettings } from '@/hooks/useSettings';
import { getModelField } from '@edgewarn/web-utils/models';
import { modelFrameId } from '@/utils/models/protocol';
import { viewerFrame } from '@/utils/models/viewerFrames';
import type { ModelFrameRef } from '../../Map/layers/models/ModelTilePipeline';
import { useMapLibreMapInstance } from '../../Map/maplibre/useMapLibreMapInstance';
import { isobarFrameRef, useModelFieldLayer } from '../../Map/maplibre/useModelFieldLayer';
import ColormapTooltip from '../../UI/DataDisplay/ColormapTooltip';
import type { useModelViewer } from '../useModelViewer';
import { runRows } from '../viewerRuns';
import { panelLook } from '../settings/panelLook';
import { DataCredit } from '../ViewerWindows';
import {
    DPROGDT_MAX, DPROGDT_MIN, RUN_SET_TITLES, STAMPS_PER_PAGE, dprogdtLimit, gridColumns, runSetUnavailable, stampPage, stampsFor, type RunSetMode,
} from './runSets';
import { useDprogdtSet } from './useRunSet';
import viewerStyles from '../ModelViewer.module.css';
import styles from './RunSets.module.css';

type Viewer = ReturnType<typeof useModelViewer>;
const NO_FRAMES: readonly ModelFrameRef[] = [];
const NO_LAYERS: [] = [];
const COUNTS = Array.from({ length: DPROGDT_MAX - DPROGDT_MIN + 1 }, (_, i) => DPROGDT_MIN + i);

/** `12/02 | 18Z`, as the panels write a valid time. */
function validText(ms: number | null): string {
    if (ms === null) return '';
    const iso = new Date(ms).toISOString();
    return `${iso.slice(5, 10).replace('-', '/')} | ${iso.slice(11, 16).replace(':00', '')}Z`;
}

interface Props {
    viewer: Viewer;
    settings: AppSettings;
}

/** dprog/dt or postage stamps in place of the panels: small linked maps of one field at the viewer's valid time. */
export function RunSetView({ viewer, settings }: Props) {
    const mode = viewer.runSet;
    const { bindRunSetMaps } = viewer;
    const [maps, setMaps] = useState<ReadonlyMap<number, MapLibreMap>>(() => new Map());
    const bind = useCallback((slot: number, map: MapLibreMap | null) => setMaps(current => {
        if ((current.get(slot) ?? null) === map) return current;
        const next = new Map(current);
        if (map) next.set(slot, map); else next.delete(slot);
        return next;
    }), []);
    // The maps join the viewer's shared camera, ordered by slot so the first one leads.
    useEffect(() => { bindRunSetMaps([...maps].sort(([a], [b]) => a - b).map(([, map]) => map)); }, [maps, bindRunSetMaps]);
    useEffect(() => () => bindRunSetMaps([]), [bindRunSetMaps]);
    if (!mode) return null;
    // The panel can change under an open set (another model, a computed product, a comparison).
    const reason = runSetUnavailable(mode.kind, viewer.dataset, viewer.product, viewer.activeCompare !== null);
    if (reason) return <><SetBar viewer={viewer} title={RUN_SET_TITLES[mode.kind]} detail={viewer.dataset.shortLabel} /><div className={styles.empty} role="status">{reason}</div></>;
    return mode.kind === 'dprogdt'
        ? <DprogdtSet viewer={viewer} mode={mode} settings={settings} bind={bind} />
        : <StampSet key={viewer.dataset.id} viewer={viewer} settings={settings} bind={bind} />;
}

interface SetProps {
    viewer: Viewer;
    settings: AppSettings;
    bind: (slot: number, map: MapLibreMap | null) => void;
}

function DprogdtSet({ viewer, mode, settings, bind }: SetProps & { mode: Extract<RunSetMode, { kind: 'dprogdt' }> }) {
    const { dataset, runs, validMs, field, product, member, threshold, model, runPin } = viewer;
    const limit = dprogdtLimit(dataset, product);
    const count = Math.min(mode.count, Math.max(DPROGDT_MIN, limit));
    const { entries, looking } = useDprogdtSet({ dataset, runs, validMs, count, fieldId: field, pin: runPin, enabled: true });
    const contourable = product === 'mean' || product === 'member' || !dataset.ensemble;
    const isobars = viewer.showIsobars && dataset.capabilities.isobars && contourable;
    const def = getModelField(field);
    const short = !looking && !runs.loading && entries.length < count;
    const bar = (
        <SetBar viewer={viewer} title={RUN_SET_TITLES.dprogdt} detail={`${dataset.shortLabel} · ${def?.label ?? field} · valid ${validText(validMs)}`}>
            <select
                className={viewerStyles.layoutSelect}
                aria-label="Runs shown"
                title="The newest runs that reach this valid time, newest first"
                value={count}
                onChange={event => viewer.setRunSet({ kind: 'dprogdt', count: Number(event.target.value) })}
            >
                {COUNTS.map(n => <option key={n} value={n} disabled={n > limit}>{n} runs</option>)}
            </select>
            {looking && <span className={styles.note} role="status">Looking up older runs…</span>}
            {short && <span className={styles.note} role="status">{entries.length} of {count} runs reach this time</span>}
        </SetBar>
    );
    const slots = Array.from({ length: count }, (_, slot) => entries[slot] ?? null);
    return (
        <>
            {bar}
            <div className={styles.grid} data-columns={gridColumns(count)}>
                {slots.map((entry, slot) => {
                    if (!entry) return <div key={slot} className={styles.placeholder}>{looking || runs.loading ? 'Finding run…' : slot === 0 ? 'No published run has a step at this time' : 'No other published run reaches this time'}</div>;
                    const frame = viewerFrame(model, product, field, entry.run.initMs, entry.minutes, { member, threshold });
                    const contours = isobars ? { frame: isobarFrameRef(model, product, entry.run.initMs, entry.minutes, member), preload: NO_FRAMES } : null;
                    const run = runRows([entry.run], dataset)[0].label;
                    return (
                        <SetTile key={slot} slot={slot} viewer={viewer} settings={settings} bind={bind} frame={frame} isobars={contours} name={`${entry.label}, run ${run}`}
                            label={<><b>{entry.label}</b> · {run}{slot === 0 && <span className={styles.tag}>Newest</span>}</>} />
                    );
                })}
            </div>
        </>
    );
}

function StampSet({ viewer, settings, bind }: SetProps) {
    const { dataset, selected, validMs, field, model } = viewer;
    const [page, setPage] = useState(0);
    const result = useMemo(() => stampsFor(dataset, selected, validMs, field), [dataset, selected, validMs, field]);
    const stamps = result.ok ? result.set.stamps : [];
    const shown = stampPage(stamps, page);
    const def = getModelField(result.ok ? result.fieldId : field);
    const paged = shown.pages > 1;
    const bar = (
        <SetBar viewer={viewer} title={RUN_SET_TITLES.stamps} credit detail={`${dataset.shortLabel} · ${def?.label ?? field} · ${result.ok ? `${result.set.label} · valid ${validText(result.set.validMs)}` : `valid ${validText(validMs)}`}`}>
            {paged && (
                <span className={styles.pager} role="group" aria-label="Members shown">
                    <button type="button" className={styles.pageButton} aria-label="Previous members" disabled={shown.page === 0} onClick={() => setPage(shown.page - 1)}><ChevronLeft aria-hidden="true" /></button>
                    <span>Members {shown.first}–{shown.last} of {stamps.length}</span>
                    <button type="button" className={styles.pageButton} aria-label="Next members" disabled={shown.page === shown.pages - 1} onClick={() => setPage(shown.page + 1)}><ChevronRight aria-hidden="true" /></button>
                </span>
            )}
            {paged && <span className={styles.note}>{STAMPS_PER_PAGE} maps at a time: each one holds a graphics context, and browsers keep only a few.</span>}
        </SetBar>
    );
    if (!result.ok) return <>{bar}<div className={styles.empty} role="status">{result.reason}</div></>;
    const { run, minutes } = result.set;
    return (
        <>
            {bar}
            <div className={styles.grid} data-columns={gridColumns(shown.items.length)}>
                {shown.items.map((stamp, slot) => (
                    <SetTile key={slot} slot={slot} viewer={viewer} settings={settings} bind={bind} small
                        frame={viewerFrame(model, 'member', result.fieldId, run.initMs, minutes, { member: stamp.member })}
                        name={stamp.label} label={<b>{stamp.label}</b>} />
                ))}
            </div>
        </>
    );
}

/** The run set's line above the maps: what it shows, its own controls, and the way back to the panels. */
function SetBar({ viewer, title, detail, credit = false, children = null }: { viewer: Viewer; title: string; detail: string; credit?: boolean; children?: ReactNode }) {
    return (
        <div className={viewerStyles.layoutBar} role="group" aria-label={title}>
            <span className={styles.title}><b>{title}</b> <span className={styles.note}>· {detail}</span></span>
            {children}
            {/* Stamps are too small to carry the credit each panel does, so the set carries it once. */}
            {credit && <div className={styles.credit}><DataCredit dataset={viewer.dataset} /></div>}
            <button type="button" className={`${viewerStyles.layoutAction} ${styles.exit}`} onClick={() => viewer.setRunSet(null)}>
                <X aria-hidden="true" />
                Back to panels
            </button>
        </div>
    );
}

interface TileProps extends SetProps {
    slot: number;
    frame: ModelFrameRef;
    isobars?: { frame: ModelFrameRef | null; preload: readonly ModelFrameRef[] } | null;
    /** What the map shows, read aloud. */
    name: string;
    label: ReactNode;
    /** A postage stamp: drawn at one device pixel per CSS pixel, with no isobars or barbs. */
    small?: boolean;
}

/** One map of a run set: the viewer's field layer at a fixed frame, with no controls of its own. */
function SetTile({ viewer, settings, bind, slot, frame, isobars = null, name, label, small = false }: TileProps) {
    const { mapContainerRef, mapInstance } = useMapLibreMapInstance(settings.mapRenderQuality, small ? { globe: true, pixelRatio: 1 } : { globe: true });
    useEffect(() => { bind(slot, mapInstance); return () => bind(slot, null); }, [bind, slot, mapInstance]);
    // The panels' look, so a set reads like the panels it stands in for.
    const look = panelLook(settings);
    const layer = useModelFieldLayer({
        map: mapInstance, model: frame.model, fieldId: frame.fieldId, frame, preloadFrames: NO_FRAMES, isobars,
        opacity: look.opacity, autoHeightContours: look.heightContours, contourLook: look.contours, colormaps: viewer.colormaps, tempUnit: viewer.units.tempUnit, windSpeedUnit: viewer.units.windSpeedUnit,
        showBarbs: false, isPlaying: false, strictFrames: true, retainPreviousFrame: true,
    });
    const id = modelFrameId(frame);
    const state = layer.failed.has(id) ? 'Not published' : layer.shownFrame !== id ? (layer.members ? `Reading members ${layer.members.done} of ${layer.members.total}` : 'Loading') : null;
    return (
        <section className={viewerStyles.panel} aria-label={name}>
            <div className={viewerStyles.panelCanvas}>
                <div ref={mapContainerRef} className={viewerStyles.panelMap} />
                <div className={styles.label}>{label}</div>
                {state && <div className={styles.state} role="status">{state}</div>}
                {!small && <div className={viewerStyles.mapCredit}><DataCredit dataset={viewer.dataset} /></div>}
            </div>
            {settings.showTooltip && <ColormapTooltip map={mapInstance} visibleLayers={NO_LAYERS} modelValueResolver={layer.getValueAt} />}
        </section>
    );
}
