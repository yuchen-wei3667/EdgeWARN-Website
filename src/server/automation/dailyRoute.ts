import { buildDailyCard, type DailyCardModel } from '@/components/Automation/daily/model';
import { DAILY_TIMEOUT_MS, HOME_POINT } from '@/config/automation';
import { localDateKey } from '@/components/Forecast/daily-details/time';
import { createDailyServer, type DailyModelRequest } from './dailyServer';
import { gatherDashboardInputs } from './gatherDashboard';
import { readHistory, recordPost } from './dailyHistory';
import { renderDailyJpeg } from './renderDaily';

async function dailyModel({ point, now, schoolDay, baseUrl }: DailyModelRequest): Promise<DailyCardModel> {
  const isHome = point.lat === HOME_POINT.lat && point.lon === HOME_POINT.lon;
  const [inputs, history] = await Promise.all([
    gatherDashboardInputs(
      { lat: point.lat, lon: point.lon, name: isHome ? HOME_POINT.label : `${point.lat},${point.lon}`, source: 'manual' },
      { now, baseUrl, signal: AbortSignal.timeout(DAILY_TIMEOUT_MS) },
    ),
    readHistory(point, localDateKey(now, HOME_POINT.timeZone)),
  ]);
  const { city, state } = inputs.forecast.location;
  return buildDailyCard({
    brief: inputs.brief,
    forecast: inputs.forecast,
    now,
    schoolDay,
    place: isHome ? HOME_POINT.label : [city, state].filter(Boolean).join(', '),
    history,
  });
}

/**
 * The body of `/automation/daily` and `/automation/daily/story` (see `createDailyServer`), reading the
 * forecast through the dashboard inputs and the post log, and drawing with `@napi-rs/canvas`. The feed
 * cover's first draw of a day adds that day to the log.
 */
export const serveDaily = createDailyServer({
  loadModel: dailyModel,
  render: renderDailyJpeg,
  record: (point, model) => recordPost(point, model.post),
});
