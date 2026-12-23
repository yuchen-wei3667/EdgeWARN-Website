'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { GOES_HEAD_BYTES, type GoesSatellite } from '@/config/goes';
import { getGoesBand, getGoesSector, type GoesSectorId, getGoesComposite, pyramidFromWire } from '@edgewarn/web-utils/goes';
import { fetchGoesTimeline, goesUrl } from '@edgewarn/web-utils/goes/feed';
import { gridFootprint, ringCentre } from '@edgewarn/web-utils/goes/feed';
import { liveListing, liveSatellite } from '@/utils/goes/listing';
import { getGoesPipeline, isGoesPipelineSupported } from '../layers/goes/goesPipelineSingleton';
import { regionName } from '../layers/goes/goesRegions';
import { effectiveSector, sectorStatus } from '../layers/goes/goesSectorModel';
import { goesLoadStore } from '../layers/goes/goesLoadStore';
import { goesSectorStore } from '../layers/goes/goesSectorStore';

const POLL_MS = 60_000;
/** Box positions are re-read at most this often: NOAA moves sectors, but rarely minute to minute. */
const REGION_REFRESH_MS = 5 * 60_000;
const MESO: GoesSectorId[] = ['M1', 'M2'];
/** The longest the sector menu's details wait for the scan on the map. */
const FIRST_POLL_WAIT_MS = 5_000;

/** Runs `then` once the scan on the map is drawn or has failed, or after `FIRST_POLL_WAIT_MS`. Returns a cancel. */
function afterFirstScan(then: () => void): () => void {
    let stop = () => {};
    const run = () => { stop(); then(); };
    const check = () => { const { phase } = goesLoadStore.getSnapshot(); if (phase === 'ready' || phase === 'error') run(); };
    const timer = setTimeout(run, FIRST_POLL_WAIT_MS);
    const unsubscribe = goesLoadStore.subscribe(check);
    stop = () => { clearTimeout(timer); unsubscribe(); };
    check();
    return () => stop();
}

/**
 * Keeps the mesoscale sectors' newest scan, paused state and region name current while a GOES band is
 * on, for the sector menu. If the selected sector pauses, falls back to CONUS.
 */
export function useGoesSectorStatus({ bandId, satellite, sector, setSector, enabled }: {
    bandId: string | null;
    satellite: GoesSatellite;
    sector: GoesSectorId;
    setSector: (sector: GoesSectorId) => void;
    enabled: boolean;
}) {
    const moving = getGoesSector(sector).meso;
    const { status } = useSyncExternalStore(goesSectorStore.subscribe, goesSectorStore.getSnapshot, goesSectorStore.getSnapshot);

    useEffect(() => {
        // A composite's sectors follow its first component band.
        const band = bandId ? getGoesBand(getGoesComposite(bandId)?.bands[0] ?? bandId) : undefined;
        if (!enabled || !band || !isGoesPipelineSupported()) return;
        let cancelled = false;
        const regionReadAt = new Map<GoesSectorId, { at: number; key: string; region: string | null }>();
        const poll = async () => {
            for (const id of MESO) {
                try {
                    const frames = await fetchGoesTimeline(getGoesSector(id), band, undefined, liveListing(satellite));
                    const newest = frames.at(-1) ?? null;
                    let region = regionReadAt.get(id)?.region ?? null;
                    const last = regionReadAt.get(id);
                    if (newest && (!last || (last.key !== newest.band.key && Date.now() - last.at > REGION_REFRESH_MS))) {
                        const wire = await getGoesPipeline().meta({
                            url: goesUrl(newest.band.key, liveSatellite(satellite).origin), size: newest.band.size, variable: 'CMI', headBytes: GOES_HEAD_BYTES.cmip,
                        }, { gridOnly: true });
                        const centre = ringCentre(gridFootprint(pyramidFromWire(wire)));
                        region = centre ? regionName(centre.lon, centre.lat) : null;
                        regionReadAt.set(id, { at: Date.now(), key: newest.band.key, region });
                    }
                    if (!cancelled) goesSectorStore.setStatus(satellite, id, sectorStatus(newest?.timestamp ?? null, Date.now(), region));
                } catch {
                    // Listing failed: keep the last known status. The timeline refresh raises the banner.
                }
            }
        };
        // On a mesoscale sector this says whether the sector is live at all. Otherwise it only fills the sector menu, so its
        // listings and file headers wait until the scan on the map has had the connections.
        let stopWaiting = () => {};
        if (moving) void poll();
        else stopWaiting = afterFirstScan(() => { void poll(); });
        const timer = setInterval(() => { void poll(); }, POLL_MS);
        return () => {
            cancelled = true;
            stopWaiting();
            clearInterval(timer);
        };
    }, [bandId, enabled, moving, satellite]);

    useEffect(() => {
        if (!enabled) return;
        const next = effectiveSector(sector, status[satellite]);
        if (next !== sector) setSector(next);
    }, [enabled, satellite, sector, setSector, status]);
}
