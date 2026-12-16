import { normalizeOfficialAlertId } from '@edgewarn/web-utils/alerts';
import { parseAutomationLocation } from '@/config/automation';
import { ALERT_RADAR_LAYERS, DEFAULT_ALERT_LAYER, isAlertLayerToken, type AlertLayerToken } from '@/config/automationAlertLayers';
import { NEXRAD_SITE_BY_ID } from '@edgewarn/web-utils/nexrad';

interface AlertCardParams {
  /** An NWS alert id (`urn:oid:…`), or null to take the top alert at `point`. */
  id: string | null;
  point: { lat: number; lon: number };
  layer: AlertLayerToken;
  /** A WSR-88D id in capitals, or null to let the route choose. */
  station: string | null;
  download: boolean;
  /** Every problem with the query; the route answers 400 with all of them. */
  issues: string[];
}

const NWS_ALERT_ID = /^urn:oid:2\.49\.0\.1\.840\.0\.[0-9a-f]+(?:\.\d+)*$/i;
const LAYER_TOKENS = Object.keys(ALERT_RADAR_LAYERS).join(', ');

/**
 * The `/automation/alerts` query. Unknown keys are ignored. Whether `layer` is allowed for the alert is
 * checked once the alert has loaded (the 422). `auth_token` is not read here.
 */
export function parseAlertCardParams(search: URLSearchParams): AlertCardParams {
  const issues: string[] = [];

  const rawId = search.get('id');
  let id: string | null = null;
  if (rawId !== null) {
    id = normalizeOfficialAlertId(rawId);
    if (!NWS_ALERT_ID.test(id)) issues.push('id must be an NWS alert id, for example urn:oid:2.49.0.1.840.0.4b6e….001.1.');
  }

  const point = parseAutomationLocation(search.get('location'));
  if (!point) issues.push('location must be "lat,lon", for example 41.00,-73.80.');

  const rawLayer = search.get('layer');
  let layer = DEFAULT_ALERT_LAYER;
  if (rawLayer !== null && rawLayer !== '') {
    if (isAlertLayerToken(rawLayer)) layer = rawLayer;
    else issues.push(`layer must be one of ${LAYER_TOKENS}.`);
  }

  const rawStation = search.get('station');
  let station: string | null = null;
  if (rawStation !== null && rawStation !== '') {
    station = rawStation.trim().toUpperCase();
    if (!NEXRAD_SITE_BY_ID.has(station)) issues.push(`station ${rawStation} is not a WSR-88D radar.`);
    else if (ALERT_RADAR_LAYERS[layer].source !== 'nexrad' && (rawLayer === null || isAlertLayerToken(rawLayer))) {
      issues.push('station applies only to a NEXRAD layer (nexradref, nexradvel, nexradcc).');
    }
  }

  return {
    id,
    point: point ?? { lat: NaN, lon: NaN },
    layer,
    station,
    download: search.get('download') === '1',
    issues,
  };
}
