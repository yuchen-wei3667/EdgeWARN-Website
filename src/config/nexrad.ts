/**
 * NEXRAD from Unidata's public buckets, decoded in the browser. Finished volumes come from Level III (the radar
 * processor's own products, velocity already dealiased); the volume still being received comes from the Level II
 * chunks, and the Level II archive fills any volume Level III lacks. Independent of the MRMS and GOES configs by
 * design: the NEXRAD stack shares no modules with either.
 */

export const NEXRAD_LEVEL3_URL = 'https://unidata-nexrad-level3.s3.amazonaws.com';

/** Level III publishes each moment for the four lowest elevations (N0 to N3). */
export const NEXRAD_LEVEL3_TILTS = 4;
/** Bytes read to get a Level III product's header (WMO line, message header and product description block). */
export const NEXRAD_LEVEL3_PROBE_BYTES = 256;
/**
 * A Level III product is generated this long after its cut starts: the reflectivity cut's own sweep (12 to 16 s in
 * storm VCPs) plus about 2 s of processing. Measured on KTLX VCP 212 (`tests/fixtures/nexrad/vcp-schedules.json`).
 */
export const NEXRAD_LEVEL3_PRODUCT_LAG_MS = 15_000;

/** The NWS storm-relative velocity product. Only its header is read, for the average motion of the storms the radar tracks. */
export const NEXRAD_STORM_MOTION_PRODUCT = 'N0S';
/** Finished volumes tried for it, newest first: it is published a minute or two after the volume ends. */
export const NEXRAD_STORM_MOTION_LOOKBACK = 4;

/** Volumes in the wind profile's time chart: about an hour in storm mode, as in the NWS chart. */
export const NEXRAD_WIND_PROFILE_VOLUMES = 11;
/** The volume on screen is asked for its wind profile again this long after it had none. */
export const NEXRAD_WIND_PROFILE_RETRY_MS = 30_000;

/** Two sweeps of a TDWR's third product this close together are two tilts. The higher one follows after 13 s; repeats of one tilt are minutes apart. */
export const TDWR_PAIRED_SWEEP_MS = 30_000;

/**
 * Estimated sweep time (ms) of one cut by Message 5 waveform, for the scan times of cuts not yet received. Measured on
 * KTLX VCP 212: contiguous surveillance 16 s, contiguous Doppler 24 s, Doppler without range unfolding 12 s, batch 12.5 s.
 * The schedule is stretched to the volume's real length when the next volume's start is known, which covers the slower
 * clear-air VCPs.
 */
export const NEXRAD_CUT_MS_BY_WAVEFORM: Readonly<Record<number, number>> = { 1: 16_000, 2: 24_000, 3: 12_000, 4: 12_500, 5: 24_000 };
export const NEXRAD_CUT_MS_DEFAULT = 15_000;
/** Antenna transition between two cuts. */
export const NEXRAD_CUT_GAP_MS = 1_000;

/** Volumes kept on the timeline (desktop / phone). */
const NEXRAD_TIMELINE_VOLUMES = 30;
const NEXRAD_TIMELINE_VOLUMES_PHONE = 20;

/** Polling. Chunks land about every 7.6 s. */
export const NEXRAD_CHUNK_POLL_MS = 4_000;
export const NEXRAD_CHUNK_POLL_BACKOFF_MS = 15_000;
export const NEXRAD_EMPTY_POLLS_BEFORE_BACKOFF = 3;
export const NEXRAD_ARCHIVE_RELIST_MS = 60_000;

/** Chunks fetched ahead of the one being decoded. */
export const NEXRAD_CHUNK_AHEAD = 4;
/** Bytes read to get the VCP of a volume. */
export const NEXRAD_VCP_PROBE_BYTES = 4096;

export const NEXRAD_PARTIAL_SWEEP = false;

/** Farthest ground range (m) a volume tool trusts per moment: reflectivity to 460 km, the dual-pol moments to 300 km. */
export const NEXRAD_VOLUME_RANGE_M: Readonly<Record<string, number>> = { REF: 460_000, VEL: 300_000, ZDR: 300_000, RHO: 300_000 };

/*
 * The `/automation/alerts` card's station and sweep.
 * The station must keep the warned area out of the cone overhead and still see all of it at a low beam height.
 */
/** Radius (m) of the area used for an alert that has no geometry, around the point it was asked for. */
export const NEXRAD_POINT_AREA_M = 10_000;
/** Sites closer than this (m, 3.5 mi) to the area, or inside it, would put the cone of silence on the card. */
export const NEXRAD_OVERHEAD_EXCLUSION_M = 5_633;
/** Farthest point of the area (m) a chosen site may be from; past it the lowest beam is above about 4 km. */
export const NEXRAD_CARD_MAX_RANGE_M = 230_000;
/** Ranked sites tried, in order, for a usable sweep before the card falls back to composite reflectivity. */
export const NEXRAD_CARD_CANDIDATES = 3;
/** For an alert in force, the sweep must have ended within this long. */
export const NEXRAD_CARD_MAX_AGE_MS = 15 * 60_000;
/** Elevations within this many degrees of the lowest one count as the low sweep (each SAILS repeat). */
export const NEXRAD_LOW_SWEEP_TOLERANCE_DEG = 0.3;
/** Decoded sweeps kept for the volume tools. Each is cropped to the gates the shapes can see, so this holds many volumes. */
export const NEXRAD_VOLUME_CACHE_BYTES = 32 * 1024 * 1024;
/** Gates whose beam is higher than this (km above sea level) are dropped: the tools draw nothing up there. */
export const NEXRAD_VOLUME_TOP_KM = 20.5;
/** The gate band a volume keeps grows by this share of the shape's span on each side, so a redrawn shape rarely needs a new download. */
export const NEXRAD_VOLUME_BAND_PAD = 0.25;
/** Distance added around the band (m) so interpolation at its edge never reads a cropped gate. */
export const NEXRAD_VOLUME_BAND_MARGIN_M = 2_000;
/** Re-grid the volume at most this often while its elevations are still arriving. */
export const NEXRAD_VOLUME_REGRID_MS = 1_000;

const MiB = 1024 * 1024;

export interface NexradBudgets {
    volumes: number;
    /**
     * Scans kept on the timeline, whatever the elevation. The GPU budget holds about this many frames, so SAILS (up to
     * four 0.5 degree scans a volume) shortens the 0.5 degree tape in time instead of evicting frames mid-loop.
     */
    scans: number;
    gpuFrameBytes: number;
    workers: number;
    prefixCacheBytes: number;
    prefixCacheMaxAgeMs: number;
}

export function nexradBudgets(phone: boolean, hardwareConcurrency = 4): NexradBudgets {
    return phone
        ? { volumes: NEXRAD_TIMELINE_VOLUMES_PHONE, scans: NEXRAD_TIMELINE_VOLUMES_PHONE, gpuFrameBytes: 24 * MiB, workers: 1, prefixCacheBytes: 24 * MiB, prefixCacheMaxAgeMs: 6 * 3_600_000 }
        : { volumes: NEXRAD_TIMELINE_VOLUMES, scans: NEXRAD_TIMELINE_VOLUMES, gpuFrameBytes: 48 * MiB, workers: Math.max(1, Math.min(2, hardwareConcurrency - 1)), prefixCacheBytes: 64 * MiB, prefixCacheMaxAgeMs: 6 * 3_600_000 };
}

/** Worker is ended this long after the layer closes. */
export const NEXRAD_WORKER_IDLE_MS = 60_000;
