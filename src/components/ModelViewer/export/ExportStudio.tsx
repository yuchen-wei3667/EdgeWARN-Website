'use client';

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { Check, ChevronDown, Copy, Download, Plus, X } from 'lucide-react';
import { EXPORT_LIMITS, EXPORT_REGION_GROUPS, EXPORT_REGIONS, EXPORT_SIZES, type ExportFormat, type ExportRegionId, type ExportSizeId } from '@/config/models/export';
import { defaultFormat, defaultSettings, exportSize, formatsFor, type ExportPreferences, type ExportSettings } from '@/utils/models/export/settings';
import { parseExportSettings, serializeExportSettings } from '@/utils/models/export/settingsParams';
import { toAutomationQuery } from '@/utils/models/export/automation';
import { extendsPastDomain, projectionReason } from '@/utils/models/export/projection';
import { burnInInsets, burnInText, headerRows } from '@/utils/models/export/compose';
import { pickVideoCodec } from '@/utils/models/export/encodeVideo';
import { isJobRunning, jobProgress, jobProgressText } from '@/utils/models/export/job';
import type { OperandSpec } from '@/utils/models/compare/types';
import { leadLabel } from '@/utils/models/viewerFrames';
import { setModalOpen } from '../../Map/keyboard/modalState';
import { ModelMenu } from '../../Map/ui/models/ModelMenu';
import type { MapRenderQuality } from '../../Map/maplibre/mapPixelRatio';
import { isComparisonPanel, plainPanel, type PanelSelection } from '../viewerComparison';
import { commonFields, estimateCompareCost, nextOperand, operandFrom } from '../compare/comparePanels';
import { BlendControls } from '../compare/BlendControls';
import { OperandRow } from '../compare/OperandRow';
import { describeSpec, fieldsForModel, panesForModel, resolveModelFieldId, getDataset, VIEWER_MODEL_IDS, type EnsembleProduct, type ModelId, firstMember, memberIds, memberLabel, offeredProducts, PRODUCT_LABELS } from '@edgewarn/web-utils/models';
import type { useModelViewer } from '../useModelViewer';
import { ExportRenderer } from './ExportRenderer';
import { useExportRun } from './useExportRun';
import { RegionMap } from './RegionMap';
import styles from './ExportStudio.module.css';
import { pad2 } from '@/utils/helpers/format';
import { prefersReducedMotion } from '@/utils/helpers/dom';

type Viewer = ReturnType<typeof useModelViewer>;
type Mode = ExportSettings['mode'];
type SourceKind = ExportSettings['source']['kind'];
type BlendSource = Extract<ExportSettings['source'], { kind: 'blend' }>;

interface Props {
    viewer: Viewer;
    quality: MapRenderQuality;
    /** What a new export starts with. */
    prefer: ExportPreferences;
    isPhone: boolean;
    onClose: () => void;
}

const OPERAND_IDS = ['a', 'b', 'c', 'd'] as const;
const MAX_BLEND = 4;
const DEFAULT_SHARE = 50;
const COPIED_MS = 2000;
const FILE_LABELS: Record<string, string> = { png: 'PNG', jpeg: 'JPEG', jpg: 'JPEG', webp: 'WebP', mp4: 'MP4', webm: 'WebM' };
const DOMAIN_VALUE = 'model-domain';
const BOX_VALUE = 'box';

/** Short valid-time label for a select: weekday, date and UTC hour. The full UTC and local line sits under the select. */
const SHORT_TIME = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' });
const shortTime = (ms: number) => `${SHORT_TIME.format(ms).replace(',', '')} UTC`;

const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' });
const dayText = (ms: number) => `${new Date(ms).getUTCDate()} ${MONTH.format(ms)}`;
/** A model cycle as `5 Nov · 01Z`. */
const cycleText = (ms: number) => `${dayText(ms)} · ${pad2(new Date(ms).getUTCHours())}Z`;

