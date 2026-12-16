'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useSettings } from '@/hooks/useSettings';
import { analyzeSounding, fetchRaobColumn, raobPlace, recentRaobLaunches, windOnlyColumn, type RaobStation } from '@edgewarn/web-utils/met';
import { parseRaobSoundingParams, raobSoundingHref } from '@/utils/sounding/raob';
import type { Column, ParcelKey, StormMotion } from '@/utils/sounding/types';
import { MAP_PHONE_QUERY } from '../Map/breakpoints';
import { Hodograph } from './Hodograph';
import { PlateInsets } from './PlateInsets';
import { SharpPanel } from './SharpPanel';
import { SkewT, type ChartModel } from './SkewT';
import { SoundingPlate } from './SoundingPlate';
import { applyProfileEdit, dayHourLabel, editCount, withPointEdit, type ProfileEdit } from './soundingModel';
import { loadStations } from './useRaob';
import styles from './Sounding.module.css';

type Read = { key: string; column: Column } | { key: string; error: string };
type PhoneView = 'skewt' | 'hodograph' | 'parameters';

const PHONE_VIEWS: readonly { id: PhoneView; label: string }[] = [
    { id: 'skewt', label: 'Skew-T' }, { id: 'hodograph', label: 'Hodograph' }, { id: 'parameters', label: 'Parameters' },
];
const PARCEL: ParcelKey = 'sb';

