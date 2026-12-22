'use client';

import { useSyncExternalStore } from 'react';
import type { GoesSectorId } from '@edgewarn/web-utils/goes';
import { isGoesSectorId } from '@edgewarn/web-utils/goes';
import { ringBounds } from '@edgewarn/web-utils/goes/feed';
import { GOES_SATELLITE_NAMES, isGoesSatellite, type GoesSatellite } from '@/config/goes';
import { offscreenNotice, sectorOptions } from '../layers/goes/goesSectorModel';
import { goesSectorStore } from '../layers/goes/goesSectorStore';
import styles from './GoesSectorControl.module.css';

/**
 * Compact native satellite and sector dropdowns for the active satellite product, with each sector's cadence and
 * availability, and a notice with "Show on map" when the drawn sector is outside the view.
 */
export function GoesSectorControl({ satellite, sector, onSatelliteChange, onSectorChange }: {
    satellite: GoesSatellite;
    sector: GoesSectorId;
    onSatelliteChange: (satellite: GoesSatellite) => void;
    onSectorChange: (sector: GoesSectorId) => void;
}) {
    const state = useSyncExternalStore(goesSectorStore.subscribe, goesSectorStore.getSnapshot, goesSectorStore.getSnapshot);
    const options = sectorOptions(satellite, state.status[satellite]);
    const notice = offscreenNotice(satellite, sector, state.footprint, state.view);

    const showOnMap = () => {
        const bounds = state.footprint ? ringBounds(state.footprint.ring) : null;
        if (bounds) goesSectorStore.fitTo(bounds);
    };

    return (
        <div className={styles.control}>
            <label className={styles.field}>
                Satellite
                <select
                    className={styles.select}
                    value={satellite}
                    onChange={(event) => { if (isGoesSatellite(event.target.value)) onSatelliteChange(event.target.value); }}
                >
                    {Object.entries(GOES_SATELLITE_NAMES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
            </label>
            <label className={styles.field}>
                Sector
                <select
                    className={styles.select}
                    value={sector}
                    onChange={(event) => { if (isGoesSectorId(event.target.value)) onSectorChange(event.target.value); }}
                >
                    {options.map((option) => (
                        <option key={option.id} value={option.id} disabled={option.disabled}>{option.label}</option>
                    ))}
                </select>
            </label>
            {notice && (
                <div className={styles.notice} role="status">
                    <span>{notice}</span>
                    <button type="button" className={styles.button} onClick={showOnMap}>Show on map</button>
                </div>
            )}
        </div>
    );
}
