'use client';

import { useEffect, useId, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { ChevronRight, Play, Plus, Volume2 } from 'lucide-react';
import { updateSetting, updateSettings, type AppSettings, type LayerOpacityDefaults } from '@/hooks/useSettings';
import { MAP_ALERT_SEVERITIES, type MapAlertSeverity } from '@/components/Map/layers/nws/alertSeverities';
import { colorTableUnits, saveColorTableSetting, useColorTableSettings } from '@/components/Map/hooks/useColorTables';
import { createFallbackNexradColormap, getNexradValueRange, resolveNexradColormap } from '@/components/Map/layers/nexrad/nexradProducts';
import { resolveProductColormap } from '@/components/Map/utils/colormapResolution';
import { MAX_PAL_BYTES, colorTableKey, colorTableType, readColorTable } from '@/utils/colormaps/colorTables';
import { playTone, initAudioContext, TONE_DURATION_MS, type AlertTone } from '@/utils/helpers/audio';
import { cachedDataBytes, clearCachedData } from '@/utils/storage/cachedData';
import { generateEndpointName, getSavedEndpoints, probeEndpoint, saveEndpoint } from '@/utils/api/endpoint-cache';
import { DEFAULT_API_BASE_URL } from '@/utils/api/defaultBaseUrl';
import { resetDesktopHint } from '@/components/Map/ui/mobile/desktopHint';
import { resetModelsSeen } from '@/components/Map/ui/SideRail';
import type { Colormap, ConnectionStatus, NexradProduct } from '@/types';
import type { LocationTrackingStatus } from '@/components/Map/hooks/useLocationAlertState';
import type { SettingItem } from './settingsModel';
import styles from './settings.module.css';

/** What every page's rows need that is not a setting. */
export interface PageEnv {
    /** The page's query to keep as "My view". */
    currentView: () => string;
    /** Runs the first-visit tour (desktop); it starts once the window has closed. */
    onReplayTour?: () => void;
}

/** What the map's own rows (location, alerts, servers, colour tables) also need. */
export interface SettingsEnv extends PageEnv {
    location: {
        manual: boolean;
        name: string;
        status: LocationTrackingStatus;
        onUseGps: () => void;
    };
    dismissedCount: number;
    onRestoreDismissed: () => void;
    connection: {
        apiUrl: string;
        status: ConnectionStatus;
        error: string | null;
        connect: (apiUrl: string) => void;
    };
    /** The map's colormap catalog, imported tables included. */
    colormaps: Colormap[];
}

export interface RowContext<E extends PageEnv = PageEnv> {
    settings: AppSettings;
    env: E;
    phone: boolean;
    terms: readonly string[];
    /** The footer says "Saved" for a moment. */
    saved: () => void;
    /** Opens a page a level further down. */
    openPage: (page: string, opener: HTMLElement) => void;
    /** The line under a page's link. */
    pageSummary: (page: string) => string;
    /** The tour runs when the window closes. */
    queueTour: () => void;
    /** Facts the section summaries share: the cache size and the server name. */
    cacheMb: number | null;
    setCacheMb: (mb: number | null) => void;
}

type MapRowContext = RowContext<SettingsEnv>;
const isMapContext = (ctx: RowContext): ctx is MapRowContext => 'connection' in ctx.env;

const TRANSIENT_MS = 1600;
const MB = 1024 * 1024;

/** The label with every search term marked. */
function Highlight({ text, terms }: { text: string; terms: readonly string[] }) {
    if (terms.length === 0) return <>{text}</>;
    const escaped = terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const parts = text.split(new RegExp(`(${escaped.join('|')})`, 'ig'));
    return <>{parts.map((part, i) => (i % 2 === 1 ? <mark key={i} className={styles.mark}>{part}</mark> : part))}</>;
}

/** A label that changes for a moment after a press ("Tips reset"), then comes back. */
function useTransient(): [string | null, (text: string, ms?: number) => void] {
    const [text, setText] = useState<string | null>(null);
    const timer = useRef<number | null>(null);
    useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);
    const show = (next: string, ms = TRANSIENT_MS) => {
        setText(next);
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setText(null), ms);
    };
    return [text, show];
}

