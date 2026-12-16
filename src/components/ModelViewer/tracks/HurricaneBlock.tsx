'use client';

import type { Map as MapLibreMap } from 'maplibre-gl';
import { ChevronDown } from 'lucide-react';
import { hafsDatasetId, getDataset } from '@edgewarn/web-utils/models';
import { trackBounds } from '@/utils/models/tracks/hafs';
import type { useStormTracks } from './useStormTracks';
import styles from '../ModelViewer.module.css';

/** Most of a track is this far in from the map's edge after the fit, in CSS pixels. */
const STORM_FIT_PADDING = 48;
/** A track of one point (or a stationary storm) is framed at this zoom, not as close as the map allows. */
const STORM_MAX_ZOOM = 6;

/**
 * Frame every track of the picked storm at once. A long animated flight could be cut short by the viewer's camera
 * sync, which left the map on the model's placeholder grid in the Caribbean with the Pacific storm out of sight.
 */
function flyToStorm(map: MapLibreMap | null, tracks: ReturnType<typeof useStormTracks>['tracks']) {
    const bounds = trackBounds(tracks.flatMap(track => track.points));
    if (!map || !bounds) return;
    map.fitBounds(bounds, { padding: STORM_FIT_PADDING, maxZoom: STORM_MAX_ZOOM, animate: false });
}

/** The Models window's hurricane block, shown while a Hurricane model is picked: which storm, where it goes, how strong. */
export function HurricaneBlock({ state, map }: { state: ReturnType<typeof useStormTracks>; map: MapLibreMap | null }) {
    if (!state.active) return null;
    return <div className={styles.ensemble} data-tour="models-storms">
        {!state.listed ? <p className={styles.status} role="status">Finding active storms…</p> : !state.ids.length ? <p className={styles.status} role="status">No active storms for this model in the latest cycles.</p> : <>
            <div className={styles.stormRow}>
                <label className={styles.stormField}>
                    <span className={styles.ensembleHeading}>Storm</span>
                    <span className={styles.stormControl}>
                        <select className={styles.stormSelect} value={state.selected ?? ''} onChange={e => state.setSelected(e.target.value)}>{state.ids.map(id => <option key={id} value={id}>{id.toUpperCase()}</option>)}</select>
                        <ChevronDown className={styles.stormChevron} aria-hidden="true" />
                    </span>
                </label>
                <button className={styles.analysisButton} type="button" disabled={!state.tracks[0]?.points[0] || !map} onClick={() => flyToStorm(map, state.tracks)}>Fly to storm</button>
            </div>
            {state.tracks.map(t => <p className={styles.costLine} key={t.storm.model}>{getDataset(hafsDatasetId(t.storm.model)).label} · {new Date(t.storm.initMs).toISOString().slice(0, 13).replace('T', ' ')}Z</p>)}
        </>}
        {state.error && <p className={styles.status} role="status">{state.error}</p>}
    </div>;
}
