import { readFileSync } from 'node:fs';
import { replayOmResponse } from '../helpers/omReplay.mjs';

/**
 * The recorded HRRR read the sounding source tests replay (`scripts/sounding/record-om-fixture.mjs`): run 2026-10-29 19Z,
 * valid 21Z and 22Z, at Norman and Denver. The reader's WASM decodes the real Open-Meteo bytes offline.
 */
export const HRRR = JSON.parse(readFileSync(new URL('../fixtures/sounding/om-reader/hrrr-20261029-19z.json', import.meta.url), 'utf8'));
export const HRRR_PROVIDER_DIR = 'https://openmeteo.s3.amazonaws.com/data_spatial/ncep_hrrr_conus/2026/10/29/1900Z';
export const NORMAN = { lat: 35.22, lon: -97.44 };
export const DENVER = { lat: 39.74, lon: -104.99 };
export const [VALID_21Z, VALID_22Z] = HRRR.validTimes;

/** A synthetic `latest.json` (the recording used an explicit run, so none was captured). */
export const latestJson = (referenceTime = '2026-10-29T19:00:00Z', completed = true) => JSON.stringify({ completed, reference_time: referenceTime, valid_times: [], variables: [] });

/**
 * A fetch that serves the recording. `log` collects `file range` lines; `counts` the body bytes actually served, which the
 * source's own accounting must equal. `edit` may rewrite a response body (for a copy that lacks something).
 */
export function replayFetch({ responses = HRRR.responses, latest = latestJson(), edit } = {}) {
    const state = { log: [], bytes: 0, requests: 0 };
    const fetchImpl = async (url, init = {}) => {
        const range = init.headers?.Range ?? new Headers(init.headers).get('range') ?? '';
        state.log.push(range ? `${url.split('/').pop()} ${range}` : url.split('/').slice(-2).join('/'));
        state.requests++;
        let res = url.endsWith('/latest.json')
            ? new Response(latest, { status: 200 })
            : replayOmResponse(responses, url, range);
        if (edit && res.ok) res = await edit(url, res);
        if (!res.ok) return res;
        const bytes = new Uint8Array(await res.clone().arrayBuffer());
        state.bytes += bytes.byteLength;
        return res;
    };
    return { fetch: fetchImpl, state };
}

/** The recorded IFS read (2026-10-29 12Z run, valid 15Z, Denver and New York): a lat/lon grid that Open-Meteo stores south to north. */
export const IFS = JSON.parse(readFileSync(new URL('../fixtures/sounding/om-reader/ecmwf-ifs-20261029-12z.json', import.meta.url), 'utf8'));
export const NEW_YORK = { lat: 40.71, lon: -74.0 };
