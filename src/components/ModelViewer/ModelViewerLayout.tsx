'use client';

import { useState, type ReactNode } from 'react';
import { Camera, CloudSun, Crosshair, Database, Keyboard, MapPin, Menu, Settings, X } from 'lucide-react';
import { fieldsForModel, getModelField, VIEWER_MODEL_IDS, type ModelFieldDef } from '@edgewarn/web-utils/models';
import type { WindSpeedUnit } from '@edgewarn/web-utils/met';
import { SideRail, type RailButtonDef, type RailLook } from '../Map/ui/SideRail';
import { FloatingWindowLayer, type FloatingWindowDefinition } from '../Map/ui/floating';
import { ModelPicker, ModelRunPicker } from '../Map/ui/models/ModelsWindow';
import { ForecastStepBar } from './ForecastStepBar';
import { HelpBody, HostBody, ViewerModelsBody } from './ViewerWindows';
import type { AppSettings } from '@/hooks/useSettings';
import { ViewerPanel } from './ViewerPanel';
import {
    viewerRailBadge, viewerRailDetail, viewerRailEntries, viewerRailKey, viewerRailName, type ViewerWindowId,
} from './viewerRail';
import type { useModelViewer } from './useModelViewer';
import styles from './ModelViewer.module.css';
import { PointAnalysisPanel } from './PointAnalysisPanel';
import { EnsemblePanel } from './ensemble/EnsemblePanel';
import { MemberControl } from './ensemble/MemberControl';
import { HurricaneBlock } from './tracks/HurricaneBlock';
import { CompareLauncher } from './compare/CompareLauncher';
import { ComparePanelEditor } from './compare/ComparePanelEditor';
import { PlaybackHeadsUp } from './compare/PlaybackHeadsUp';
import { RaobLauncher } from './raob/RaobLauncher';
import { estimateCompareCost } from './compare/comparePanels';
import { ExportStudio } from './export/ExportStudio';
import { LocationsPanel } from './locations/LocationsPanel';
import { RunSetLauncher } from './runSets/RunSetLauncher';
import { RunSetView } from './runSets/RunSetView';
import { useRunSetLegend } from './runSets/useRunSet';
import { FieldToolsBody } from './fieldTools/FieldToolsBody';
import { AddLayerBanner, PanelLayers } from './layers/PanelLayers';
import { layerBlockReason, layerChoices, legendLines, overlayProductOf } from './layers/panelLayers';
import { MapToolbar } from '../UI/MapControls/MapToolbar';
import { StormPathTool } from '../UI/MapControls/StormPathTool';
import { DistanceTool } from '../UI/MapControls/DistanceTool';
import { CircleTool } from '../UI/MapControls/CircleTool';
import { ReliefControl } from '../UI/MapControls/ReliefControl';
import { ViewerSettings } from './settings/ViewerSettings';
import { usePointPopup } from './usePointPopup';
import { CrossSectionTool } from './crossSection/CrossSectionTool';
import { CrossSectionPanel } from './crossSection/CrossSectionPanel';
import type { SectionLine } from '@/utils/models/crossSection';
import { MODEL_CONTOUR_STYLE } from '@/config/modelContourStyle';

const ICONS: Record<ViewerWindowId, RailButtonDef<ViewerWindowId>['icon']> = {
    models: CloudSun,
    locations: MapPin,
    connection: Database,
    help: Keyboard,
    point: Crosshair,
    export: Camera,
    settings: Settings,
};

const TITLES: Record<ViewerWindowId, string> = {
    models: 'Models',
    locations: 'Locations',
    connection: 'Data host',
    help: 'Keyboard shortcuts',
    point: 'Meteogram',
    export: 'Export',
    settings: 'Settings',
};

interface Props {
    viewer: ReturnType<typeof useModelViewer>;
    settings: AppSettings;
    isPhone: boolean;
    tempUnit: 'C' | 'F';
    windSpeedUnit: WindSpeedUnit;
}

