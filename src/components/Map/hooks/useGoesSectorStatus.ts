'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { GOES_HEAD_BYTES } from '@/config/goes';
import { getGoesBand, getGoesSector, type GoesSectorId, getGoesComposite, pyramidFromWire } from '@edgewarn/web-utils/goes';
import { fetchGoesTimeline, goesUrl } from '@edgewarn/web-utils/goes/feed';
import { gridFootprint, ringCentre } from '@edgewarn/web-utils/goes/feed';
import { withScanMode } from '@/utils/goes/listing';
import { getGoesPipeline, isGoesPipelineSupported } from '../layers/goes/goesPipelineSingleton';
import { regionName } from '../layers/goes/goesRegions';
import { effectiveSector, sectorStatus } from '../layers/goes/goesSectorModel';
import { goesSectorStore } from '../layers/goes/goesSectorStore';

const POLL_MS = 60_000;
/** Box positions are re-read at most this often: NOAA moves sectors, but rarely minute to minute. */
const REGION_REFRESH_MS = 5 * 60_000;
const MESO: GoesSectorId[] = ['M1', 'M2'];

/**
 * Keeps the mesoscale sectors' newest scan, paused state and region name current while a GOES band is
 * on, for the sector menu. If the selected sector pauses, falls back to CONUS.
 */
export function useGoesSectorStatus({ bandId, sector, setSector, enabled }: {
    bandId: string | null;
    sector: GoesSectorId;
    setSector: (sector: GoesSectorId) => void;
    enabled: boolean;
}) {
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
                    const frames = await fetchGoesTimeline(getGoesSector(id), band, undefined, withScanMode());
                    const newest = frames.at(-1) ?? null;
                    let region = regionReadAt.get(id)?.region ?? null;
                    const last = regionReadAt.get(id);
                    if (newest && (!last || (last.key !== newest.band.key && Date.now() - last.at > REGION_REFRESH_MS))) {
                        const wire = await getGoesPipeline().meta({
                            url: goesUrl(newest.band.key), size: newest.band.size, variable: 'CMI', headBytes: GOES_HEAD_BYTES.cmip,
                        }, { gridOnly: true });
                        const centre = ringCentre(gridFootprint(pyramidFromWire(wire)));
                        region = centre ? regionName(centre.lon, centre.lat) : null;
                        regionReadAt.set(id, { at: Date.now(), key: newest.band.key, region });
                    }
                    if (!cancelled) goesSectorStore.setStatus(id, sectorStatus(newest?.timestamp ?? null, Date.now(), region));
                } catch {
                    // Listing failed: keep the last known status. The timeline refresh raises the banner.
                }
            }
        };
        void poll();
        const timer = setInterval(() => { void poll(); }, POLL_MS);
        return () => {
            cancelled = true;
            clearInterval(timer);
        };
    }, [bandId, enabled]);

    useEffect(() => {
        if (!enabled) return;
        const next = effectiveSector(sector, status);
        if (next !== sector) setSector(next);
    }, [enabled, sector, setSector, status]);
}