const withIds = (source: BlendSource): OperandSpec[] => source.operands.map((o, i) => ({ ...o, id: OPERAND_IDS[i] }));
const withoutId = ({ id: _id, ...rest }: OperandSpec) => rest;

/** The seed blend: the viewer's model and the next model that offers the same field, even shares. */
function seedBlend(selection: PanelSelection): BlendSource {
    const a = operandFrom('a', selection);
    const b = nextOperand({ operands: [a] });
    const operands = b ? [a, b] : [a];
    return { kind: 'blend', operands: operands.map(withoutId), weights: operands.map(() => DEFAULT_SHARE), renormalize: true };
}

/** A model switched in the studio reads its latest run and the closest field it has. */
function selectionForModel(selection: PanelSelection, model: ModelId): PanelSelection {
    const dataset = getDataset(model);
    const product = dataset.ensembles[0];
    return {
        model, product, run: 'latest', field: resolveModelFieldId(selection.field, model, product) ?? dataset.defaultField,
        showIsobars: selection.showIsobars, showBarbs: selection.showBarbs,
    };
}

function selectionForProduct(selection: PanelSelection, product: EnsembleProduct): PanelSelection {
    const dataset = getDataset(selection.model);
    const field = resolveModelFieldId(selection.field, selection.model, product) ?? fieldsForModel(selection.model, product)[0]?.id ?? dataset.defaultField;
    const { member: _member, threshold, ...rest } = selection;
    return {
        ...rest, product, field,
        ...(product === 'member' && dataset.ensemble ? { member: firstMember(dataset.ensemble) } : {}),
        ...(product === 'exceed' && threshold ? { threshold } : {}),
    };
}

function Segmented<T extends string>({ label, value, options, onChange }: {
    label: string;
    value: T;
    /** `hint` is a tooltip on the option; it is for a disabled option, saying how to enable it. */
    options: Array<{ value: T; label: string; disabled?: boolean; hint?: string }>;
    onChange: (value: T) => void;
}) {
    const uid = useId();
    const enabled = options.filter(o => !o.disabled);
    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
        if (!step) return;
        event.preventDefault();
        const at = enabled.findIndex(o => o.value === value);
        const next = enabled[(at + step + enabled.length) % enabled.length];
        onChange(next.value);
        event.currentTarget.querySelector<HTMLButtonElement>(`[data-value="${next.value}"]`)?.focus();
    };
    return (
        <div className={styles.seg} role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
            {options.map(o => {
                const button = (
                    <button
                        key={o.value} type="button" role="radio" data-value={o.value} className={styles.segOption}
                        aria-checked={o.value === value} tabIndex={o.value === value ? 0 : -1} disabled={o.disabled}
                        aria-describedby={o.hint ? `${uid}-${o.value}-hint` : undefined}
                        onClick={() => onChange(o.value)}
                    >
                        {o.label}
                    </button>
                );
                return o.hint ? (
                    <span key={o.value} className={styles.tipHost}>
                        {button}
                        <span role="tooltip" id={`${uid}-${o.value}-hint`} className={styles.tip}>{o.hint}</span>
                    </span>
                ) : button;
            })}
        </div>
    );
}

function Section({ legend, children }: { legend: string; children: ReactNode }) {
    return <fieldset className={styles.section}><legend className={styles.legend}>{legend}</legend>{children}</fieldset>;
}

function FieldSelect({ id, model, product, fields, value, onChange }: {
    id: string;
    model: ModelId;
    product: EnsembleProduct;
    fields: readonly { id: string; pane: string; shortLabel: string }[];
    value: string;
    onChange: (field: string) => void;
}) {
    return (
        <div className={styles.field}>
            <label className={styles.label} htmlFor={id}>Product</label>
            <select id={id} className={styles.select} value={value} onChange={event => onChange(event.target.value)}>
                {panesForModel(model, product).map(pane => {
                    const inPane = fields.filter(f => f.pane === pane.id);
                    return inPane.length ? <optgroup key={pane.id} label={pane.label}>{inPane.map(f => <option key={f.id} value={f.id}>{f.shortLabel}</option>)}</optgroup> : null;
                })}
            </select>
        </div>
    );
}