/** CSS gradient of a colormap's stops, for the ramp beside each colour table. */
function rampOf(colormap: Colormap | null): string {
    const stops = colormap?.thresholds.filter((t) => (t.alpha ?? 1) > 0) ?? [];
    if (stops.length < 2) return 'transparent';
    const low = stops[0].value;
    const span = stops[stops.length - 1].value - low || 1;
    return `linear-gradient(90deg, ${stops.map((t) => `rgb(${t.rgb.join(' ')}) ${(((t.value - low) / span) * 100).toFixed(1)}%`).join(', ')})`;
}

function tableColormap(source: 'nexrad' | 'mrms', product: string, colormaps: Colormap[]): Colormap | null {
    const custom = colormaps.find((c) => c.type === colorTableType(source, product));
    if (custom) return custom;
    return source === 'nexrad'
        ? resolveNexradColormap(product as NexradProduct, colormaps) ?? createFallbackNexradColormap(product as NexradProduct)
        : resolveProductColormap(product, colormaps);
}

function Row({ item, ctx, wide, description, tone, children }: { item: SettingItem; ctx: RowContext; wide?: boolean; description?: ReactNode; tone?: 'error'; children: ReactNode }) {
    const id = useId();
    const text = description ?? item.description;
    return (
        <div className={styles.row} data-wide={wide ?? item.wide ?? false} data-row={item.id} role="group" aria-labelledby={`${id}-l`}>
            <span className={styles.label} id={`${id}-l`}>
                <Highlight text={item.label} terms={ctx.terms} />
                {text && <span className={styles.description} data-tone={tone}>{text}</span>}
            </span>
            {children}
        </div>
    );
}

function Segment<V>({ label, options, value, onChange }: { label: string; options: readonly { label: string; value: V }[]; value: V; onChange: (value: V) => void }) {
    return (
        <div className={styles.segment} role="group" aria-label={label}>
            {options.map((option) => (
                <button key={option.label} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)}>{option.label}</button>
            ))}
        </div>
    );
}

function Slider({ label, value, min = 0, max = 100, step = 5, unit, onInput, onCommit }: {
    label: string; value: number; min?: number; max?: number; step?: number; unit: string;
    onInput: (value: number) => void; onCommit: () => void;
}) {
    return (
        <div className={styles.range}>
            <input type="range" min={min} max={max} step={step} value={value} aria-label={label}
                onChange={(event) => onInput(Number(event.target.value))} onPointerUp={onCommit} onKeyUp={onCommit} />
            <output>{value}{unit}</output>
        </div>
    );
}

/* ─── the rows ─── */

function ToggleRow({ item, ctx }: { item: SettingItem; ctx: RowContext }) {
    const key = item.setting!;
    const [on, off] = item.onOff ?? [true, false];
    const checked = ctx.settings[key] === on;
    return (
        <Row item={item} ctx={ctx}>
            <button type="button" role="switch" className={styles.toggle} aria-checked={checked} aria-label={item.label}
                onClick={() => updateSetting(key, (checked ? off : on) as never)} />
        </Row>
    );
}

function SegmentRow({ item, ctx }: { item: SettingItem; ctx: RowContext }) {
    const key = item.setting!;
    return (
        <Row item={item} ctx={ctx}>
            <Segment label={item.label} options={item.options!} value={ctx.settings[key]} onChange={(value) => updateSetting(key, value as never)} />
        </Row>
    );
}

function RangeRow({ item, ctx }: { item: SettingItem; ctx: RowContext }) {
    const key = item.setting!;
    return (
        <Row item={item} ctx={ctx}>
            <Slider label={item.label} value={ctx.settings[key] as number} min={item.min} max={item.max} step={item.step} unit={item.unit ?? ''}
                onInput={(value) => updateSetting(key, value as never)} onCommit={ctx.saved} />
        </Row>
    );
}

