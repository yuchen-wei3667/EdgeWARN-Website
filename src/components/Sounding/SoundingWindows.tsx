'use client';

import { useState, type FormEvent } from 'react';
import { SOUNDING_COMPARE_MAX_EXTRA } from '@/config/sounding';
import type { ComparePlan } from '@/utils/sounding/compare';
import type { Column, ColumnSeries, ParcelKey, StormMotion } from '@/utils/sounding/types';
import type { WindSpeedUnit } from '@edgewarn/web-utils/met';
import { SOUNDING_SHORTCUTS } from '../Map/keyboard/shortcutRegistry';
import { keyName } from '../Map/keyboard/shortcutOverlayModel';
import { LocationMap } from './LocationMap';
import {
    byteLabel, coordinateLabel, dayHourLabel, formatNumber, fromDisplayTemp, modelOptions, PARCEL_KEYS, PARCEL_NAMES, STORM_MOTION_CHOICES,
    toDisplayTemp, withPointEdit, editCount, type ProfileEdit,
} from './soundingModel';
import type { RaobOverlay } from './useRaob';
import type { ModelStore } from './useSoundingSession';
import styles from './Sounding.module.css';

const WIND_UNITS: readonly WindSpeedUnit[] = ['kts', 'mph', 'km/h'];
const LAT_LIMIT = 90;
const LON_LIMIT = 180;

/* ---- Location ---- */

interface LocationProps {
    point: { lat: number; lon: number } | null;
    cell: { lat: number; lon: number } | null;
    distanceKm: number | null;
    onPick: (lat: number, lon: number) => void;
}

export function LocationBody({ point, cell, distanceKm, onPick }: LocationProps) {
    const [latText, setLatText] = useState(point ? point.lat.toFixed(3) : '');
    const [lonText, setLonText] = useState(point ? point.lon.toFixed(3) : '');
    const [seen, setSeen] = useState(point);
    // The fields follow the point when a click on the map moves it.
    if (point !== seen && (point?.lat !== seen?.lat || point?.lon !== seen?.lon)) {
        setSeen(point);
        setLatText(point ? point.lat.toFixed(3) : '');
        setLonText(point ? point.lon.toFixed(3) : '');
    }
    const lat = Number(latText);
    const lon = Number(lonText);
    const valid = latText.trim() !== '' && lonText.trim() !== '' && Math.abs(lat) <= LAT_LIMIT && Math.abs(lon) <= LON_LIMIT;
    const submit = (event: FormEvent) => { event.preventDefault(); if (valid) onPick(lat, lon); };
    return (
        <div className={styles.windowBody}>
            <LocationMap point={point} cell={cell} onPick={onPick} />
            <form className={styles.coordinateForm} onSubmit={submit}>
                <label className={styles.field}><span>Latitude</span><input className={styles.input} inputMode="decimal" value={latText} onChange={(e) => setLatText(e.target.value)} /></label>
                <label className={styles.field}><span>Longitude</span><input className={styles.input} inputMode="decimal" value={lonText} onChange={(e) => setLonText(e.target.value)} /></label>
                <button type="submit" className={styles.button} disabled={!valid}>Move</button>
            </form>
            <p className={styles.note}>
                {point ? (cell
                    ? `The sounding is for the model cell centred at ${coordinateLabel(cell.lat, cell.lon)}${distanceKm !== null ? `, ${distanceKm.toFixed(1)} km from the point` : ''}.`
                    : 'Reading the model cell…') : 'Click the map or type coordinates to choose a point.'}
            </p>
            <p className={styles.credit}>Map © OpenFreeMap, © OpenMapTiles, data from OpenStreetMap.</p>
        </div>
    );
}

/* ---- Parcels and display ---- */

interface ParcelsProps {
    parcel: ParcelKey;
    onParcel: (key: ParcelKey) => void;
    showVirtual: boolean;
    onVirtual: (on: boolean) => void;
    showWetBulb: boolean;
    onWetBulb: (on: boolean) => void;
    tempUnit: 'C' | 'F';
    onTempUnit: (unit: 'C' | 'F') => void;
    windSpeedUnit: WindSpeedUnit;
    onWindUnit: (unit: WindSpeedUnit) => void;
    stormMotion: StormMotion | undefined;
    onMotion: (motion: StormMotion | undefined) => void;
    /** The profile as read, before any edit; null while there is none. */
    column: Column | null;
    edit: ProfileEdit | null;
    onEdit: (edit: ProfileEdit | null | ((previous: ProfileEdit | null) => ProfileEdit | null)) => void;
    modified: boolean;
    onReset: () => void;
}

