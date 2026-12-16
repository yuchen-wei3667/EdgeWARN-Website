'use client';

import { useState, type FormEvent } from 'react';
import { Crosshair, Plus, Trash2 } from 'lucide-react';
import { getModelField } from '@edgewarn/web-utils/models';
import type { useModelViewer } from '../useModelViewer';
import styles from '../ModelViewer.module.css';
import { coordinateText, LOCATION_LIMIT, type LocationDraft } from './viewerLocations';

interface Props {
    viewer: ReturnType<typeof useModelViewer>;
}

/** How far a location is brought in when the map is wider than this. */
const FLY_ZOOM = 6;
const EMPTY: LocationDraft = { name: '', lat: '', lng: '' };

/** The saved places and what the selected field reads at each. Add by name and coordinates, or from the held point. */
export function LocationsPanel({ viewer }: Props) {
    const { locations, point, map, field, activeCompare } = viewer;
    const [draft, setDraft] = useState<LocationDraft>(EMPTY);
    const [message, setMessage] = useState<string | null>(null);
    const fieldLabel = getModelField(field)?.label ?? field;
    const edit = (key: keyof LocationDraft) => (event: { target: { value: string } }) => { setDraft(current => ({ ...current, [key]: event.target.value })); setMessage(null); };
    const submit = (event: FormEvent) => {
        event.preventDefault();
        const problem = locations.add(draft);
        setMessage(problem);
        if (!problem) setDraft(EMPTY);
    };
    const useHeld = () => {
        if (!point) return;
        setDraft(current => ({ ...current, lat: point.lat.toFixed(4), lng: point.lng.toFixed(4) }));
        setMessage(null);
    };
    const show = (lat: number, lng: number) => map?.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), FLY_ZOOM) });

    return <div className={styles.locations}>
        {activeCompare && <p className={styles.status} role="status">A comparison has no single value to read. Select a single-model panel to see {fieldLabel.toLowerCase()} at each place.</p>}
        {locations.list.length === 0
            ? <div className={styles.locationsEmpty}>
                <h3>No locations yet</h3>
                <p>Name a place and give its latitude and longitude. {fieldLabel} at that point shows here and on the map.</p>
            </div>
            : <ul className={styles.locationList} aria-label={`${fieldLabel} at saved locations`}>
                {locations.list.map(place => {
                    const value = locations.values.get(place.id);
                    const shown = value?.shown ?? null;
                    return <li key={place.id} className={styles.locationRow}>
                        <button type="button" className={styles.locationMain} onClick={() => show(place.lat, place.lng)} aria-label={`Show ${place.name} on the map`}>
                            <span className={styles.locationSwatch} style={{ backgroundColor: shown?.color ?? undefined }} aria-hidden="true" />
                            <span className={styles.locationText}>
                                <span className={styles.locationName}>{place.name}</span>
                                <span className={styles.locationCoords}>{coordinateText(place)}</span>
                            </span>
                            <span className={styles.locationValue} data-stale={value?.stale ?? false}>
                                {shown ? shown.text : value?.status === 'loading' || !value ? '…' : value.status === 'outside' ? 'Off grid' : 'No data'}
                            </span>
                        </button>
                        <button type="button" className={styles.locationRemove} aria-label={`Remove ${place.name}`} onClick={() => locations.remove(place.id)}><Trash2 aria-hidden="true" /></button>
                    </li>;
                })}
            </ul>}

        <form className={styles.locationForm} onSubmit={submit} noValidate>
            <label className={styles.locationField}>
                <span>Display name</span>
                <input value={draft.name} onChange={edit('name')} autoComplete="off" placeholder="Home" />
            </label>
            <div className={styles.locationPair}>
                <label className={styles.locationField}>
                    <span>Latitude</span>
                    <input value={draft.lat} onChange={edit('lat')} inputMode="decimal" autoComplete="off" placeholder="41.0123" />
                </label>
                <label className={styles.locationField}>
                    <span>Longitude</span>
                    <input value={draft.lng} onChange={edit('lng')} inputMode="decimal" autoComplete="off" placeholder="-73.8040" />
                </label>
            </div>
            {message && <p className={styles.locationError} role="alert">{message}</p>}
            <div className={styles.locationActions}>
                <button type="button" className={styles.analysisQuiet} onClick={useHeld} disabled={!point} title={point ? undefined : 'Hold on the map to pick a point'}>
                    <Crosshair aria-hidden="true" />Use held point
                </button>
                <button type="submit" className={styles.locationAdd} disabled={locations.list.length >= LOCATION_LIMIT}>
                    <Plus aria-hidden="true" />Add location
                </button>
            </div>
        </form>
    </div>;
}