function ChipsRow({ item, ctx }: { item: SettingItem; ctx: RowContext }) {
    const shown = ctx.settings.mapAlertSeverities;
    const toggle = (level: MapAlertSeverity) => {
        const next = shown.includes(level) ? shown.filter((l) => l !== level) : MAP_ALERT_SEVERITIES.filter((l) => l === level || shown.includes(l));
        updateSetting('mapAlertSeverities', next);
    };
    return (
        <Row item={item} ctx={ctx} description="By the alert's NWS severity">
            <div className={styles.chips}>
                {MAP_ALERT_SEVERITIES.map((level) => (
                    <button key={level} type="button" className={styles.chip} aria-pressed={shown.includes(level)} onClick={() => toggle(level)}>
                        {level}
                    </button>
                ))}
            </div>
        </Row>
    );
}

function LocationRow({ item, ctx }: { item: SettingItem; ctx: MapRowContext }) {
    const { manual, name, status, onUseGps } = ctx.env.location;
    const [transient, show] = useTransient();
    const error = !manual && (status.error || status.permission === 'denied');
    const description = manual ? `${name}, set by hand`
        : status.error ? status.error
            : status.permission === 'denied' ? 'Location access is blocked in this browser'
                : status.isTracking ? 'From this device' : 'From this device when alerts are on';
    return (
        <Row item={item} ctx={ctx} description={description} tone={error ? 'error' : undefined}>
            <div className={styles.buttons}>
                <button type="button" className={styles.button} disabled={!manual && status.isTracking}
                    onClick={() => { onUseGps(); show('Asking for location'); ctx.saved(); }}>
                    {transient ?? (!manual && status.isTracking ? 'Using GPS' : 'Use GPS')}
                </button>
            </div>
        </Row>
    );
}

function ToneRow({ item, ctx }: { item: SettingItem; ctx: RowContext }) {
    const [transient, show] = useTransient();
    const sound = ctx.settings.enableAlertSounds;
    const test = () => {
        initAudioContext();
        if (sound) playTone(ctx.settings.alertTone, ctx.settings.alertVolume);
        show(sound ? 'Playing' : 'Sounds off', sound ? Math.max(TONE_DURATION_MS[ctx.settings.alertTone], 900) : 900);
    };
    return (
        <Row item={item} ctx={ctx}>
            <div className={styles.withButton}>
                <Segment label="Tone" options={item.options as { label: string; value: AlertTone }[]} value={ctx.settings.alertTone} onChange={(tone) => updateSetting('alertTone', tone)} />
                <button type="button" className={styles.button} onClick={test}>
                    {transient ? <Volume2 aria-hidden="true" /> : <Play aria-hidden="true" />}
                    {transient ?? 'Test'}
                </button>
            </div>
        </Row>
    );
}

function DismissedRow({ item, ctx }: { item: SettingItem; ctx: MapRowContext }) {
    const n = ctx.env.dismissedCount;
    return (
        <Row item={item} ctx={ctx} description={n ? `${n} hidden until they expire or for an hour` : 'None hidden'}>
            <button type="button" className={styles.button} disabled={!n} onClick={() => { ctx.env.onRestoreDismissed(); ctx.saved(); }}>Restore</button>
        </Row>
    );
}

function SaveViewRow({ item, ctx }: { item: SettingItem; ctx: RowContext }) {
    const key = item.setting!;
    const savedOnce = ctx.settings[key] !== null;
    return (
        <Row item={item} ctx={ctx}>
            <button type="button" className={styles.button}
                onClick={() => updateSettings({ [key]: ctx.env.currentView(), [item.startup!]: 'saved' })}>
                {savedOnce ? 'Save again' : 'Save this view'}
            </button>
        </Row>
    );
}

