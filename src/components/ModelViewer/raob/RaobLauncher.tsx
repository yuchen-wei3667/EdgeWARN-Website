'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, Search, Waypoints } from 'lucide-react';
import { raobSoundingHref } from '@/utils/sounding/raob';
import { isUsRaobStation, raobPlace, recentRaobLaunches, type RaobStation } from '@edgewarn/web-utils/met';
import { loadStations } from '../../Sounding/useRaob';
import type { useModelViewer } from '../useModelViewer';
import styles from '../ModelViewer.module.css';
import { useRaobMapLayer } from './useRaobMapLayer';
import { prefersReducedMotion } from '@/utils/helpers/dom';

/** A picked station is brought to at least this zoom, so its neighbours do not crowd it. */
const FLY_ZOOM = 5;
const FLY_MS = 800;

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayLabel = (ms: number): string => { const d = new Date(ms); return `${DAY_NAMES[d.getUTCDay()]} ${d.getUTCDate()} ${MONTH_NAMES[d.getUTCMonth()]}`; };
const hourLabel = (ms: number): string => `${String(new Date(ms).getUTCHours()).padStart(2, '0')}Z`;
const code = (station: RaobStation): string => station.id.replace(/^_/, '');

type Stations = { list: RaobStation[] } | { error: string } | null;

