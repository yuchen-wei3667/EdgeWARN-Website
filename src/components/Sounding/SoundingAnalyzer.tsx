'use client';

import { useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft, Database, Download, GitCompare, Keyboard, Menu, MapPin, SlidersHorizontal } from 'lucide-react';
import { SOUNDING_COMPARE_MAX_EXTRA, SOUNDING_COMPARE_MAX_EXTRA_PHONE } from '@/config/sounding';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useSettings } from '@/hooks/useSettings';
import { getDataset, isModelId } from '@edgewarn/web-utils/models';
import { leadLabel } from '@/utils/models/viewerFrames';
import { soundingCsv } from '@edgewarn/web-utils/met';
import type { ParcelKey, StormMotion } from '@/utils/sounding/types';
import { SOUNDING_SHORTCUTS } from '../Map/keyboard/shortcutRegistry';
import { useShortcuts } from '../Map/keyboard/useShortcuts';
import { MAP_PHONE_QUERY } from '../Map/breakpoints';
import { SideRail, type RailButtonDef, type RailLook } from '../Map/ui/SideRail';
import { FloatingWindowLayer, useFloatingWindows, type FloatingWindowDefinition } from '../Map/ui/floating';
import { clampRect, defaultRect, type FloatingWindowId, type FloatMetrics, type Rect } from '../Map/ui/floating/floatingGeometry';
import { ModelMenu } from '../Map/ui/models/ModelMenu';
import { ForecastStepBar } from '../ModelViewer/ForecastStepBar';
import { stepCells, stepChip } from '../ModelViewer/forecastStepBar';
import { Hodograph } from './Hodograph';
import { ParameterTable, type TableColumn } from './ParameterTable';
import { PlateInsets } from './PlateInsets';
import { SharpPanel } from './SharpPanel';
import { SkewT, type ChartModel, type ObservedOverlay } from './SkewT';
import { SoundingPlate } from './SoundingPlate';
import { CompareBody, ExportBody, HelpBody, LocationBody, ParcelsBody, SourceBody } from './SoundingWindows';
import { PhoneSheet, PhoneTabs, PlaybackDock, type PhoneTab, type SheetId } from './SoundingPhone';
import { downloadText } from './download';
import {
    coordinateLabel, dayHourLabel, editCount, PARCEL_KEYS, PARCEL_NAMES, soundingModelIds, tableCsv, unsupportedMessage, usualStepMinutes, withPointEdit, type TableTab,
} from './soundingModel';
import { useRaobOverlay } from './useRaob';
import { useSoundingSession } from './useSoundingSession';
import styles from './Sounding.module.css';

type SoundingWindowId = Extract<FloatingWindowId, 'location' | 'parcels' | 'export' | 'source' | 'help'> | 'compare';

const WINDOW_ORDER: readonly FloatingWindowId[] = ['location', 'compare', 'parcels', 'export', 'source', 'help'];
const RAIL: { item: SoundingWindowId; label: string; key: string; icon: RailButtonDef<SoundingWindowId>['icon'] }[] = [
    { item: 'location', label: 'Location', key: 'L', icon: MapPin },
    { item: 'compare', label: 'Compare models', key: 'C', icon: GitCompare },
    { item: 'parcels', label: 'Parcels and display', key: 'P', icon: SlidersHorizontal },
    { item: 'export', label: 'Export', key: 'E', icon: Download },
    { item: 'source', label: 'Data source', key: 'D', icon: Database },
];
const HELP: RailButtonDef<SoundingWindowId> = { item: 'help', label: 'Shortcuts', icon: Keyboard };