const OPACITY_ROWS: Array<[keyof LayerOpacityDefaults, string]> = [
    ['radar', 'Radar'], ['model', 'Models'], ['satellite', 'Satellite'], ['stormProb', 'StormProb'], ['alertFill', 'Alert fill'],
];

function OpacitiesRow({ item, ctx }: { item: SettingItem; ctx: RowContext }) {
    const ops = ctx.settings.layerOpacity;
    return (
        <Row item={item} ctx={ctx}>
            <div className={styles.table}>
                {OPACITY_ROWS.map(([key, label]) => (
                    <div key={key} className={styles.tableRow}>
                        <span>{label}</span>
                        <Slider label={`${label} opacity`} value={ops[key]} unit="%"
                            onInput={(value) => updateSetting('layerOpacity', { ...ctx.settings.layerOpacity, [key]: value })} onCommit={ctx.saved} />
                    </div>
                ))}
            </div>
        </Row>
    );
}

function SubpageRow({ item, ctx }: { item: SettingItem; ctx: RowContext }) {
    return (
        <button type="button" className={styles.subRow} onClick={(event) => ctx.openPage(item.page!, event.currentTarget)}>
            <span className={styles.label}>
                <Highlight text={item.label} terms={ctx.terms} />
                <span className={styles.description}>{ctx.pageSummary(item.page!)}</span>
            </span>
            <ChevronRight className={`${styles.icon} ${styles.chevron}`} aria-hidden="true" />
        </button>
    );
}

function ColorTableRowView({ item, ctx }: { item: SettingItem; ctx: MapRowContext }) {
    const { source, product } = item.table!;
    const key = colorTableKey(source, product);
    const setting = useColorTableSettings()[key];
    const fileRef = useRef<HTMLInputElement>(null);
    const [message, setMessage] = useState<string | null>(null);
    const colormap = tableColormap(source, product, ctx.env.colormaps);

    const onFile = async (file: File | undefined) => {
        if (!file) return;
        if (file.size > MAX_PAL_BYTES) { setMessage(`${file.name} is larger than a colour table.`); return; }
        let text: string;
        try { text = await file.text(); } catch { setMessage(`${file.name} could not be read.`); return; }
        const table = { fileName: file.name, text };
        const read = readColorTable(table, source, product, colorTableUnits(source, product));
        if (!read.ok) { setMessage(read.message); return; }
        saveColorTableSetting(key, { table });
        setMessage(read.warning);
        ctx.saved();
    };

    return (
        <Row item={item} ctx={ctx} description={message ?? setting?.table?.fileName ?? 'Built in'} tone={message && !setting?.table ? 'error' : undefined}>
            <div className={styles.withButton}>
                <div className={styles.ramp} style={{ '--st-ramp': rampOf(colormap) } as CSSProperties} aria-hidden="true" />
                <div className={styles.buttons}>
                    {setting?.table && (
                        <button type="button" className={styles.button} onClick={() => { saveColorTableSetting(key, { table: null }); setMessage(null); ctx.saved(); }}>Use default</button>
                    )}
                    <button type="button" className={styles.button} aria-label={`Import a .pal colour table for ${item.label}`} onClick={() => fileRef.current?.click()}>Import</button>
                    <input ref={fileRef} className={styles.file} type="file" accept=".pal,.txt,text/plain" tabIndex={-1} aria-hidden="true"
                        onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; void onFile(file); }} />
                </div>
            </div>
        </Row>
    );
}

function RangeTextRow({ item, ctx }: { item: SettingItem; ctx: MapRowContext }) {
    const [min, max] = getNexradValueRange('DBZH', tableColormap('nexrad', 'DBZH', ctx.env.colormaps));
    return (
        <Row item={item} ctx={ctx}>
            <span className={styles.value}>{`${min.toLocaleString('en-US').replace('-', '−')} to ${max} dBZ`}</span>
        </Row>
    );
}