/** The layout bar's way to an observed sounding: pick a US radiosonde site, then a launch, and the sounding page draws it. */
export function RaobLauncher({ viewer }: { viewer: ReturnType<typeof useModelViewer> }) {
    const [hoverId, setHoverId] = useState<string | null>(null);
    const [open, setOpen] = useState(false);
    const [stations, setStations] = useState<Stations>(null);
    const [query, setQuery] = useState('');
    const [station, setStation] = useState<RaobStation | null>(null);
    // The launches on offer are fixed when the menu opens, so they do not shift under a pointer.
    const [launches, setLaunches] = useState<ReturnType<typeof recentRaobLaunches>>([]);
    const [launchMs, setLaunchMs] = useState<number | null>(null);
    const root = useRef<HTMLDivElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const search = useRef<HTMLInputElement>(null);
    const back = useRef<HTMLButtonElement>(null);
    const menuId = useId();

    const close = (returnFocus: boolean) => {
        setOpen(false);
        setStation(null);
        setQuery('');
        if (returnFocus) trigger.current?.focus();
    };

    useEffect(() => {
        if (!open) return;
        // The map is part of the picker while it is open: dragging it or tapping a station must not dismiss the menu.
        const away = (event: PointerEvent) => {
            const target = event.target as Element;
            if (!root.current?.contains(target) && !target.closest('.maplibregl-map')) close(false);
        };
        const escape = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            if (station) setStation(null); else close(true);
        };
        document.addEventListener('pointerdown', away);
        document.addEventListener('keydown', escape, true);
        return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', escape, true); };
    }, [open, station]);

    // The list is read the first time the menu opens, and kept for the page.
    useEffect(() => {
        if (!open || stations) return;
        let live = true;
        loadStations().then(
            (all) => { if (live) setStations({ list: all.filter(isUsRaobStation).sort((a, b) => raobPlace(a).place.localeCompare(raobPlace(b).place)) }); },
            (error: Error) => { if (live) setStations({ error: error.message }); },
        );
        return () => { live = false; };
    }, [open, stations]);

    // Focus follows the pane that is showing.
    useEffect(() => {
        if (!open) return;
        (station ? back : search).current?.focus({ preventScroll: true });
    }, [open, station]);

    const matches = useMemo(() => {
        if (!stations || !('list' in stations)) return [];
        const needle = query.trim().toLowerCase();
        if (!needle) return stations.list;
        return stations.list.filter((s) => {
            const { place, region } = raobPlace(s);
            return `${code(s)} ${place} ${region ?? ''}`.toLowerCase().includes(needle);
        });
    }, [stations, query]);

    const days = useMemo(() => {
        const byDay = new Map<string, typeof launches>();
        for (const launch of launches) {
            const key = dayLabel(launch.ms);
            byDay.set(key, [...(byDay.get(key) ?? []), launch].sort((a, b) => a.ms - b.ms));
        }
        return [...byDay];
    }, [launches]);

    const choose = (next: RaobStation) => {
        setStation(next);
        const map = viewer.visibleMaps[0];
        if (map) {
            const calm = prefersReducedMotion();
            map.easeTo({ center: [next.lon, next.lat], zoom: Math.max(map.getZoom(), FLY_ZOOM), duration: calm ? 0 : FLY_MS });
        }
        // The newest posted launch is ready, so one more press draws the sounding.
        setLaunchMs(launches.find((l) => l.posted)?.ms ?? null);
    };
    const place = station ? raobPlace(station) : null;

    // Only the sites that match the search are on the map.
    useRaobMapLayer(viewer.visibleMaps, open, {
        stations: matches, selectedId: station?.id ?? null, hoverId,
        onPick: (id) => { const found = matches.find((s) => s.id === id); if (found) choose(found); },
    });

    return (
        <div className={styles.raob} ref={root} data-tour="models-raob">
            <button ref={trigger} type="button" className={styles.layoutAction} data-raob-trigger="true" aria-expanded={open} aria-controls={menuId} onClick={() => { if (open) { close(false); return; } setLaunches(recentRaobLaunches(Date.now())); setOpen(true); }}>
                <Waypoints aria-hidden="true" />
                RAOB
            </button>
            {open && (
                <div id={menuId} className={styles.raobMenu} role="dialog" aria-label="Observed sounding">
                    <div className={styles.raobTrack} data-step={station ? 'time' : 'station'}>
                        <section className={styles.raobPane} aria-label="Stations" inert={station !== null}>
                            <label className={styles.raobSearch}>
                                <Search aria-hidden="true" />
                                <input ref={search} type="search" value={query} placeholder="Search US stations" aria-label="Search US stations" onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && matches[0]) choose(matches[0]); }} />
                            </label>
                            <ul className={styles.raobList}>
                                {matches.map((s) => {
                                    const { place: name, region } = raobPlace(s);
                                    return (
                                        <li key={s.id}>
                                            <button type="button" className={styles.raobRow} onClick={() => choose(s)} onPointerEnter={() => setHoverId(s.id)} onPointerLeave={() => setHoverId(null)} onFocus={() => setHoverId(s.id)} onBlur={() => setHoverId(null)}>
                                                <span className={styles.raobCode}>{code(s)}</span>
                                                <span className={styles.raobName}>{name}</span>
                                                {region && <span className={styles.raobRegion}>{region}</span>}
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                            {!stations && <p className={styles.raobNote} role="status">Loading stations…</p>}
                            {stations && 'error' in stations && (
                                <p className={styles.raobNote} role="alert">
                                    {stations.error}
                                    <button type="button" className={styles.link} onClick={() => setStations(null)}>Try again</button>
                                </p>
                            )}
                            {stations && 'list' in stations && matches.length === 0 && <p className={styles.raobNote}>No station matches “{query.trim()}”.</p>}
                        </section>

                        <section className={styles.raobPane} aria-label="Launch time" inert={station === null}>
                            <div className={styles.raobHead}>
                                <button ref={back} type="button" className={styles.raobBack} onClick={() => setStation(null)}>
                                    <ChevronLeft aria-hidden="true" />
                                    Stations
                                </button>
                                {station && place && <p className={styles.raobTitle}><b>{code(station)}</b> {place.place}{place.region ? `, ${place.region}` : ''}</p>}
                            </div>
                            <div className={styles.raobDays}>
                                {days.map(([day, items]) => (
                                    <div key={day} className={styles.raobDay} role="group" aria-label={day}>
                                        <span className={styles.raobDayName}>{day}</span>
                                        {items.map((launch) => (
                                            <button
                                                key={launch.ms}
                                                type="button"
                                                className={styles.raobTime}
                                                aria-pressed={launchMs === launch.ms}
                                                disabled={!launch.posted}
                                                title={launch.posted ? undefined : 'Not posted yet. Soundings appear about 90 minutes after launch.'}
                                                onClick={() => setLaunchMs(launch.ms)}
                                            >
                                                {hourLabel(launch.ms)}
                                            </button>
                                        ))}
                                    </div>
                                ))}
                            </div>
                            <p className={styles.raobNote}>Launches are at 00Z and 12Z. A site that did not fly then has no sounding.</p>
                            {station && launchMs !== null
                                ? <Link className={styles.raobGo} href={raobSoundingHref(station.id, launchMs)} onClick={() => close(false)}>Generate sounding</Link>
                                : <span className={styles.raobGo} aria-disabled="true">Generate sounding</span>}
                        </section>
                    </div>
                </div>
            )}
        </div>
    );
}
