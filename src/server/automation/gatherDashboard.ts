import { fetchForecastBundle } from '@/components/Forecast/forecast-utils';
import type { ForecastBundle } from '@/components/Forecast/types';
import type { DashboardLocation, OutlookHit } from '@/components/Dashboard/types';
import { buildDashboardBrief, type DashboardBrief } from '@/components/Dashboard/utils/dashboardBrief';
import { loadLocalDiscussions, type LocalDiscussion } from '@/components/Dashboard/utils/loadDiscussions';
import { loadOutlookHits } from '@/components/Dashboard/utils/loadOutlooks';
import { DailyUnavailableError } from './dailyServer';
import { abortable } from '@/server/automation/http';

interface DashboardInputs {
  forecast: ForecastBundle;
  outlook: OutlookHit[];
  discussions: LocalDiscussion[];
  brief: DashboardBrief;
}

function settled<T>(result: PromiseSettledResult<T>, fallback: T): T {
  return result.status === 'fulfilled' ? result.value : fallback;
}

/**
 * What `DashboardProvider` assembles for the home page, gathered on the
 * server with the same loaders, then the same brief. A failed source becomes
 * the empty value the hooks leave in their state; only the forecast is required.
 *
 * Lightning is always null here: `LightningClient` decodes MRMS through the
 * map's Web Worker, which Node does not have. The brief treats null lightning
 * as "no candidate", as the home page does before lightning loads, and
 * lightning only adds guidance or a current-hazard lead, so a 7 AM card
 * without it is acceptable (precedence rule 2.1: an unavailable product is
 * not evidence of no hazard).
 */
export async function gatherDashboardInputs(
  location: DashboardLocation,
  options: { now: number; baseUrl: string; signal: AbortSignal },
): Promise<DashboardInputs> {
  const { now, baseUrl, signal } = options;
  const [forecastResult, outlookResult, discussionsResult] = await abortable(Promise.allSettled([
    fetchForecastBundle(location, signal),
    loadOutlookHits(location),
    loadLocalDiscussions(location, { baseUrl }),
  ]), signal).catch(() => { throw new DailyUnavailableError('Timed out gathering the forecast.'); });

  const forecast = forecastResult.status === 'fulfilled' ? forecastResult.value.data : null;
  if (!forecast?.details) throw new DailyUnavailableError('The NWS forecast is unavailable.');

  const outlook = settled(outlookResult, { hits: [], partial: false }).hits;
  const discussions = settled(discussionsResult, { discussions: [], partial: false }).discussions;

  const brief = buildDashboardBrief({ alerts: [], outlook, forecast, discussions, stormProb: [], lightning: null }, now);
  if (brief.kind === 'unavailable') throw new DailyUnavailableError('The forecast is not complete enough for a briefing.');
  return { forecast, outlook, discussions, brief };
}