/** The `/models` page: the interactive map's shell (rail, floating windows, map, bottom bar) driven by forecast steps. */
export function ModelViewerLayout({ viewer, settings, isPhone, tempUnit, windSpeedUnit }: Props) {
    const {
        dataset, model, product, field, runPin, runs, cells, index, lastPublished, chip, railState, layer,
        isDrawable, colormaps, playing, windows, sheet,
    } = viewer;
    const [dismissed, setDismissed] = useState(false);
    const [sectionLine, setSectionLine] = useState<SectionLine | null>(null);
    const runSetLegend = useRunSetLegend(viewer);
    usePointPopup(viewer, !viewer.runSet);
    const stack = viewer.layerStack;
    const lines = legendLines([
        { def: getModelField(field), field, draw: stack.draw, interval: stack.interval },
        ...stack.overlays.flatMap(o => (o.layer ? [{ def: o.def, field: o.layer.field, draw: o.draw, interval: o.interval, hidden: o.layer.hidden }] : [])),
    ], MODEL_CONTOUR_STYLE.fieldLines);
    const entries = viewerRailEntries();
    const toItem = ({ item, label }: { item: ViewerWindowId; label: string }): RailButtonDef<ViewerWindowId> => ({ item, label, icon: ICONS[item] });
    const look = (item: ViewerWindowId, label: string): RailLook => ({
        key: viewerRailKey(item),
        badge: viewerRailBadge(item, railState),
        name: viewerRailName(item, label, railState),
        detail: viewerRailDetail(item, railState),
    });
    const host = dataset.bucket.replace(/^https?:\/\//, '');

    // "Add layer" turns the field browser into the layer picker: a pick adds a layer in the product layers read.
    const adding = viewer.layerStack.adding;
    const layerProduct = overlayProductOf(product);
    const layerBlocked = (def: ModelFieldDef) => layerBlockReason(def.id, layerChoices(fieldsForModel(model, layerProduct), field, viewer.layerStack.layers, model), field, viewer.layerStack.layers);
    const modelsBody = (layout: 'window' | 'phone') => (
        <ViewerModelsBody
            dataset={dataset}
            product={adding ? layerProduct : product}
            fieldId={field}
            onSelect={adding ? viewer.layerStack.addLayer : viewer.setField}
            colormaps={colormaps}
            tempUnit={tempUnit}
            windSpeedUnit={windSpeedUnit}
            layout={layout}
            tools={<FieldToolsBody viewer={viewer} />}
            // On a desktop the layers open from the panel's title; a phone has no title bar, so they stay in the sheet.
            stack={<>{adding && <AddLayerBanner viewer={viewer} />}{layout === 'phone' && <PanelLayers viewer={viewer} />}</>}
            blockedReason={adding ? layerBlocked : undefined}
        />
    );
    const bodies: Record<ViewerWindowId, ReactNode> = {
        models: modelsBody(isPhone ? 'phone' : 'window'),
        locations: <LocationsPanel viewer={viewer} />,
        connection: <HostBody dataset={dataset} unreachable={railState.hostUnreachable} host={host} />,
        help: <HelpBody />,
        point: <PointAnalysisPanel viewer={viewer} tempUnit={tempUnit} windSpeedUnit={windSpeedUnit} />,
        // The studio is an overlay of its own, never a window or sheet body.
        export: null,
        // Nor is Settings: a docked panel on a desktop, a sheet of its own on a phone.
        settings: null,
    };

    const modelPicker = (inline: boolean) => (
        <ModelPicker inline={inline} ids={VIEWER_MODEL_IDS} grouped fieldId={field} model={model} product={product} cycle={viewer.selected ? new Date(viewer.selected.initMs).getUTCHours() : undefined} onChange={viewer.setModel} onProductChange={viewer.setProduct} memberControl={product === 'member' ? <MemberControl viewer={viewer} /> : null} />
    );
    const hurricane = <HurricaneBlock state={viewer.stormTracks} map={viewer.map} />;
    const runPicker = <ModelRunPicker runs={runs} run={runPin} model={model} onChange={viewer.pickRun} />;

    const definitions: FloatingWindowDefinition[] = [
        { id: 'point', fitContent: true, label: 'Meteogram', title: TITLES.point, icon: <Crosshair aria-hidden="true" />, children: bodies.point },
        { id: 'connection', label: 'Data host', title: TITLES.connection, icon: <Database aria-hidden="true" />, children: bodies.connection },
        { id: 'help', label: 'Keyboard shortcuts', title: TITLES.help, icon: <Keyboard aria-hidden="true" />, children: bodies.help },
    ];

    const specs = viewer.visibleIds.flatMap(id => viewer.panels[id].derived ? [viewer.panels[id].derived.compare] : []);
    const derivedFields = specs.reduce((total, spec) => total + spec.operands.length, 0);
    const derivedMegabytes = specs.reduce((total, spec) => total + estimateCompareCost(spec), 0);
    const pageNotes =[viewer.parseError, ...viewer.notes].filter((line): line is string => !!line);
    // Panel count and compare sit on the first panel's header row; with more than one panel they get a topbar line of their own.
    const ownRow = !isPhone && viewer.layout > 1;
    const layoutControls = (
        <>
            <select
                className={styles.layoutSelect}
                aria-label="Panel layout"
                title="Movement and valid time are linked across panels"
                value={viewer.layout}
                onChange={event => {
                    const count = Number(event.target.value);
                    if (count === 1 || count === 2 || count === 4) viewer.setLayout(count);
                }}
            >
                {([1, 2, 4] as const).map(count => <option key={count} value={count}>{count} {count === 1 ? 'panel' : 'panels'}</option>)}
            </select>
            <CompareLauncher viewer={viewer} />
            <RunSetLauncher viewer={viewer} />
            <RaobLauncher viewer={viewer} />
            {!viewer.runSet && <ReliefControl view={viewer.relief.view} supported={viewer.relief.supported} onChange={viewer.relief.set} />}
            {dataset.ensemble && !viewer.activeCompare && (
                <button type="button" className={styles.layoutAction} disabled={viewer.compareOverBudget} title={viewer.compareOverBudget ? 'This comparison exceeds the member download budget. Choose two panels.' : undefined} onClick={() => viewer.compareMembers(viewer.layout === 4 ? 4 : 2)}>
                    Compare members
                </button>
            )}
        </>
    );
    const sheetTabs = entries.top;
    const sheetItem: ViewerWindowId = sheet ?? 'models';

    return (
        <div className={styles.root} data-comparison={!isPhone && viewer.layout > 1}>
            <div className="ew-map-shell">
                <div className="hidden md:flex flex-col flex-shrink-0 z-30 h-full min-h-0 ew-map-sidebar-shell w-14">
                    <div className="flex flex-1 min-h-0 overflow-hidden">
                        <SideRail<ViewerWindowId>
                            isOpen={viewer.isWindowOpen}
                            onToggle={viewer.toggleWindow}
                            items={entries.top.map(toItem)}
                            bottomItems={entries.bottom.map(toItem)}
                            look={look}
                        />
                    </div>
                </div>

                {!isPhone && viewer.isWindowOpen('models') && (
                    <aside className={styles.sidebar} aria-label="Models">
                        {viewer.activeCompare ? (
                            <>
                                <div className={styles.sidebarHead} data-compare="true">
                                    <h2 className={styles.sidebarTitle}>Comparison</h2>
                                    <button type="button" className={styles.close} aria-label="Close Models" onClick={() => viewer.toggleWindow('models')}><X aria-hidden="true" /></button>
                                </div>
                                <div className={styles.sidebarBody}><ComparePanelEditor key={`${viewer.active}-${viewer.compareStarts}`} viewer={viewer} /></div>
                            </>
                        ) : (
                            <>
                                <div className={styles.sidebarHead}>
                                    <div className={styles.sidebarPicks}>{modelPicker(true)}</div>
                                    <div className={styles.sidebarPicks} data-row="true">
                                        {runPicker}
                                        <button type="button" className={styles.close} aria-label="Close Models" onClick={() => viewer.toggleWindow('models')}><X aria-hidden="true" /></button>
                                    </div>
                                </div>
                                <div className={styles.sidebarBody}><EnsemblePanel viewer={viewer} />{hurricane}{bodies.models}</div>
                            </>
                        )}
                    </aside>
                )}

                {!isPhone && viewer.isWindowOpen('locations') && (
                    <aside className={`${styles.sidebar} ${styles.dockIn}`} aria-label="Locations">
                        <div className={styles.sidebarHead} data-compare="true">
                            <h2 className={styles.sidebarTitle}>Locations<span className={styles.countBadge} aria-label={`${viewer.locations.list.length} saved`}>{viewer.locations.list.length}</span></h2>
                            <button type="button" className={styles.close} aria-label="Close Locations" onClick={() => viewer.toggleWindow('locations')}><X aria-hidden="true" /></button>
                        </div>
                        <div className={styles.sidebarBody}>{bodies.locations}</div>
                    </aside>
                )}

                <ViewerSettings open={viewer.isWindowOpen('settings')} onClose={() => viewer.toggleWindow('settings')} phone={isPhone} />

                <div className="flex flex-col flex-1 relative overflow-hidden min-w-0 ew-map-main">
                    <div className={styles.mapArea}>
                        {viewer.runSet ? <RunSetView viewer={viewer} settings={settings} /> : <>
                            {ownRow && <div className={styles.layoutBar} role="group" aria-label="Viewer layout">{layoutControls}</div>}
                            <div className={styles.panelGrid} data-layout={isPhone ? 1 : viewer.layout}>
                                {viewer.visibleIds.map((id, position) => <ViewerPanel key={id} viewer={viewer} id={id} settings={settings} isPhone={isPhone} controls={position === 0 && !ownRow ? layoutControls : null} />)}
                            </div>
                        </>}

                        {/* The main map's drawing tools, on the panel in use. */}
                        {!isPhone && !viewer.runSet && (
                            <MapToolbar layout="rail">
                                <StormPathTool map={viewer.map} />
                                <DistanceTool map={viewer.map} />
                                <CircleTool map={viewer.map} />
                                <CrossSectionTool map={viewer.map} line={sectionLine} onLine={setSectionLine} />
                            </MapToolbar>
                        )}

                        {pageNotes.length > 0 && !dismissed && (
                            <div className={styles.notice}>
                                <p className={styles.status}>
                                    {pageNotes.join(' ')}
                                    <button type="button" className={styles.link} onClick={() => setDismissed(true)}>Dismiss</button>
                                </p>
                            </div>
                        )}

                        {!isPhone && <FloatingWindowLayer windows={windows} definitions={definitions} mapShortcuts={false} />}

                        {viewer.exportOpen && <ExportStudio viewer={viewer} quality={settings.mapRenderQuality} prefer={{ format: settings.modelsExportFormat, sizeId: settings.modelsExportSize, fps: settings.modelsExportFps }} isPhone={isPhone} onClose={viewer.closeExport} />}

                        {isPhone && (
                            <>
                                <button type="button" className={styles.menuButton} aria-label="Open menu" onClick={() => viewer.toggleWindow('models')}>
                                    <Menu aria-hidden="true" />
                                </button>
                                <button type="button" className={styles.scrim} data-open={sheet !== null} aria-label="Close menu" tabIndex={-1} onClick={viewer.closeSheet} />
                                <section className={styles.sheet} data-open={sheet !== null} role="dialog" aria-label={TITLES[sheetItem]} aria-hidden={sheet === null}>
                                    <span className={styles.grip} aria-hidden="true" />
                                    <div className={styles.sheetHead}>
                                        <div className={styles.tabs} role="tablist" aria-label="Menu">
                                            {sheetTabs.map(({ item, label }) => (
                                                <button key={item} type="button" role="tab" className={styles.tab} aria-selected={sheetItem === item} onClick={() => viewer.toggleWindow(item)}>
                                                    {label}
                                                </button>
                                            ))}
                                        </div>
                                        <button type="button" className={styles.close} aria-label="Settings" onClick={() => viewer.toggleWindow('settings')}><Settings aria-hidden="true" /></button>
                                        <button type="button" className={styles.close} aria-label="Close menu" onClick={viewer.closeSheet}><X aria-hidden="true" /></button>
                                    </div>
                                    {sheetItem === 'models' && <div className={styles.picks}>{modelPicker(false)}{runPicker}<ReliefControl layout="row" view={viewer.relief.view} supported={viewer.relief.supported} onChange={viewer.relief.set} /></div>}
                                    <div className={styles.sheetBody}>{sheetItem === 'models' && <EnsemblePanel viewer={viewer} />}{sheetItem === 'models' && hurricane}{bodies[sheetItem]}</div>
                                </section>
                            </>
                        )}
                    </div>

                    {/* Docked under the map, not over it: the map shrinks to make room and keeps the line in view. */}
                    {!isPhone && !viewer.runSet && sectionLine && (
                        <CrossSectionPanel
                            map={viewer.map}
                            line={sectionLine}
                            model={model}
                            initMs={viewer.selected?.initMs ?? null}
                            validMs={viewer.validMs}
                            nextValidMs={viewer.steps.find((step) => step.published && step.validMs > (viewer.validMs ?? Infinity))?.validMs ?? null}
                            colormaps={colormaps}
                            tempUnit={tempUnit}
                            windSpeedUnit={windSpeedUnit}
                            onClose={() => setSectionLine(null)}
                        />
                    )}

                    <ForecastStepBar
                        cells={cells}
                        index={index}
                        isDrawable={(cell) => viewer.runSet !== null || isDrawable(cell.index)}
                        isPlaying={playing}
                        lastPublished={lastPublished}
                        chip={chip}
                        validMs={viewer.validMs}
                        localClock={viewer.localClock}
                        statusText={viewer.playNote}
                        onSeek={viewer.seek}
                        onStep={viewer.stepBy}
                        onTogglePlay={viewer.togglePlay}
                        colormap={runSetLegend ?? layer.displayColormap}
                        legends={runSetLegend ? [runSetLegend] : viewer.layerStack.legends}
                        lines={runSetLegend ? undefined : lines}
                        playBlocked={viewer.runSet ? 'Step through valid times; a run set does not play.' : typeof viewer.playGate === 'object' ? viewer.playGate.disabled : null}
                        headsUp={viewer.headsUp && !isPhone ? <PlaybackHeadsUp fields={derivedFields} megabytes={derivedMegabytes} onAcknowledge={viewer.acknowledgeHeadsUp} onDismiss={viewer.dismissHeadsUp} /> : null}
                    />
                </div>
            </div>
        </div>
    );
}