/** Windows open down and to the left from the top right, so none hides another's title bar. */
function placement(id: FloatingWindowId, metrics: FloatMetrics): Rect {
    const base = defaultRect(id, metrics);
    const shift = Math.max(0, WINDOW_ORDER.indexOf(id)) * metrics.barH;
    return clampRect({ ...base, x: base.x - shift, y: base.y + shift }, metrics);
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const utcClock = (ms: number): string => `${String(new Date(ms).getUTCHours()).padStart(2, '0')}${String(new Date(ms).getUTCMinutes()).padStart(2, '0')} UTC`;

/** The plate's title line: `0600 UTC NAM F000 Sounding for 41.14,-74.19 Valid Fri 30 Oct 2026 | 0600 UTC`. */
function plateTitle(initMs: number, validMs: number, model: string, lat: number, lon: number): string {
    const hours = String(Math.round((validMs - initMs) / 3_600_000)).padStart(3, '0');
    const d = new Date(validMs);
    return `${utcClock(initMs)} ${model} F${hours} Sounding for ${lat.toFixed(2)},${lon.toFixed(2)} Valid ${DAY_NAMES[d.getUTCDay()]} ${d.getUTCDate()} ${MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCFullYear()} | ${utcClock(validMs)}`;
}

const modelName = (id: string): string => (isModelId(id) ? getDataset(id).shortLabel : id);

function Card({ title, children }: { title: string; children: ReactNode }) {
    return (
        <div className={styles.emptyCard}>
            <h2 className={styles.emptyTitle}>{title}</h2>
            {children}
        </div>
    );
}

/** The /sounding page: a Skew-T, hodograph and parameter table for one point and valid time, with the model's steps below. */
export function SoundingAnalyzer() {
    const { settings, updateSetting } = useSettings();
    const isPhone = useMediaQuery(MAP_PHONE_QUERY);
    const [phoneTab, setPhoneTab] = useState<PhoneTab>('skewt');
    const [tableTab, setTableTab] = useState<TableTab>('parcels');
    const [parcel, setParcel] = useState<ParcelKey>('sb');
    const [showVirtual, setShowVirtual] = useState(false);
    const [showWetBulb, setShowWetBulb] = useState(false);
    const [cursorP, setCursorP] = useState<number | null>(null);
    const [sheet, setSheet] = useState<SheetId | null>(null);

    const maxExtra = isPhone ? SOUNDING_COMPARE_MAX_EXTRA_PHONE : SOUNDING_COMPARE_MAX_EXTRA;
    const session = useSoundingSession({ maxExtra });
    const { ctx, primary, validMs, steps, index, plan } = session;
    const windows = useFloatingWindows(session.ctx ? [] : ['location'], placement);

    const units = { tempUnit: settings.tempUnit, windSpeedUnit: settings.windSpeedUnit };
    const store = primary?.store ?? null;
    const series = store?.series ?? null;
    const dataset = ctx && isModelId(ctx.model) ? getDataset(ctx.model) : null;
    const modified = session.profileEdit !== null;
    const editedPoints = editCount(session.profileEdit);
    const rawColumn = validMs !== null ? store?.columns.get(validMs) ?? null : null;
    const primaryEntry = plan?.entries[0];
    const cell = series?.cell ?? null;
    const [lat, lon] = [ctx?.lat, ctx?.lon];
    const locationPoint = useMemo(() => (lat === undefined || lon === undefined ? null : { lat, lon }), [lat, lon]);
    const raob = useRaobOverlay(locationPoint, validMs);
    const observed = useMemo<ObservedOverlay | null>(() => (
        raob.column && raob.station && raob.launchMs !== null
            ? { column: raob.column, label: `${raob.station.station.id.replace(/^_/, '')} observed ${dayHourLabel(raob.launchMs)}` }
            : null
    ), [raob.column, raob.station, raob.launchMs]);

    const chartModels = useMemo<ChartModel[]>(
        () => session.models.flatMap((m) => (m.column ? [{ model: m.model, label: modelName(m.model), column: m.column }] : [])),
        [session.models],
    );
    const tableColumns = useMemo<TableColumn[]>(() => session.models.map((m) => ({
        model: m.model, label: modelName(m.model), analysis: m.analysis,
        note: m.store.problem ? 'Not available' : m.note, loading: m.store.loading > 0,
    })), [session.models]);

    const toggleWindow = (id: SoundingWindowId) => {
        if (!isPhone) { windows.toggle(id); return; }
        if (id === 'export' || id === 'help') return;
        setSheet((current) => (current === id ? null : id));
    };
    const resetEdits = () => { session.editProfile(null); session.commitMotion(undefined); };

    useShortcuts({
        'sounding.location': () => { toggleWindow('location'); },
        'sounding.compare': () => { toggleWindow('compare'); },
        'sounding.parcels': () => { toggleWindow('parcels'); },
        'sounding.export': () => { toggleWindow('export'); },
        'sounding.source': () => { toggleWindow('source'); },
        'sounding.parcel.sb': () => { setParcel('sb'); },
        'sounding.parcel.ml': () => { setParcel('ml'); },
        'sounding.parcel.mu': () => { setParcel('mu'); },
        'sounding.parcel.eff': () => { setParcel('eff'); },
        'sounding.reset': () => { resetEdits(); },
        'timeline.play': () => { session.togglePlay(); },
        'timeline.back': () => { session.step(-1); },
        'timeline.forward': () => { session.step(1); },
        'general.help': () => { toggleWindow('help'); },
    }, SOUNDING_SHORTCUTS);

    const exportProfile = () => {
        if (!series || !session.shown || validMs === null) return;
        const csv = soundingCsv(series, session.shown);
        const [first, ...rest] = csv.split('\n');
        const marked = modified ? [first, `# note: ${editedPoints} temperature or dewpoint ${editedPoints === 1 ? 'point was' : 'points were'} edited in the browser`, ...rest].join('\n') : csv;
        downloadText(`edgewarn-sounding-${series.model}-${new Date(validMs).toISOString().slice(0, 13).replace(/\D/g, '')}.csv`, marked);
    };
    const exportTable = () => downloadText('edgewarn-sounding-parameters.csv', tableCsv(tableColumns.map((c) => ({ label: c.label, analysis: c.analysis })), units));

    /* ---- window bodies ---- */

    const bodies: Record<SoundingWindowId, ReactNode> = {
        location: <LocationBody point={locationPoint} cell={cell} distanceKm={primaryEntry?.ok ? primaryEntry.distanceKm : null} onPick={session.setPoint} />,
        compare: ctx ? <CompareBody primary={ctx.model} selected={ctx.compare ?? []} onChange={session.setCompare} plan={plan} max={maxExtra} /> : <p className={styles.note}>Choose a point first.</p>,
        parcels: (
            <ParcelsBody
                parcel={parcel} onParcel={setParcel} showVirtual={showVirtual} onVirtual={setShowVirtual} showWetBulb={showWetBulb} onWetBulb={setShowWetBulb}
                tempUnit={settings.tempUnit} onTempUnit={(unit) => updateSetting('tempUnit', unit)}
                windSpeedUnit={settings.windSpeedUnit} onWindUnit={(unit) => updateSetting('windSpeedUnit', unit)}
                stormMotion={session.stormMotion} onMotion={session.commitMotion}
                column={rawColumn} edit={session.profileEdit} onEdit={session.editProfile} modified={modified} onReset={resetEdits}
            />
        ),
        export: <ExportBody disabled={!session.shown} onProfile={exportProfile} onTable={exportTable} />,
        source: <SourceBody series={series} store={store} label={ctx ? modelName(ctx.model) : ''} raob={raob} />,
        help: <HelpBody />,
    };
    const titles: Record<SoundingWindowId, string> = { location: 'Location', compare: 'Compare models', parcels: 'Parcels and display', export: 'Export', source: 'Data source', help: 'Keyboard shortcuts' };
    const icons = Object.fromEntries([...RAIL, { ...HELP, key: '?' }].map((r) => [r.item, r.icon])) as Record<SoundingWindowId, RailButtonDef<SoundingWindowId>['icon']>;
    const definitions: FloatingWindowDefinition[] = (Object.keys(bodies) as SoundingWindowId[]).map((id) => {
        const Icon = icons[id];
        return { id, label: titles[id], title: titles[id], icon: <Icon aria-hidden="true" />, children: bodies[id] };
    });

    const look = (item: SoundingWindowId, label: string): RailLook => {
        const key = RAIL.find((r) => r.item === item)?.key ?? (item === 'help' ? '?' : undefined);
        const lagging = item === 'source' && store && store.notes.length > 0;
        const failed = item === 'source' && !!session.problem;
        return {
            key,
            badge: failed ? { kind: 'status', tone: 'bad' } : lagging ? { kind: 'status', tone: 'warn' } : null,
            name: [label, failed ? 'the sounding could not be read' : lagging ? 'a note about the run' : null, key ? `shortcut ${key}` : null].filter(Boolean).join(', '),
            detail: failed ? 'the sounding could not be read' : lagging ? 'a note about the run' : null,
        };
    };

    /* ---- the main area ---- */

    const header = (
        <header className={styles.header}>
            {session.backHref && <Link className={styles.backLink} href={session.backHref} aria-label="Back to the model viewer"><ArrowLeft aria-hidden="true" />Models</Link>}
            {dataset && ctx && isModelId(ctx.model)
                ? <div className={styles.headerModel}><ModelMenu model={ctx.model} ids={soundingModelIds()} onChange={session.setModel} inline /></div>
                : <span className={styles.headerModel}>{ctx ? ctx.model : 'Sounding'}</span>}
            {series && validMs !== null && ctx
                ? <span className={styles.plateTitle}>{plateTitle(series.initMs, validMs, modelName(ctx.model), ctx.lat, ctx.lon)}</span>
                : ctx && <span className={styles.coordinates}>{coordinateLabel(ctx.lat, ctx.lon)}</span>}
            {series && <span className={styles.credit}>EdgeWARN, data via Open-Meteo</span>}
            {!isPhone && session.shown && primary && (
                <div className={styles.headerControls}>
                    <div className={styles.segmented} role="group" aria-label="Parcel traced on the Skew-T">
                        {PARCEL_KEYS.map((key) => (
                            <button key={key} type="button" aria-pressed={parcel === key} title={PARCEL_NAMES[key]} onClick={() => setParcel(key)}>{key.toUpperCase()}</button>
                        ))}
                    </div>
                    <button type="button" className={styles.toggle} aria-pressed={showVirtual} onClick={() => setShowVirtual(!showVirtual)}>Virtual T</button>
                    <button type="button" className={styles.toggle} aria-pressed={showWetBulb} onClick={() => setShowWetBulb(!showWetBulb)}>Wet-bulb</button>
                </div>
            )}
            {modified && (
                <span className={styles.editedBadge}>
                    <span className={styles.chip} data-tone="warn" role="status">Edited, {editedPoints} {editedPoints === 1 ? 'point' : 'points'}</span>
                    <button type="button" className={styles.button} onClick={resetEdits}>Reset to model</button>
                </span>
            )}
        </header>
    );

    let body: ReactNode;
    if (!ctx) {
        body = (
            <Card title="Pick a point">
                <p className={styles.emptyText}>Choose where to read a sounding. Click the map in the Location window, or open one from the model viewer or the map.</p>
                <button type="button" className={styles.button} data-primary="true" onClick={() => (isPhone ? setSheet('location') : windows.open('location'))}>Choose a location</button>
            </Card>
        );
    } else if (!dataset) {
        body = (
            <Card title="Unknown model">
                <p className={styles.emptyText}>{unsupportedMessage(ctx.model)}</p>
                <div className={styles.choiceRow}>{soundingModelIds().map((id) => <button key={id} type="button" className={styles.choice} onClick={() => session.setModel(id)}>{getDataset(id).shortLabel}</button>)}</div>
            </Card>
        );
    } else if (!dataset.capabilities.profiles) {
        body = (
            <Card title="No sounding for this model">
                <p className={styles.emptyText}>{unsupportedMessage(ctx.model)}</p>
                <div className={styles.choiceRow}>{soundingModelIds().map((id) => <button key={id} type="button" className={styles.choice} onClick={() => session.setModel(id)}>Use {getDataset(id).shortLabel}</button>)}</div>
            </Card>
        );
    } else if (session.problem && !rawColumn) {
        const problem = session.problem;
        body = (
            <Card title={problem.kind === 'unavailable' ? 'Sounding not available' : 'The sounding could not be read'}>
                <p className={styles.emptyText} role="alert">{problem.message}</p>
                <button type="button" className={styles.button} data-primary="true" onClick={session.retry}>Try again</button>
            </Card>
        );
    } else if (!session.shown || !primary) {
        const progress = store?.progress;
        body = (
            <Card title="Reading the sounding">
                <p className={styles.emptyText} role="status">Reading {dataset.shortLabel} at {coordinateLabel(ctx.lat, ctx.lon)} from Open-Meteo{progress && progress.total ? ` (${progress.done} of ${progress.total})` : '…'}</p>
                <progress className={styles.progress} max={progress?.total || undefined} value={progress && progress.total ? progress.done : undefined} aria-label="Reading the sounding" />
            </Card>
        );
    } else {
        const skewT = (
            <SkewT
                models={chartModels} analysis={primary.analysis} parcel={parcel} showVirtual={showVirtual} showWetBulb={showWetBulb}
                cursorP={cursorP} onCursor={setCursorP} tempUnit={settings.tempUnit} windSpeedUnit={settings.windSpeedUnit} latDeg={ctx.lat}
                onEditPoint={(which, index, tC) => session.editProfile((previous) => withPointEdit(previous, which, index, tC))}
                edit={session.profileEdit} baseline={rawColumn} observed={observed}
            />
        );
        const hodograph = (
            <Hodograph
                models={chartModels} analysis={primary.analysis} cursorP={cursorP} onCursor={setCursorP} windSpeedUnit={settings.windSpeedUnit} observed={raob.winds}
                onPreview={session.previewMotion} onCommit={(motion: StormMotion) => session.commitMotion(motion)}
            />
        );
        const table = <ParameterTable columns={tableColumns} units={units} tab={tableTab} onTab={setTableTab} parcel={parcel} stacked={isPhone} />;
        body = isPhone ? (
            <>
                <PhoneTabs tab={phoneTab} onTab={setPhoneTab} />
                <div className={styles.phonePane}>
                    {phoneTab === 'skewt' && skewT}
                    {phoneTab === 'hodograph' && hodograph}
                    {phoneTab === 'parameters' && table}
                </div>
            </>
        ) : (
            <SoundingPlate
                skewT={skewT}
                hodograph={hodograph}
                insets={<PlateInsets column={session.shown} analysis={primary.analysis} cursorP={cursorP} />}
                side={chartModels.length > 1 ? table : <SharpPanel column={session.shown} analysis={primary.analysis} units={units} parcel={parcel} onParcel={setParcel} />}
            />
        );
    }

    const statusText = session.loading && store?.progress ? `Reading ${store.progress.done} of ${store.progress.total}` : (session.loading ? 'Reading…' : null);
    const cells = useMemo(() => {
        const usual = usualStepMinutes(steps);
        return stepCells(steps, usual);
    }, [steps]);
    const lead = index >= 0 && steps[index] ? leadLabel(steps[index].minutes) : '';

    return (
        <div className={styles.root} data-phone={isPhone}>
            <div className="ew-map-shell">
                <div className="hidden md:flex flex-col flex-shrink-0 z-30 h-full min-h-0 ew-map-sidebar-shell w-14">
                    <div className="flex flex-1 min-h-0 overflow-hidden">
                        <SideRail<SoundingWindowId>
                            isOpen={(item) => windows.isOpen(item)}
                            onToggle={toggleWindow}
                            items={RAIL.map(({ item, label, icon }) => ({ item, label, icon }))}
                            bottomItems={[HELP]}
                            look={look}
                        />
                    </div>
                </div>

                <div className="flex flex-col flex-1 relative overflow-hidden min-w-0 ew-map-main">
                    <div className={styles.stage}>
                        {header}
                        {session.notes.length > 0 && <p className={styles.pageNote}>{session.notes.join(' ')}</p>}
                        <div className={styles.content} data-phone={isPhone}>{body}</div>
                        {!isPhone && <FloatingWindowLayer windows={windows} definitions={definitions} mapShortcuts={false} />}
                        {isPhone && (
                            <button type="button" className={styles.menuButton} aria-label="Open menu" onClick={() => setSheet('location')}><Menu aria-hidden="true" /></button>
                        )}
                    </div>

                    {isPhone ? (
                        <PlaybackDock times={steps.map((s) => s.validMs)} index={index} playing={session.playing} onSeek={session.seek} onTogglePlay={session.togglePlay} lead={lead} />
                    ) : (
                        <ForecastStepBar
                            cells={cells}
                            index={index}
                            isDrawable={(cell) => !!store?.columns.has(cell.hour.time)}
                            isPlaying={session.playing}
                            lastPublished={steps.length - 1}
                            chip={stepChip(ctx ? modelName(ctx.model) : '', series?.initMs ?? null, steps[index]?.minutes ?? null, validMs)}
                            validMs={validMs}
                            statusText={statusText}
                            onSeek={session.seek}
                            onStep={session.step}
                            onTogglePlay={session.togglePlay}
                            colormap={null}
                            hideLegend
                        />
                    )}
                </div>
            </div>
            {isPhone && (
                <PhoneSheet open={sheet} onSelect={setSheet} onClose={() => setSheet(null)}>
                    {sheet === 'compare' ? bodies.compare : sheet === 'parcels' ? bodies.parcels : sheet === 'source' ? bodies.source : bodies.location}
                </PhoneSheet>
            )}
        </div>
    );
}