export function ParcelsBody(props: ParcelsProps) {
    const { parcel, onParcel, tempUnit, windSpeedUnit, stormMotion, column, edit, modified } = props;
    const shownT = column ? (edit?.t[0] ?? column.t[0]) : null;
    const shownTd = column ? (edit?.td[0] ?? column.td[0]) : null;
    const count = editCount(edit);
    const commit = (which: 't' | 'td') => (text: string) => {
        const value = Number(text);
        if (text.trim() === '' || !Number.isFinite(value)) return;
        props.onEdit((previous) => withPointEdit(previous, which, 0, fromDisplayTemp(value, tempUnit)));
    };
    return (
        <div className={styles.windowBody}>
            <fieldset className={styles.fieldset}>
                <legend>Parcel on the chart</legend>
                <div className={styles.choiceRow} role="radiogroup" aria-label="Parcel">
                    {PARCEL_KEYS.map((key, k) => (
                        <button key={key} type="button" role="radio" aria-checked={parcel === key} className={styles.choice} onClick={() => onParcel(key)}>
                            {PARCEL_NAMES[key]}<kbd>{k + 1}</kbd>
                        </button>
                    ))}
                </div>
            </fieldset>
            <div className={styles.toggles}>
                <label className={styles.toggle}><input type="checkbox" checked={props.showVirtual} onChange={(e) => props.onVirtual(e.target.checked)} />Virtual temperature</label>
                <label className={styles.toggle}><input type="checkbox" checked={props.showWetBulb} onChange={(e) => props.onWetBulb(e.target.checked)} />Wet bulb</label>
            </div>
            <fieldset className={styles.fieldset}>
                <legend>Storm motion</legend>
                <select className={styles.select} aria-label="Storm motion" value={stormMotion?.kind ?? 'bunkers-right'} onChange={(e) => {
                    const kind = e.target.value;
                    const choice = STORM_MOTION_CHOICES.find((c) => c.kind === kind);
                    if (choice) props.onMotion({ kind: choice.kind });
                }}>
                    {STORM_MOTION_CHOICES.map((c) => <option key={c.kind} value={c.kind}>{c.label}</option>)}
                    {stormMotion?.kind === 'user' && <option value="user">Dragged on the hodograph</option>}
                </select>
            </fieldset>
            <fieldset className={styles.fieldset}>
                <legend>Surface</legend>
                <div className={styles.fieldRow}>
                    <NumberField label={`Temperature (°${tempUnit})`} value={shownT === null ? null : toDisplayTemp(shownT, tempUnit)} disabled={!column} onCommit={commit('t')} />
                    <NumberField label={`Dewpoint (°${tempUnit})`} value={shownTd === null ? null : toDisplayTemp(shownTd, tempUnit)} disabled={!column} onCommit={commit('td')} />
                </div>
                <p className={styles.note}>Drag any dot on the Skew-T profile, or type surface values. On the chart, Up and Down pick a level, Tab reaches its points, Left and Right move one. The parameters recompute here in your browser.</p>
            </fieldset>
            <fieldset className={styles.fieldset}>
                <legend>Units</legend>
                <div className={styles.fieldRow}>
                    <select className={styles.select} aria-label="Temperature unit" value={tempUnit} onChange={(e) => props.onTempUnit(e.target.value === 'F' ? 'F' : 'C')}>
                        <option value="F">{'°'}F</option><option value="C">{'°'}C</option>
                    </select>
                    <select className={styles.select} aria-label="Wind speed unit" value={windSpeedUnit} onChange={(e) => props.onWindUnit(WIND_UNITS.find((u) => u === e.target.value) ?? 'kts')}>
                        {WIND_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                    </select>
                </div>
            </fieldset>
            <div className={styles.resetRow}>
                {modified && <span className={styles.chip} data-tone="warn">Edited, {count} {count === 1 ? 'point' : 'points'}</span>}
                <button type="button" className={styles.button} disabled={!modified && stormMotion === undefined} onClick={props.onReset}>Reset to model<kbd>R</kbd></button>
            </div>
        </div>
    );
}

function NumberField({ label, value, disabled, onCommit }: { label: string; value: number | null; disabled: boolean; onCommit: (text: string) => void }) {
    const shown = value === null ? '' : formatNumber(value, 1);
    const [draft, setDraft] = useState<string | null>(null);
    return (
        <label className={styles.field}>
            <span>{label}</span>
            <input
                className={styles.input}
                inputMode="decimal"
                disabled={disabled}
                value={draft ?? shown}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={() => { if (draft !== null) onCommit(draft); setDraft(null); }}
                onKeyDown={(e) => { if (e.key === 'Enter') { onCommit(e.currentTarget.value); setDraft(null); } }}
            />
        </label>
    );
}

/* ---- Compare models ---- */

interface CompareProps {
    primary: string;
    selected: readonly string[];
    onChange: (models: string[]) => void;
    plan: ComparePlan | null;
    max: number;
}

export function CompareBody({ primary, selected, onChange, plan, max }: CompareProps) {
    const options = modelOptions().filter((o) => o.id !== primary);
    const entry = (id: string) => plan?.entries.find((e) => e.model === id);
    const full = selected.length >= max;
    return (
        <div className={styles.windowBody}>
            <p className={styles.note}>Overlay up to {max} more {max === 1 ? 'model' : 'models'} on the same point and valid time. Each model uses its own nearest cell. A model with no step at the valid time shows nothing for it.</p>
            <ul className={styles.modelList}>
                {options.map((option) => {
                    const checked = selected.includes(option.id);
                    const found = entry(option.id);
                    const reason = option.reason ?? (found && !found.ok ? found.reason : null);
                    const disabled = reason !== null || (!checked && full);
                    return (
                        <li key={option.id} className={styles.modelRow}>
                            <label className={styles.toggle} data-disabled={disabled}>
                                <input type="checkbox" checked={checked} disabled={disabled} onChange={() => onChange(checked ? selected.filter((m) => m !== option.id) : [...selected, option.id])} />
                                <span>{option.label}</span>
                            </label>
                            {reason && <span className={styles.modelReason}>{reason}</span>}
                            {!reason && found?.ok && <span className={styles.modelReason}>{found.distanceKm.toFixed(1)} km from the point</span>}
                        </li>
                    );
                })}
            </ul>
            {plan?.refusal && <p className={styles.problemText} role="alert">{plan.refusal}</p>}
            {plan && plan.dropped.length > 0 && <p className={styles.note}>Only {max} extra models are shown; the rest were left out.</p>}
            {max < SOUNDING_COMPARE_MAX_EXTRA && <p className={styles.note}>Phones compare up to {max}.</p>}
        </div>
    );
}

/* ---- Export ---- */

interface ExportProps { disabled: boolean; onProfile: () => void; onTable: () => void }

export function ExportBody({ disabled, onProfile, onTable }: ExportProps) {
    return (
        <div className={styles.windowBody}>
            <button type="button" className={styles.button} disabled={disabled} onClick={onProfile}>Download profile (CSV)</button>
            <button type="button" className={styles.button} disabled={disabled} onClick={onTable}>Download parameters (CSV)</button>
            <p className={styles.note}>The profile is every level with its derived values, under lines that name the source, run, valid time and cell. A surface edit is included and marked.</p>
        </div>
    );
}

/* ---- Data source ---- */

interface SourceProps { series: ColumnSeries | null; store: ModelStore | null; label: string; raob: RaobOverlay }

const launchLabel = (ms: number, main: boolean): string => `${dayHourLabel(ms)}${main ? '' : ' (some stations)'}`;

function RaobSection({ raob }: { raob: RaobOverlay }) {
    const { status, station, launchMs } = raob;
    return (
        <fieldset className={styles.fieldset}>
            <legend>Observed sounding</legend>
            <label className={styles.toggle}>
                <input type="checkbox" checked={raob.enabled} onChange={(e) => raob.setEnabled(e.target.checked)} />Overlay a radiosonde
            </label>
            {raob.enabled && (
                <>
                    <div className={styles.fieldRow}>
                        <label className={styles.field}>
                            <span>Station, nearest first</span>
                            <select className={styles.select} value={station?.station.id ?? ''} disabled={raob.stations.length === 0} onChange={(e) => raob.chooseStation(e.target.value)}>
                                {raob.stations.map(({ station: s, km }) => <option key={s.id} value={s.id}>{s.id.replace(/^_/, '')} {s.name}, {Math.round(km)} km</option>)}
                            </select>
                        </label>
                    </div>
                    <div className={styles.fieldRow}>
                        <label className={styles.field}>
                            <span>Launch, nearest the valid time first</span>
                            <select className={styles.select} value={launchMs ?? ''} disabled={raob.launches.length === 0} onChange={(e) => raob.chooseLaunch(Number(e.target.value))}>
                                {raob.launches.map((l) => <option key={l.ms} value={l.ms}>{launchLabel(l.ms, l.main)}</option>)}
                            </select>
                        </label>
                    </div>
                    {status === 'loading' && <p className={styles.note} role="status">Reading the radiosonde…</p>}
                    {status === 'ready' && station && launchMs !== null && (
                        <p className={styles.note} role="status">Plotted: {station.station.id.replace(/^_/, '')}, {dayHourLabel(launchMs)}. Drawn in lilac on the Skew-T and the hodograph.</p>
                    )}
                    {status === 'empty' && <p className={styles.note} role="status">{raob.message} Try another launch or station. Soundings post about one to two hours after the launch.</p>}
                    {status === 'error' && (
                        <>
                            <p className={styles.problemText} role="alert">{raob.message}</p>
                            <button type="button" className={styles.button} onClick={raob.retry}>Try again</button>
                        </>
                    )}
                </>
            )}
        </fieldset>
    );
}

export function SourceBody({ series, store, label, raob }: SourceProps) {
    return (
        <div className={styles.windowBody}>
            {series ? (
                <dl className={styles.facts}>
                    <div><dt>Model</dt><dd>{label}</dd></div>
                    <div><dt>Copy</dt><dd>{series.derivedFrom ?? 'Open-Meteo'}</dd></div>
                    <div><dt>Run</dt><dd>{dayHourLabel(series.initMs)}</dd></div>
                    <div><dt>Cell</dt><dd>{coordinateLabel(series.cell.lat, series.cell.lon)} (i {series.cell.i}, j {series.cell.j})</dd></div>
                    <div><dt>Steps read</dt><dd>{store?.columns.size ?? 0} of {series.validTimes.length}</dd></div>
                    <div><dt>Transferred</dt><dd>{byteLabel(store?.bytes ?? 0)} in {store?.requests ?? 0} requests</dd></div>
                    <div><dt>Run complete</dt><dd>{series.complete ? 'Yes' : 'Still being written'}</dd></div>
                </dl>
            ) : <p className={styles.note}>Nothing has been read yet.</p>}
            {store && store.notes.length > 0 && <ul className={styles.noteList}>{store.notes.map((note) => <li key={note}>{note}</li>)}</ul>}
            <RaobSection raob={raob} />
            <p className={styles.credit}>
                <a href="https://open-meteo.com" target="_blank" rel="noreferrer">Weather data by Open-Meteo.com</a> (CC BY 4.0), read straight from its public bucket in your browser. EdgeWARN Core is not needed.
                {raob.enabled && <> Observed soundings from the <a href="https://mesonet.agron.iastate.edu/" target="_blank" rel="noreferrer">Iowa Environmental Mesonet</a>.</>}
            </p>
        </div>
    );
}

/* ---- Keyboard shortcuts ---- */

export function HelpBody() {
    return (
        <dl className={styles.keys}>
            {SOUNDING_SHORTCUTS.map((def) => (
                <div key={def.id} className={styles.keyRow}>
                    <dt>{def.label}</dt>
                    <dd>{def.keys.map((key) => <kbd key={key}>{keyName(key)}</kbd>)}</dd>
                </div>
            ))}
        </dl>
    );
}