/** The export studio: settings on the left; the region map, the progress or the result on the right. */
export function ExportStudio({ viewer, quality, prefer, isPhone, onClose }: Props) {
    const uid = useId();
    const [seed] = useState(() => {
        const p = viewer.panels[viewer.active];
        const selection: PanelSelection = { ...plainPanel(p.selection), showIsobars: viewer.showIsobars, showBarbs: viewer.showBarbs };
        return { selection, validMs: viewer.validMs, activeCompare: viewer.activeCompare };
    });
    // A reload or a shared link brings the studio back as it was left.
    const [settings, setSettings] = useState<ExportSettings>(() => {
        const defaults = defaultSettings(seed, prefer);
        return viewer.exportText ? parseExportSettings(viewer.exportText, defaults) : defaults;
    });
    const setExportText = viewer.setExportText;
    useEffect(() => { setExportText(serializeExportSettings(settings)); }, [settings, setExportText]);
    const [blend, setBlend] = useState<BlendSource>(() => (settings.source.kind === 'blend' ? settings.source : seedBlend(seed.selection)));
    const [modelSelection, setModelSelection] = useState<PanelSelection>(() => (settings.source.kind === 'model' ? settings.source.selection : seed.selection));
    const [drawing, setDrawing] = useState(false);
    const [codec, setCodec] = useState<'MP4' | 'WebM' | null>(null);
    const update = (patch: Partial<ExportSettings>) => setSettings(s => ({ ...s, ...patch }));
    const activeCompare = viewer.activeCompare;

    // ---- source and entry ----
    const setSourceKind = (kind: SourceKind) => {
        if (kind === 'model') update({ source: { kind, selection: modelSelection } });
        else if (kind === 'blend') update({ source: blend });
        else update({ source: { kind } });
    };
    const setModel = (next: PanelSelection) => { setModelSelection(next); update({ source: { kind: 'model', selection: next } }); };
    const setBlendSource = (next: BlendSource) => { setBlend(next); update({ source: next }); };

    const storm = viewer.stormTracks.selected;
    const run = useExportRun({ settings, fallback: seed.selection, activeCompare, storm });
    const { entry, catalog, plan } = run;
    const published = useMemo(() => catalog.steps.filter(s => s.published), [catalog.steps]);
    const { times, domain, bounds } = plan;

    // An image time must be one of the steps; keep it on the nearest published one as the source changes.
    useEffect(() => {
        if (!published.length || published.some(s => s.validMs === settings.validMs)) return;
        const target = settings.validMs ?? published[0].validMs;
        const nearest = published.reduce((best, s) => (Math.abs(s.validMs - target) < Math.abs(best.validMs - target) ? s : best));
        // The steps arrive from the network after the settings, so the time is corrected once they land.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setSettings(s => ({ ...s, validMs: nearest.validMs }));
    }, [published, settings.validMs]);

    // ---- region ----
    const size = exportSize(settings.sizeId);
    // The map shows between the header and footer bands, so a region frames to that area's shape.
    const insets = burnInInsets(size, entry ? headerRows(entry, size) : 2);
    const mapAspect = size.width / (size.height - insets.top - insets.bottom);
    const regionLabel = settings.region.kind === 'preset'
        ? EXPORT_REGIONS.find(r => settings.region.kind === 'preset' && r.id === settings.region.id)?.label ?? 'Region'
        : settings.region.kind === 'model-domain' ? 'Model domain' : 'Drawn box';
    const pastDomain = domain !== null && extendsPastDomain(bounds, domain);

    // ---- output format ----
    useEffect(() => {
        if (settings.mode !== 'video') return;
        let live = true;
        Promise.resolve(pickVideoCodec({ width: size.width, height: size.height, fps: settings.fps }, { preferred: settings.format === 'webm' ? 'webm' : 'mp4' }))
            .then(choice => { if (live) setCodec(choice.container === 'mp4' ? 'MP4' : 'WebM'); })
            .catch(() => { if (live) setCodec(null); });
        return () => { live = false; };
    }, [settings.mode, settings.format, size.width, size.height, settings.fps]);

    // ---- automation link ----
    const automationQuery = toAutomationQuery(settings, { storm: entry && !isComparisonPanel(entry) && getDataset(entry.model).about.category === 'hurricane' ? storm : null });
    const [copied, setCopied] = useState(false);
    const copyLink = () => {
        if (!automationQuery) return;
        void navigator.clipboard.writeText(`${window.location.origin}/automation/models?${automationQuery}`).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), COPIED_MS);
        }, () => undefined);
    };

    // ---- the job ----
    const { job, jobState, result, expired, running, reason, cancel } = run;
    const back = run.dismiss;
    const generate = () => {
        setDrawing(false);
        run.start();
    };

    // ---- dialog: modal keys, focus in and back out, Esc, focus trap ----
    const root = useRef<HTMLElement>(null);
    const heading = useRef<HTMLHeadingElement>(null);
    useEffect(() => {
        const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setModalOpen(true);
        root.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus();
        return () => { setModalOpen(false); opener?.focus(); };
    }, []);
    const resultView = result ? 'done' : running ? 'running' : jobState && !isJobRunning(jobState) && jobState.phase !== 'done' ? 'stopped' : 'map';
    useEffect(() => { if (resultView !== 'map') heading.current?.focus(); }, [resultView]);
    const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
            event.preventDefault();
            event.stopPropagation();
            onClose();
            return;
        }
        if (event.key !== 'Tab' || !root.current) return;
        const focusable = [...root.current.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), input:not(:disabled), a[href], video[controls], [tabindex]:not([tabindex="-1"])')]
            .filter(el => el.offsetParent !== null || el === document.activeElement);
        if (!focusable.length) return;
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };

    // ---- settings column ----
    const reducedMotion = prefersReducedMotion();
    const sourceKind = settings.source.kind;
    const modelDataset = getDataset(modelSelection.model);
    const products = offeredProducts(modelDataset).filter(p => p !== 'exceed' || (modelSelection.product === 'exceed' && modelSelection.threshold));
    const blendOperands = withIds(blend);
    const blendFields = blendOperands.length ? commonFields(blendOperands) : [];
    const fieldLabel = (step: { validMs: number; minutes: number }) => `${shortTime(step.validMs)}${entry && !isComparisonPanel(entry) ? ` · ${leadLabel(step.minutes)}` : ''}`;
    const summary = entry ? burnInText(entry, settings.validMs ?? 0, null).title : '';
    const frameCount = times.length;
    const cost = entry && isComparisonPanel(entry) ? estimateCompareCost(entry.compare) * Math.max(frameCount, 1) : null;

    const changeOperand = (index: number) => (next: OperandSpec): string | null => {
        const operands = blendOperands.map((o, i) => (i === index ? next : o));
        // Every model in a blend reads the same field; a model switch keeps the closest one, so the rest follow it.
        const field = next.fieldId;
        setBlendSource({ ...blend, operands: operands.map(o => withoutId({ ...o, fieldId: resolveModelFieldId(field, o.model, o.product) ?? o.fieldId })) });
        return null;
    };
    const removeOperand = (index: number) => setBlendSource({
        ...blend, operands: blend.operands.filter((_, i) => i !== index), weights: blend.weights.filter((_, i) => i !== index),
    });
    const addOperand = () => {
        const next = nextOperand({ operands: blendOperands });
        if (!next) return;
        setBlendSource({ ...blend, operands: [...blend.operands, withoutId(next)], weights: [...blend.weights, DEFAULT_SHARE] });
    };

    const sourceSection = (
        <Section legend="Data source">
            <Segmented<SourceKind>
                label="Data source"
                value={sourceKind}
                onChange={setSourceKind}
                options={[{ value: 'model', label: 'Model' }, { value: 'blend', label: 'Blend' }, { value: 'active', label: 'Compare', disabled: !activeCompare, hint: activeCompare ? undefined : 'Set up a comparison in Compare first to export it.' }]}
            />

            {sourceKind === 'model' && (
                <>
                    <div className={styles.pair}>
                        <div className={styles.field}>
                            <span className={styles.label}>Model</span>
                            <ModelMenu model={modelSelection.model} ids={VIEWER_MODEL_IDS} onChange={model => setModel(selectionForModel(modelSelection, model))} fill />
                        </div>
                        <FieldSelect id={`${uid}-field`} model={modelSelection.model} product={modelSelection.product} fields={fieldsForModel(modelSelection.model, modelSelection.product)} value={modelSelection.field} onChange={field => setModel({ ...modelSelection, field })} />
                    </div>
                    {products.length > 1 && (
                        <div className={styles.pair}>
                            <div className={styles.field}>
                                <label className={styles.label} htmlFor={`${uid}-product`}>Ensemble product</label>
                                <select id={`${uid}-product`} className={styles.select} value={modelSelection.product} onChange={event => setModel(selectionForProduct(modelSelection, event.target.value as EnsembleProduct))}>
                                    {products.map(p => <option key={p} value={p}>{PRODUCT_LABELS[p]}</option>)}
                                </select>
                            </div>
                            {modelSelection.product === 'member' && modelDataset.ensemble && (
                                <div className={styles.field}>
                                    <label className={styles.label} htmlFor={`${uid}-member`}>Member</label>
                                    <select id={`${uid}-member`} className={styles.select} value={modelSelection.member ?? firstMember(modelDataset.ensemble)} onChange={event => setModel({ ...modelSelection, member: Number(event.target.value) })}>
                                        {memberIds(modelDataset.ensemble).map(id => <option key={id} value={id}>{memberLabel(id)}</option>)}
                                    </select>
                                </div>
                            )}
                        </div>
                    )}
                </>
            )}
            {sourceKind === 'blend' && (
                <>
                    {blendOperands.map((o, i) => (
                        <OperandRow
                            key={o.id}
                            operand={o}
                            listed
                            onChange={changeOperand(i)}
                            onRemove={blendOperands.length > 2 ? () => removeOperand(i) : undefined}
                            weight={{ percent: blend.weights[i] ?? 0, onCommit: value => setBlendSource({ ...blend, weights: blend.weights.map((w, k) => (k === i ? value : w)) }) }}
                        />
                    ))}
                    {blendOperands.length < MAX_BLEND && (
                        <button type="button" className={styles.button} onClick={addOperand}><Plus aria-hidden="true" />Add model</button>
                    )}
                    <BlendControls percent={blend.weights} renormalize={blend.renormalize} onRenormalize={renormalize => setBlendSource({ ...blend, renormalize })} />
                    {blendOperands.length > 0 && (
                        <FieldSelect
                            id={`${uid}-field`} model={blendOperands[0].model} product={blendOperands[0].product} fields={blendFields} value={blendOperands[0].fieldId}
                            onChange={field => setBlendSource({ ...blend, operands: blend.operands.map(o => ({ ...o, fieldId: field })) })}
                        />
                    )}
                </>
            )}
            {sourceKind === 'active' && activeCompare && <p className={styles.note}>Exports the comparison set in Compare: {describeSpec(activeCompare.compare).chip}.</p>}
        </Section>
    );

    const single = sourceKind === 'model';
    const cycleField = single && (
        <div className={styles.field}>
            <label className={styles.label} htmlFor={`${uid}-cycle`}>Cycle (UTC)</label>
            <select id={`${uid}-cycle`} className={styles.select} value={modelSelection.run} onChange={event => setModel({ ...modelSelection, run: event.target.value === 'latest' ? 'latest' : Number(event.target.value) })}>
                <option value="latest">{catalog.runs.newest ? `${cycleText(catalog.runs.newest.initMs)} (latest)` : 'Latest run'}</option>
                {catalog.runs.runs.filter(r => r.published > 0 && r.initMs !== catalog.runs.newest?.initMs).map(r => <option key={r.initMs} value={r.initMs}>{cycleText(r.initMs)}</option>)}
            </select>
        </div>
    );
    const stepOptions = published.map(s => <option key={s.validMs} value={s.validMs}>{fieldLabel(s)}</option>);
    const timeSection = (
        <Section legend="Forecast timing">
            {settings.mode === 'image' ? (
                <>
                    <div className={single ? styles.pair : styles.field}>
                        {cycleField}
                        <div className={styles.field}>
                            <label className={styles.label} htmlFor={`${uid}-valid`}>{single ? 'Forecast hour' : 'Valid time'}</label>
                            <select id={`${uid}-valid`} className={styles.select} value={settings.validMs ?? ''} disabled={!published.length} onChange={event => update({ validMs: Number(event.target.value) })}>
                                {published.length ? (single ? published.map(s => <option key={s.validMs} value={s.validMs}>{leadLabel(s.minutes)}</option>) : stepOptions) : <option value="">Finding steps…</option>}
                            </select>
                        </div>
                    </div>
                </>
            ) : (
                <>
                    {cycleField}
                    <div className={styles.pair}>
                        <div className={styles.field}>
                            <label className={styles.label} htmlFor={`${uid}-start`}>Start</label>
                            <select id={`${uid}-start`} className={styles.select} value={settings.range.startMs ?? ''} onChange={event => update({ range: { ...settings.range, startMs: event.target.value === '' ? null : Number(event.target.value) } })}>
                                <option value="">First step</option>
                                {stepOptions}
                            </select>
                        </div>
                        <div className={styles.field}>
                            <label className={styles.label} htmlFor={`${uid}-end`}>End</label>
                            <select id={`${uid}-end`} className={styles.select} value={settings.range.endMs ?? ''} onChange={event => update({ range: { ...settings.range, endMs: event.target.value === '' ? null : Number(event.target.value) } })}>
                                <option value="">Last step</option>
                                {stepOptions}
                            </select>
                        </div>
                    </div>
                    <div className={styles.pair}>
                        <div className={styles.field}>
                            <label className={styles.label} htmlFor={`${uid}-every`}>Use every</label>
                            <select id={`${uid}-every`} className={styles.select} value={settings.range.every} onChange={event => update({ range: { ...settings.range, every: Number(event.target.value) } })}>
                                {[1, 2, 3, 4, 6].map(n => <option key={n} value={n}>{n === 1 ? 'Every step' : `Every ${n} steps`}</option>)}
                            </select>
                        </div>
                        <div className={styles.field}>
                            <label className={styles.label} htmlFor={`${uid}-fps`}>Frame rate</label>
                            <select id={`${uid}-fps`} className={styles.select} value={settings.fps} onChange={event => update({ fps: Number(event.target.value) })}>
                                {EXPORT_LIMITS.fpsChoices.map(n => <option key={n} value={n}>{n} fps</option>)}
                            </select>
                        </div>
                    </div>
                    <p className={styles.readout} data-tone={frameCount > EXPORT_LIMITS.maxFrames ? 'bad' : undefined}>
                        {frameCount} {frameCount === 1 ? 'frame' : 'frames'} · {(frameCount / settings.fps).toFixed(1)} s at {settings.fps} fps
                        {cost !== null ? ` · about ${Math.round(cost)} MB to read` : ''}
                    </p>
                </>
            )}
        </Section>
    );

    const regionValue = settings.region.kind === 'preset' ? settings.region.id : settings.region.kind === 'box' ? BOX_VALUE : DOMAIN_VALUE;
    const chooseRegion = (value: string) => {
        setDrawing(false);
        if (value === DOMAIN_VALUE) update({ region: { kind: 'model-domain' } });
        else if (value === BOX_VALUE) setDrawing(true);
        else update({ region: { kind: 'preset', id: value as ExportRegionId } });
    };
    const mapSection = (
        <Section legend="Map and output">
            <div className={styles.field}>
                <label className={styles.label} htmlFor={`${uid}-extent`}>Geographic extent</label>
                <select id={`${uid}-extent`} className={styles.select} value={regionValue} onChange={event => chooseRegion(event.target.value)}>
                    <option value={DOMAIN_VALUE}>Model domain</option>
                    {EXPORT_REGION_GROUPS.map(group => (
                        <optgroup key={group.id} label={group.label}>
                            {EXPORT_REGIONS.filter(r => r.group === group.id).map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
                        </optgroup>
                    ))}
                    <option value={BOX_VALUE}>{settings.region.kind === 'box' ? 'Custom box' : 'Custom box (draw on map)'}</option>
                </select>
            </div>
            {(drawing || settings.region.kind === 'box') && (
                <button type="button" className={styles.chip} aria-pressed={drawing} onClick={() => setDrawing(d => !d)}>{drawing ? 'Cancel drawing' : 'Redraw box'}</button>
            )}
            {drawing && <p className={styles.note}>Drag on the map to draw the region. It keeps the output shape.</p>}
            {pastDomain && <p className={styles.note} data-tone="warn">This region extends past the model&apos;s domain. Areas without data stay blank.</p>}
            <div className={styles.field}>
                <label className={styles.label} htmlFor={`${uid}-size`}>Resolution</label>
                <select id={`${uid}-size`} className={styles.select} value={settings.sizeId} onChange={event => update({ sizeId: event.target.value as ExportSizeId })}>
                    {EXPORT_SIZES.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
            </div>
            {settings.mode === 'video' && <p className={styles.readout}>{codec ?? 'No video encoder in this browser'}</p>}
            <details className={styles.more}>
                <summary className={styles.moreHead}>Advanced settings<ChevronDown aria-hidden="true" /></summary>
                <div className={styles.field}>
                    <label className={styles.label} htmlFor={`${uid}-format`}>File type</label>
                    <select id={`${uid}-format`} className={styles.select} value={settings.format} onChange={event => update({ format: event.target.value as ExportFormat })}>
                        {formatsFor(settings.mode).map(f => <option key={f} value={f}>{FILE_LABELS[f]}</option>)}
                    </select>
                </div>
                <button type="button" className={styles.button} disabled={!automationQuery} onClick={copyLink} title={automationQuery ? undefined : 'A comparison set in Compare cannot be linked. Use Model or Blend.'}>
                    {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}{copied ? 'Link copied' : 'Copy automation link'}
                </button>
                <div className={styles.rowline}>
                    <span className={styles.label}>Projection</span>
                    <span className={styles.badge}>{projectionReason(bounds)}</span>
                </div>
            </details>
        </Section>
    );

    // ---- output pane ----
    const progressFormat = settings.mode === 'image' ? FILE_LABELS[settings.format] : codec ?? 'MP4';
    const progressValue = { '--xs-progress-value': jobState ? jobProgress(jobState) : 0 } as CSSProperties;
    const pane = resultView === 'done' && result ? (
        <div className={styles.result}>
            <div className={styles.resultTop}>
                <h3 className={styles.resultHead} ref={heading} tabIndex={-1}>{result.video ? 'Video ready' : 'Image ready'}</h3>
                <button type="button" className={styles.close} aria-label="Close preview and return to settings" onClick={back}><X aria-hidden="true" /></button>
            </div>
            <div className={styles.frame}>
                {result.video
                    ? <video className={styles.media} src={result.url} controls loop muted playsInline autoPlay={!reducedMotion} aria-label="Video preview" />
                    // A blob URL of the PNG just made; next/image has nothing to optimise here.
                    // eslint-disable-next-line @next/next/no-img-element
                    : <img className={styles.media} src={result.url} alt={`Export preview: ${regionLabel}`} />}
            </div>
            <p className={styles.readout}>{result.name}</p>
            <div className={styles.actions}>
                <button type="button" className={styles.button} onClick={back}>Back to settings</button>
                <a className={styles.button} data-kind="primary" href={result.url} download={result.name}>
                    <Download aria-hidden="true" />{`Download ${FILE_LABELS[result.name.split('.').pop() ?? ''] ?? 'file'}`}
                </a>
            </div>
        </div>
    ) : resultView === 'running' ? (
        <div className={styles.result}>
            <h3 className={styles.resultHead} ref={heading} tabIndex={-1}>Generating</h3>
            <div className={styles.progress}>
                <p className={styles.readout} aria-live="polite">{jobState ? jobProgressText(jobState, progressFormat) : 'Starting'}</p>
                <div className={styles.track} role="progressbar" aria-label="Export progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((jobState ? jobProgress(jobState) : 0) * 100)}>
                    <span className={styles.fill} style={progressValue} />
                </div>
            </div>
            <div className={styles.actions}><button type="button" className={styles.button} onClick={cancel}>Cancel</button></div>
        </div>
    ) : resultView === 'stopped' && jobState ? (
        <div className={styles.result}>
            <h3 className={styles.resultHead} ref={heading} tabIndex={-1}>{jobState.phase === 'cancelled' ? 'Cancelled' : 'Export stopped'}</h3>
            <p className={styles.note} data-tone={jobState.phase === 'error' ? 'bad' : undefined} aria-live="polite">{jobProgressText(jobState, progressFormat)}</p>
            <div className={styles.actions}><button type="button" className={styles.button} onClick={back}>Back to settings</button></div>
        </div>
    ) : (
        <>
            <RegionMap
                quality={quality} bounds={bounds} domain={domain} aspect={mapAspect} drawing={drawing}
                label={`Map of the export region: ${regionLabel}`}
                onDrawn={drawn => { setDrawing(false); update({ region: { kind: 'box', bounds: drawn } }); }}
            />
            <p className={styles.note}>The cyan frame is what the export shows. The dashed line is the model&apos;s domain.</p>
            {expired && <p className={styles.note} data-tone="warn" aria-live="polite">The last export was cleared after 30 minutes. Generate it again.</p>}
        </>
    );

    return (
        <section ref={root} className={styles.studio} data-phone={isPhone} role="dialog" aria-modal="true" aria-labelledby={`${uid}-title`} onKeyDown={onKeyDown}>
            <header className={styles.top}>
                <h2 className={styles.title} id={`${uid}-title`}>{settings.mode === 'video' ? 'Export weather video' : 'Export weather graphic'}</h2>
                <button type="button" className={styles.close} aria-label="Close export" onClick={onClose}><X aria-hidden="true" /></button>
            </header>
            <div className={styles.grid}>
                <div className={styles.left}>
                    <fieldset className={styles.form} disabled={running} aria-label="Export settings">
                        <Segmented<Mode> label="Mode" value={settings.mode} onChange={mode => update({ mode, format: mode === 'image' ? prefer.format : defaultFormat(mode) })} options={[{ value: 'image', label: 'Image' }, { value: 'video', label: 'Video' }]} />
                        {sourceSection}
                        {timeSection}
                        {mapSection}
                    </fieldset>
                    <footer className={styles.foot}>
                        <div className={styles.footRow}>
                            <span className={styles.footText}>{summary}</span>
                            <span className={styles.badge}>{size.width} × {size.height}</span>
                        </div>
                        {reason && <span className={styles.note} data-tone="warn">{reason}</span>}
                        <button type="button" className={styles.button} data-kind="primary" data-block disabled={!!reason || running} onClick={generate}>{settings.mode === 'video' ? 'Generate video' : 'Generate image'}</button>
                    </footer>
                </div>
                <div className={styles.right}>{pane}</div>
            </div>
            {job && (
                <ExportRenderer
                    job={job} catalog={catalog} quality={quality} colormaps={viewer.colormaps}
                    tempUnit={viewer.units.tempUnit} windSpeedUnit={viewer.units.windSpeedUnit} storm={storm} tracks={viewer.stormTracks.tracks}
                    onState={run.onState} onDone={run.onDone} onFail={run.onFail}
                />
            )}
        </section>
    );
}