function CacheRow({ item, ctx }: { item: SettingItem; ctx: RowContext }) {
    const [busy, setBusy] = useState(false);
    const { setCacheMb } = ctx;
    useEffect(() => {
        let live = true;
        void cachedDataBytes().then((bytes) => { if (live) setCacheMb(bytes === null ? null : Math.round(bytes / MB)); });
        return () => { live = false; };
    }, [setCacheMb]);
    const clear = async () => {
        setBusy(true);
        await clearCachedData();
        const bytes = await cachedDataBytes();
        setCacheMb(bytes === null ? 0 : Math.round(bytes / MB));
        setBusy(false);
        ctx.saved();
    };
    const mb = ctx.cacheMb;
    return (
        <Row item={item} ctx={ctx}>
            <button type="button" className={styles.button} disabled={busy || mb === 0} onClick={() => void clear()}>
                {busy ? 'Clearing' : mb === null ? 'Clear' : `Clear ${mb} MB`}
            </button>
        </Row>
    );
}

function TipsRow({ item, ctx }: { item: SettingItem; ctx: RowContext }) {
    const [tour, showTour] = useTransient();
    const [tips, showTips] = useTransient();
    return (
        <Row item={item} ctx={ctx}>
            <div className={styles.buttons}>
                {ctx.env.onReplayTour && !ctx.phone && (
                    <button type="button" className={styles.button} disabled={tour !== null} onClick={() => { ctx.queueTour(); showTour('Starts when you close'); }}>
                        {tour ?? 'Replay tour'}
                    </button>
                )}
                <button type="button" className={styles.button} disabled={tips !== null} onClick={() => { resetDesktopHint(); resetModelsSeen(); showTips('Tips reset'); ctx.saved(); }}>
                    {tips ?? 'Reset tips'}
                </button>
            </div>
        </Row>
    );
}

function KeysRow({ item, ctx }: { item: SettingItem; ctx: RowContext }) {
    return (
        <Row item={item} ctx={ctx}>
            <kbd className={styles.kbd}>?</kbd>
        </Row>
    );
}

/* ─── servers ─── */

interface Server { url: string; name: string; host: string }

const STATUS_TEXT: Record<ConnectionStatus, string> = {
    online: 'Connected',
    degraded: 'Connected, some services are down',
    connecting: 'Connecting',
    offline: 'Not connected',
    idle: 'Not connected yet',
    standalone: 'Not connected, showing MRMS only',
};

function serverList(): Server[] {
    const saved = getSavedEndpoints().filter((e) => e.apiUrl !== DEFAULT_API_BASE_URL);
    return [
        { url: DEFAULT_API_BASE_URL, name: 'EdgeWARN', host: 'Default server' },
        ...saved.map((e) => ({ url: e.apiUrl, name: e.name, host: (() => { try { return new URL(e.apiUrl).host; } catch { return e.apiUrl; } })() })),
    ];
}

/** The server's name for the Data and storage summary. */
export function serverNameFor(apiUrl: string): string {
    return serverList().find((s) => s.url === apiUrl)?.name ?? 'Custom server';
}

