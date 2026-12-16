import { buildOutlookCard, type OutlookData } from '@/components/Automation/outlooks/model';
import { formatSuffix, type CardFormat } from '@/components/Automation/shared/cardFormat';
import { OUTLOOK_CACHE_TTL_MS, OUTLOOK_RATE_LIMIT, OUTLOOK_TIMEOUT_MS } from '@/config/automation';
import { requireAutomationToken } from '../auth';
import { automationJson, jpegHeaders, upstreamFailure } from '../http';
import { TtlCache } from '../ttlCache';
import { loadOutlook, OUTLOOK_SOURCES, type OutlookSources } from './loadOutlook';
import { parseOutlookParams } from './params';
import { renderOutlookJpeg, type OutlookRenderInput } from './renderOutlook';

interface OutlookServerDeps {
  sources: OutlookSources;
  render: (input: OutlookRenderInput, deps: { signal: AbortSignal }) => Promise<Buffer>;
  now?: () => number;
}

/** `yyyymmdd-hhmm` (UTC). */
const stamp = (iso: string) => iso.replace(/[-:]/g, '').slice(0, 13).replace('T', '-');

/**
 * The body of `/automation/outlooks` (the post) and `/automation/outlooks/story`, with its sources injected
 * so the tests can stub them. The loaded outlook is cached apart from the JPEGs, so a post and a story asked
 * for together read the feeds once.
 */
export function createOutlookServer(deps: OutlookServerDeps) {
  const outlooks = new TtlCache<Promise<OutlookData>>(OUTLOOK_CACHE_TTL_MS);
  const jpegs = new TtlCache<Buffer>(OUTLOOK_CACHE_TTL_MS);
  const clock = deps.now ?? Date.now;

  return async function serve(request: Request, format: CardFormat): Promise<Response> {
    const params = parseOutlookParams(new URL(request.url).searchParams);
    if (params.issues.length) return automationJson(400, { error: 'The query has problems.', issues: params.issues });
    const denied = requireAutomationToken(request, OUTLOOK_RATE_LIMIT);
    if (denied) return denied;

    const now = clock();
    const signal = AbortSignal.timeout(OUTLOOK_TIMEOUT_MS);
    const { type, day } = params;
    try {
      const data = await outlooks.share(`${type}|${day}`, now, () => loadOutlook({ type, day }, deps.sources, signal, now));
      const time = data.issued ?? data.validStart;
      const headers = jpegHeaders(`edgewarn-outlook-${type}-day${day}-${stamp(time)}${formatSuffix(format)}.jpg`, params.download);
      const key = [type, day, time, format].join('|');
      const cached = jpegs.get(key, now);
      if (cached) return new Response(new Uint8Array(cached), { headers });
      const jpeg = await deps.render({ model: buildOutlookCard(data), format }, { signal });
      jpegs.set(key, jpeg, now);
      return new Response(new Uint8Array(jpeg), { headers });
    } catch (error) {
      return upstreamFailure(error, signal);
    }
  };
}

export const serveOutlook = createOutlookServer({ sources: OUTLOOK_SOURCES, render: renderOutlookJpeg });
