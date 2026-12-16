/**
 * Rapid-Update RTMA (2.5 km CONUS analysis, every 15 minutes) from NOAA's public bucket. Only the
 * dashboard's current-conditions cloud cover reads it, one small range request per point.
 */

export const RTMA_BUCKET_URL = 'https://noaa-rtma-pds.s3.amazonaws.com';
/** Folder and file prefix of the rapid-update run: `rtma2p5_ru.YYYYMMDD/rtma2p5_ru.tHHMMz.…`. */
export const RTMA_RU_PREFIX = 'rtma2p5_ru';
/** Analysis file name after `tHHMMz.`; the `.idx` sits next to it. */
export const RTMA_ANALYSIS_SUFFIX = '2dvaranl_ndfd.grb2';
/** Minutes between analyses. */
export const RTMA_CADENCE_MINUTES = 15;
/** Analyses tried newest first; each is posted ~15-20 minutes after its valid time. */
export const RTMA_CANDIDATES = 4;
/** An analysis older than this never overrides NWS. */
export const RTMA_MAX_AGE_MINUTES = 60;
/** First read of the TCDC message; sections 0-6 end at byte 179 in the live files. */
export const RTMA_HEADER_BYTES = 512;
/** A found analysis is reused this long before the bucket is probed again. */
export const RTMA_RECHECK_MS = 2 * 60_000;
