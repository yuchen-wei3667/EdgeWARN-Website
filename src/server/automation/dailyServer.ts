import type { NextRequest } from 'next/server';
import { isSchoolWeekday, type DailyCardModel } from '@/components/Automation/daily/model';
import { localDateKey } from '@/components/Forecast/daily-details/time';
import {
  DAILY_CACHE_TTL_MS, DAILY_RATE_LIMIT, HOME_POINT, parseAutomationLocation, parseDailySlide, parseSchoolMode, roundAutomationPoint, type DailySlide,
} from '@/config/automation';
import { automationJson, jpegHeaders } from './http';
import { requireAutomationToken } from './auth';
import type { DailyFormat } from './renderDaily';
import { TtlCache } from './ttlCache';

/** The forecast, or a brief worth posting, could not be had. The route answers 502 and never posts a partial card. */
export class DailyUnavailableError extends Error {}

export interface DailyModelRequest {
  point: { lat: number; lon: number };
  now: number;
  schoolDay: boolean;
  baseUrl: string;
}

interface DailyServerDeps {
  /** The card's content for one place, day and school mode; a `DailyUnavailableError` answers 502. */
  loadModel: (request: DailyModelRequest) => Promise<DailyCardModel>;
  render: (model: DailyCardModel, format: DailyFormat, slide: DailySlide) => Promise<Buffer>;
  now?: () => number;
  /**
   * Called after a feed cover is drawn, to add the day to the post log. A failure is logged and never
   * fails the request: the card is already drawn.
   */
  record?: (point: { lat: number; lon: number }, model: DailyCardModel) => Promise<void>;
}

/**
 * The body of `/automation/daily` (feed post, one of three carousel slides) and
 * `/automation/daily/story`: the same parameters, brief and card, drawn in the given format, with the
 * model loader and renderer injected so the tests can stub them. Both need an `auth_token`; a valid
 * token's requests count against its own limit, and requests without one against the per-client limit.
 */
export function createDailyServer(deps: DailyServerDeps) {
  const jpegs = new TtlCache<Buffer>(DAILY_CACHE_TTL_MS);
  /**
   * The card's content per place, day and school mode. The bot fetches a carousel's slides seconds
   * apart, and they must come from one forecast, or the cover and the week could disagree on the high.
   * The promise is kept, so slides asked for at once share one fetch; a failure is dropped at once.
   */
  const models = new TtlCache<Promise<DailyCardModel>>(DAILY_CACHE_TTL_MS);
  const clock = deps.now ?? Date.now;

  return async function serve(request: NextRequest, format: DailyFormat): Promise<Response> {
    const params = request.nextUrl.searchParams;
    const parsed = parseAutomationLocation(params.get('location'));
    if (!parsed) return automationJson(400, { error: 'location must be "lat,lon", for example 41.00,-73.80.' });
    const mode = parseSchoolMode(params.get('school'));
    if (!mode) return automationJson(400, { error: 'school must be "on" or "off".' });
    const slide = parseDailySlide(params.get('slide'));
    if (!slide) return automationJson(400, { error: 'slide must be "cover", "hourly" or "week".' });
    if (format === 'story' && slide !== 'cover') {
      return automationJson(400, { error: 'The story is one image: slide must be "cover". Instagram does not allow carousels in stories.' });
    }
    const now = clock();
    const denied = requireAutomationToken(request, DAILY_RATE_LIMIT, { now });
    if (denied) return denied;
    const point = roundAutomationPoint(parsed);

    const scroll = params.has('scroll') && !['off', 'false', '0'].includes(params.get('scroll') ?? '');
    const timeZone = HOME_POINT.timeZone;
    const schoolDay = mode === 'auto' ? isSchoolWeekday(now, timeZone) : mode === 'on';
    const dateKey = localDateKey(now, timeZone);
    const modelKey = `${point.lat},${point.lon},${dateKey},${schoolDay ? 'on' : 'off'}`;
    const key = `${modelKey},${scroll ? 'scroll' : ''},${format},${slide}`;
    const suffix = `${format === 'story' ? '-story' : ''}${slide === 'cover' ? '' : `-${slide}`}`;
    const headers = jpegHeaders(`edgewarn-daily-${dateKey}${suffix}.jpg`);

    const cached = jpegs.get(key, now);
    if (cached) return new Response(new Uint8Array(cached), { headers });

    try {
      const model = await models.share(modelKey, now, () => deps.loadModel({ point, now, schoolDay, baseUrl: request.nextUrl.origin }));
      const jpeg = await deps.render({ ...model, scroll }, format, slide);
      jpegs.set(key, jpeg, now);
      if (deps.record && format === 'feed' && slide === 'cover') {
        await deps.record(point, model).catch(error => console.warn('[automation/daily] could not write the post log', error));
      }
      return new Response(new Uint8Array(jpeg), { headers });
    } catch (error) {
      if (error instanceof DailyUnavailableError) {
        return automationJson(502, { error: 'Forecast unavailable from NWS. Try again in a few minutes.' });
      }
      throw error;
    }
  };
}
