import { buildAlertCard, offsetOf } from '@/components/Automation/alerts/model';
import { formatSuffix, type CardFormat } from '@/components/Automation/shared/cardFormat';
import { ALERT_CACHE_TTL_MS, ALERT_RATE_LIMIT, ALERT_TIMEOUT_MS } from '@/config/automation';
import { alertLayersFor } from '@/config/automationAlertLayers';
import { NEXRAD_POINT_AREA_M } from '@/config/nexrad';
import { automationJson, jpegHeaders, upstreamFailure } from '../http';
import { requireAutomationToken } from '../auth';
import { TtlCache } from '../ttlCache';
import { AlertNotFoundError, loadAlertForCard } from './loadAlert';
import { pointArea } from './nexradStation';
import type { LowSweep } from './nexradSweep';
import type { ReadSweep } from './nexradWindow';
import { parseAlertCardParams } from './params';
import { prepareRadar, RADAR_SOURCES, type RadarFrame, type RadarSources } from './radarWindow';
import { renderAlertJpeg, type AlertRenderInput } from './renderAlert';
import { slugify } from '@/utils/helpers/format';

interface AlertServerDeps extends RadarSources {
  loadAlert: typeof loadAlertForCard;
  render: (input: AlertRenderInput, deps: { signal: AbortSignal }) => Promise<Buffer>;
  now?: () => number;
}

/** `edgewarn-alert-<event>-<layer>[-<station>]-<yyyymmdd-hhmm>[-story].jpg`, the time being the radar frame's (UTC). */
function fileName(event: string, frame: RadarFrame, format: CardFormat): string {
  const time = new Date(frame.frameMs).toISOString().replace(/[-:]/g, '').slice(0, 13).replace('T', '-');
  const station = frame.station ? `-${frame.station.toLowerCase()}` : '';
  return `edgewarn-alert-${slugify(event) || 'alert'}-${frame.layer}${station}-${time}${formatSuffix(format)}.jpg`;
}

/**
 * The body of `/automation/alerts` (the feed post) and `/automation/alerts/story`, with its sources
 * injected so the tests can stub them. Each server keeps its own JPEG cache and its own cache of NEXRAD
 * sweeps, so a retry within the cache lifetime neither redraws nor rereads the chunks.
 */
export function createAlertServer(deps: AlertServerDeps) {
  const jpegs = new TtlCache<Buffer>(ALERT_CACHE_TTL_MS);
  const sweeps = new TtlCache<Promise<LowSweep | null>>(ALERT_CACHE_TTL_MS);
  const clock = deps.now ?? Date.now;

  return async function serve(request: Request, format: CardFormat): Promise<Response> {
    const params = parseAlertCardParams(new URL(request.url).searchParams);
    if (params.issues.length) return automationJson(400, { error: 'The query has problems.', issues: params.issues });

    const now = clock();
    const denied = requireAutomationToken(request, ALERT_RATE_LIMIT);
    if (denied) return denied;

    const signal = AbortSignal.timeout(ALERT_TIMEOUT_MS);
    const readSweep: ReadSweep = (site, moment, sweepDeps) =>
      sweeps.share(`${site}|${moment}|${sweepDeps.before ?? 'live'}`, now, () => deps.readSweep(site, moment, sweepDeps));
    try {
      const loaded = await deps.loadAlert({ id: params.id, point: params.point }, signal);
      if (!loaded) return automationJson(404, { status: 'none', error: 'No alert is in force at this point.' });
      const { feature, geometry } = loaded;
      const props = feature.properties;

      const allowed = alertLayersFor(props.event);
      if (!allowed.includes(params.layer)) {
        return automationJson(422, { status: 'layer_not_allowed', error: `${props.event} does not offer layer ${params.layer}.`, layer: params.layer, allowed });
      }

      const endMs = Date.parse(props.ends || props.expires);
      const ended = Number.isFinite(endMs) && endMs < now;
      const sentMs = Date.parse(props.sent);
      const choice = await prepareRadar(params.layer, {
        area: geometry ?? pointArea(params.point, NEXRAD_POINT_AREA_M),
        station: params.station,
        now,
        before: ended && Number.isFinite(sentMs) ? sentMs : undefined,
        offsetMinutes: offsetOf(props.sent) ?? 0,
      }, { readSweep, listMrmsFrame: deps.listMrmsFrame, signal });
      if (choice.kind === 'out_of_range') {
        return automationJson(422, {
          status: 'station_out_of_range', error: `${choice.station} does not reach the whole alert area.`, station: choice.station, rangeKm: choice.rangeKm,
        });
      }

      const headers: Record<string, string> = { ...jpegHeaders(fileName(props.event, choice, format), params.download), 'X-EdgeWARN-Layer': choice.layer };
      if (choice.fallback) headers['X-EdgeWARN-Fallback'] = 'no_station';
      const key = [feature.id || props.id, choice.layer, choice.station ?? '', choice.frameMs, format].join('|');
      const cached = jpegs.get(key, now);
      if (cached) return new Response(new Uint8Array(cached), { headers });

      const jpeg = await deps.render({ model: buildAlertCard(feature, now), format, frame: choice, geometry, point: params.point }, { signal });
      jpegs.set(key, jpeg, now);
      return new Response(new Uint8Array(jpeg), { headers });
    } catch (error) {
      if (error instanceof AlertNotFoundError) {
        return automationJson(404, { status: 'not_found', error: 'The NWS does not know this alert id.' });
      }
      return upstreamFailure(error, signal);
    }
  };
}

export const serveAlert = createAlertServer({ ...RADAR_SOURCES, loadAlert: loadAlertForCard, render: renderAlertJpeg });