/** The `/sounding/raob` page: one station's radiosonde launch as a Skew-T, hodograph and parameter panel. */
export function RaobSounding() {
    const { settings } = useSettings();
    const isPhone = useMediaQuery(MAP_PHONE_QUERY);
    // The link is read from the router, not window.location, which still holds the old URL on the render a client navigation starts.
    const router = useRouter();
    const params = useSearchParams();
    const target = useMemo(() => parseRaobSoundingParams(params), [params]);
    const [station, setStation] = useState<RaobStation | null>(null);
    const [read, setRead] = useState<Read | null>(null);
    const [attempt, setAttempt] = useState(0);
    const [cursorP, setCursorP] = useState<number | null>(null);
    const [edit, setEdit] = useState<ProfileEdit | null>(null);
    const [motion, setMotion] = useState<StormMotion | undefined>(undefined);
    const [preview, setPreview] = useState<StormMotion | null>(null);
    const [phoneView, setPhoneView] = useState<PhoneView>('skewt');

    const stationId = target?.stationId;
    const launchMs = target?.ms;
    const key = stationId !== undefined && launchMs !== undefined ? `${stationId}@${launchMs}` : null;

    useEffect(() => {
        if (!stationId) return;
        let live = true;
        loadStations().then((all) => { if (live) setStation(all.find((s) => s.id === stationId) ?? null); }, () => { /* the code alone still names the site */ });
        return () => { live = false; };
    }, [stationId]);

    useEffect(() => {
        if (!key || !stationId || launchMs === undefined) return;
        const controller = new AbortController();
        fetchRaobColumn(stationId, launchMs, controller.signal).then(
            (column) => { setEdit(null); setRead({ key, column }); },
            (error: Error) => { if (!controller.signal.aborted) setRead({ key, error: error.message }); },
        );
        return () => controller.abort();
    }, [key, stationId, launchMs, attempt]);

    const current = read && read.key === key ? read : null;
    const raw = current && 'column' in current ? current.column : null;
    const column = useMemo(() => (raw ? applyProfileEdit(raw, edit) : null), [raw, edit]);
    const analysis = useMemo(() => {
        if (!column) return null;
        try { return analyzeSounding(column, { stormMotion: preview ?? motion }); } catch { return null; }
    }, [column, motion, preview]);
    const winds = useMemo(() => (raw ? windOnlyColumn(raw) : null), [raw]);

    const code = stationId?.replace(/^_/, '') ?? '';
    const place = station ? raobPlace(station) : null;
    const launchLabel = launchMs !== undefined ? dayHourLabel(launchMs) : '';
    const title = `${code}${place ? ` ${place.place}${place.region ? `, ${place.region}` : ''}` : ''}`;
    const chartModels = useMemo<ChartModel[]>(() => (column ? [{ model: 'raob', label: `${code} observed`, column }] : []), [column, code]);
    const [openedMs] = useState(() => Date.now());
    const launches = useMemo(() => {
        const list = recentRaobLaunches(openedMs, 14).filter((l) => l.posted).map((l) => l.ms);
        return launchMs !== undefined && !list.includes(launchMs) ? [launchMs, ...list] : list;
    }, [launchMs, openedMs]);
    const units = { tempUnit: settings.tempUnit, windSpeedUnit: settings.windSpeedUnit };
    const edited = editCount(edit);

    const pickLaunch = (ms: number) => {
        if (!stationId) return;
        router.replace(raobSoundingHref(stationId, ms));
    };

    let body;
    if (!target) {
        body = (
            <div className={styles.emptyCard}>
                <h2 className={styles.emptyTitle}>Choose a radiosonde</h2>
                <p className={styles.emptyText}>Open the RAOB button in the model viewer, pick a US station and a launch time.</p>
                <Link className={styles.button} data-primary="true" href="/models">Open the model viewer</Link>
            </div>
        );
    } else if (current && 'error' in current) {
        body = (
            <div className={styles.emptyCard}>
                <h2 className={styles.emptyTitle}>No sounding for {code} at {launchLabel}</h2>
                <p className={styles.emptyText} role="alert">{current.error} Try another launch. Soundings post about 90 minutes after launch.</p>
                <button type="button" className={styles.button} data-primary="true" onClick={() => { setRead(null); setAttempt((n) => n + 1); }}>Try again</button>
            </div>
        );
    } else if (!column || !raw) {
        body = (
            <div className={styles.emptyCard}>
                <h2 className={styles.emptyTitle}>Reading {code}</h2>
                <p className={styles.emptyText} role="status">Reading the {launchLabel} launch from the Iowa Environmental Mesonet…</p>
                <progress className={styles.progress} aria-label="Reading the sounding" />
            </div>
        );
    } else {
        const skewT = (
            <SkewT
                models={chartModels} analysis={analysis} parcel={PARCEL} showVirtual={false} showWetBulb={false}
                cursorP={cursorP} onCursor={setCursorP} tempUnit={settings.tempUnit} windSpeedUnit={settings.windSpeedUnit}
                latDeg={station?.lat ?? 40} onEditPoint={(which, index, tC) => setEdit((previous) => withPointEdit(previous, which, index, tC))}
                edit={edit} baseline={raw} observed={null}
            />
        );
        const hodograph = (
            <Hodograph
                models={chartModels} analysis={analysis} cursorP={cursorP} onCursor={setCursorP} windSpeedUnit={settings.windSpeedUnit} observed={winds}
                onPreview={setPreview} onCommit={(next: StormMotion) => { setPreview(null); setMotion(next); }}
            />
        );
        const panel = <SharpPanel column={column} analysis={analysis} units={units} parcel={PARCEL} />;
        body = isPhone ? (
            <>
                <div className={styles.phoneTabs} role="tablist" aria-label="Sounding view">
                    {PHONE_VIEWS.map((view) => (
                        <button key={view.id} type="button" role="tab" className={styles.tab} aria-selected={phoneView === view.id} onClick={() => setPhoneView(view.id)}>{view.label}</button>
                    ))}
                </div>
                <div className={styles.phonePane}>
                    {phoneView === 'skewt' && skewT}
                    {phoneView === 'hodograph' && hodograph}
                    {phoneView === 'parameters' && panel}
                </div>
            </>
        ) : (
            <SoundingPlate skewT={skewT} hodograph={hodograph} insets={<PlateInsets column={column} analysis={analysis} cursorP={cursorP} />} side={panel} />
        );
    }

    return (
        <div className={styles.root} data-phone={isPhone}>
            <div className="ew-map-shell">
                <div className="flex flex-col flex-1 relative overflow-hidden min-w-0 ew-map-main">
                    <div className={styles.stage}>
                        <header className={styles.header}>
                            <Link className={styles.backLink} href="/models" aria-label="Back to the model viewer"><ArrowLeft aria-hidden="true" />Models</Link>
                            <span className={styles.headerModel}>{target ? title : 'Observed sounding'}</span>
                            {target && (
                                <select className={styles.select} aria-label="Launch time" value={launchMs} onChange={(event) => pickLaunch(Number(event.target.value))}>
                                    {launches.map((ms) => <option key={ms} value={ms}>{dayHourLabel(ms)}</option>)}
                                </select>
                            )}
                            {edited > 0 && (
                                <span className={styles.editedBadge}>
                                    <span className={styles.chip} data-tone="warn" role="status">Edited, {edited} {edited === 1 ? 'point' : 'points'}</span>
                                    <button type="button" className={styles.button} onClick={() => setEdit(null)}>Reset to observed</button>
                                </span>
                            )}
                            <span className={styles.credit}>EdgeWARN, radiosonde data via Iowa Environmental Mesonet</span>
                        </header>
                        <div className={styles.content} data-phone={isPhone}>{body}</div>
                    </div>
                </div>
            </div>
        </div>
    );
}
