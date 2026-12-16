import { buildMdCard } from '@/components/Automation/mds/model';
import { formatSuffix, type CardFormat } from '@/components/Automation/shared/cardFormat';
import { MD_CACHE_TTL_MS, MD_EXPIRED_CACHE_TTL_MS, MD_RATE_LIMIT, MD_TIMEOUT_MS } from '@/config/automation';
import { requireAutomationToken } from '../auth';
import { automationJson, jpegHeaders, upstreamFailure } from '../http';
import { TtlCache } from '../ttlCache';
import { fetchPage, loadMd, MdNotFoundError, type FetchPage, type LoadedMd } from './loadMd';
import { parseMdParams } from './params';
import { renderMdJpeg, type MdRenderInput } from './renderMd';

interface MdServerDeps {
  fetchPage: FetchPage;
  render: (input: MdRenderInput, deps: { signal: AbortSignal }) => Promise<Buffer>;
  now?: () => number;
}

/**
 * The body of `/automation/mds` (the post) and `/automation/mds/story`, with its page fetcher injected so
 * the tests can stub it. A discussion is cached apart from its JPEGs, so a post and a story asked for
 * together read the page once; once its valid period has ended, both are kept a day, since it never changes.
 */
export function createMdServer(deps: MdServerDeps) {
  const live = { mds: new TtlCache<Promise<LoadedMd>>(MD_CACHE_TTL_MS), jpegs: new TtlCache<Buffer>(MD_CACHE_TTL_MS) };
  const ended = { mds: new TtlCache<Promise<LoadedMd>>(MD_EXPIRED_CACHE_TTL_MS), jpegs: new TtlCache<Buffer>(MD_EXPIRED_CACHE_TTL_MS) };
  const clock = deps.now ?? Date.now;

  return async function serve(request: Request, format: CardFormat): Promise<Response> {
    const now = clock();
    const params = parseMdParams(new URL(request.url).searchParams, now);
    if (params.issues.length) return automationJson(400, { error: 'The query has problems.', issues: params.issues });
    const denied = requireAutomationToken(request, MD_RATE_LIMIT);
    if (denied) return denied;

    const signal = AbortSignal.timeout(MD_TIMEOUT_MS);
    const { type, id, year } = params;
    const mdKey = `${type}|${year}|${id}`;
    try {
      const md = await (ended.mds.get(mdKey, now) ?? live.mds.share(mdKey, now, () => loadMd({ type, id, year }, deps.fetchPage, signal, now)));
      const over = !!md.validEnd && Date.parse(md.validEnd) < now;
      const caches = over ? ended : live;
      if (over && !ended.mds.get(mdKey, now)) ended.mds.set(mdKey, Promise.resolve(md), now);
      const headers = jpegHeaders(`edgewarn-md-${type}-${id}-${year}${formatSuffix(format)}.jpg`, params.download);
      const key = `${mdKey}|${format}`;
      const cached = caches.jpegs.get(key, now);
      if (cached) return new Response(new Uint8Array(cached), { headers });
      const jpeg = await deps.render({ model: buildMdCard(md, now), format }, { signal });
      caches.jpegs.set(key, jpeg, now);
      return new Response(new Uint8Array(jpeg), { headers });
    } catch (error) {
      if (error instanceof MdNotFoundError) {
        return automationJson(404, { status: 'not_found', error: `No ${type.toUpperCase()} discussion ${id} in ${year}.` });
      }
      return upstreamFailure(error, signal);
    }
  };
}

export const serveMd = createMdServer({ fetchPage, render: renderMdJpeg });