function ServersRow({ ctx }: { ctx: MapRowContext }) {
    const { apiUrl, status, error, connect } = ctx.env.connection;
    const [servers, setServers] = useState<Server[]>(serverList);
    const [ms, setMs] = useState<Record<string, number | null | 'probing'>>({});
    const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
    const inputId = useId();

    const probe = (url: string) => {
        setMs((all) => ({ ...all, [url]: 'probing' }));
        return probeEndpoint(url).then((result) => { setMs((all) => ({ ...all, [url]: result })); return result; });
    };
    useEffect(() => {
        let live = true;
        for (const server of serverList()) {
            void probeEndpoint(server.url).then((result) => { if (live) setMs((all) => ({ ...all, [server.url]: result })); });
        }
        return () => { live = false; };
    }, []);

    const choose = async (server: Server) => {
        if (server.url === apiUrl) return;
        setMessage({ text: `Asking ${server.name}…`, error: false });
        const result = await probe(server.url);
        if (result === null) {
            setMessage({ text: `${server.name} did not answer, so the map stays on its server.`, error: true });
            return;
        }
        setMessage(null);
        connect(server.url);
        ctx.saved();
    };

    const add = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const input = event.currentTarget.elements.namedItem('server') as HTMLInputElement;
        const value = input.value.trim().replace(/\/$/, '');
        let parsed: URL;
        try { parsed = new URL(value); } catch { setMessage({ text: 'That is not a web address.', error: true }); return; }
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') { setMessage({ text: 'The address must start with https://', error: true }); return; }
        if (window.location.protocol === 'https:' && parsed.protocol === 'http:') { setMessage({ text: 'This page is secure, so the server must use https://', error: true }); return; }
        saveEndpoint({ name: generateEndpointName(value), apiUrl: value });
        setServers(serverList());
        void probe(value);
        input.value = '';
        setMessage(null);
        ctx.saved();
    };

    const latency = (url: string) => {
        const value = ms[url];
        return value === undefined || value === 'probing' ? '…' : value === null ? 'No answer' : `${value} ms`;
    };

    return (
        <>
            <div role="radiogroup" aria-label="Data server">
                {servers.map((server) => (
                    <button key={server.url} type="button" role="radio" className={styles.server} aria-checked={server.url === apiUrl} onClick={() => void choose(server)}>
                        <span className={styles.radio} aria-hidden="true" />
                        <span>
                            <span className={styles.serverName}>{server.name}</span>
                            <span className={styles.serverHost}>{server.url === apiUrl ? `${server.host} · ${STATUS_TEXT[status]}` : server.host}</span>
                        </span>
                        <span className={styles.value}>{latency(server.url)}</span>
                    </button>
                ))}
            </div>
            <form className={styles.add} onSubmit={add}>
                <label htmlFor={inputId} className="sr-only">Server address</label>
                <input id={inputId} name="server" type="url" placeholder="https://your-server" autoComplete="off" required />
                <button type="submit" className={styles.button}><Plus aria-hidden="true" />Add</button>
                {(message || error) && <p role="status" data-tone={(message?.error ?? true) ? 'error' : undefined}>{message?.text ?? error}</p>}
                <p>Saved servers stay on this device. The map switches only after the server answers.</p>
            </form>
        </>
    );
}

/** The rows only the map has, which read the map's own environment. */
function MapRowView({ item, ctx }: { item: SettingItem; ctx: MapRowContext }) {
    switch (item.kind) {
        case 'location': return <LocationRow item={item} ctx={ctx} />;
        case 'dismissed': return <DismissedRow item={item} ctx={ctx} />;
        case 'colorTable': return <ColorTableRowView item={item} ctx={ctx} />;
        case 'rangeText': return <RangeTextRow item={item} ctx={ctx} />;
        case 'servers': return <ServersRow ctx={ctx} />;
        default: return null;
    }
}

/** One row, by kind. */
export function SettingRowView({ item, ctx }: { item: SettingItem; ctx: RowContext }) {
    if (ctx.phone && item.desktopOnly) return null;
    switch (item.kind) {
        case 'toggle': return <ToggleRow item={item} ctx={ctx} />;
        case 'segment': return <SegmentRow item={item} ctx={ctx} />;
        case 'range': return <RangeRow item={item} ctx={ctx} />;
        case 'chips': return <ChipsRow item={item} ctx={ctx} />;
        case 'tone': return <ToneRow item={item} ctx={ctx} />;
        case 'saveView': return <SaveViewRow item={item} ctx={ctx} />;
        case 'opacities': return <OpacitiesRow item={item} ctx={ctx} />;
        case 'subpage': return <SubpageRow item={item} ctx={ctx} />;
        case 'cache': return <CacheRow item={item} ctx={ctx} />;
        case 'tips': return <TipsRow item={item} ctx={ctx} />;
        case 'keys': return <KeysRow item={item} ctx={ctx} />;
        default: return isMapContext(ctx) ? <MapRowView item={item} ctx={ctx} /> : null;
    }
}
