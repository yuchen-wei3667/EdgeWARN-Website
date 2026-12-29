import {
    attachRepeats, fillGaps, listArchiveDay, listLevel3Day, mergeVolumes, msToTimestamp, NEXRAD_LIMITS, volumeFromArchive,
    volumeFromLevel3, type NexradListingOptions, type NexradVolume,
} from '@edgewarn/web-utils/nexrad/feed';

const DAY_MS = 86_400_000;
/** Volumes this long before the window are kept, so its first frames have a volume to show. */
export const ARCHIVE_LEAD_MS = 15 * 60_000;

/** The UTC days a past window covers, its lead included. */
export function windowDays(fromMs: number, toMs: number): Date[] {
    const days: Date[] = [];
    for (let day = Math.floor((fromMs - ARCHIVE_LEAD_MS) / DAY_MS) * DAY_MS; day <= toMs; day += DAY_MS) days.push(new Date(day));
    return days;
}

/**
 * A station's volumes in a past window (archive mode): Level III where it has the volume, else the Level II
 * archive, gap-filled, oldest first. `listNexradVolumes` does the same for the newest volumes and adds the live
 * chunk ring, which a past window has no use for; this lists only the UTC days the window covers.
 */
export async function listNexradWindow(site: string, fromMs: number, toMs: number, opts: NexradListingOptions = {}): Promise<NexradVolume[]> {
    const days = windowDays(fromMs, toMs);
    const lowTiltProduct = opts.limits?.level3LowTiltProduct ?? NEXRAD_LIMITS.level3LowTiltProduct;
    const [archiveResult, level3Result, lowTiltResult] = await Promise.allSettled([
        Promise.all(days.map((day) => listArchiveDay(site, day, opts))),
        Promise.all(days.map((day) => listLevel3Day(site, day, opts))),
        Promise.all(days.map((day) => listLevel3Day(site, day, opts, lowTiltProduct))),
    ]);
    // Either finished listing may fail on its own, as in `listNexradVolumes`; both failing is an error.
    if (archiveResult.status === 'rejected' && level3Result.status === 'rejected') throw archiveResult.reason;
    const archive = archiveResult.status === 'fulfilled' ? archiveResult.value : [];
    const level3 = level3Result.status === 'fulfilled' ? level3Result.value : [];
    const lowTilt = lowTiltResult.status === 'fulfilled' ? lowTiltResult.value : [];
    const first = msToTimestamp(fromMs - ARCHIVE_LEAD_MS);
    const last = msToTimestamp(toMs);
    const inWindow = (volume: NexradVolume) => volume.id >= first && volume.id <= last;
    const merged = mergeVolumes(archive.flat().map(volumeFromArchive).filter(inWindow), [], level3.flat().map(volumeFromLevel3).filter(inWindow));
    return attachRepeats(fillGaps(merged, opts.limits), lowTilt.flat().map((object) => object.timestamp), opts.limits);
}
