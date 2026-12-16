import { fetchWithTimeout } from '@edgewarn/web-utils/net';
import { extractDiscussionText, parseDiscussionText, type DiscussionOffice, type DiscussionText } from '@/utils/api/discussionText';
import { UpstreamError } from '../http';

/** The page fetcher; the tests replace it. */
export type FetchPage = (url: string, signal: AbortSignal) => Promise<{ status: number; text: string }>;

export const fetchPage: FetchPage = async (url, signal) => {
  const response = await fetchWithTimeout(url, { signal, cache: 'no-store', timeoutMs: 15_000 });
  return { status: response.status, text: await response.text() };
};

/** No discussion with that number in that year. */
export class MdNotFoundError extends Error {}

export type LoadedMd = DiscussionText & { polygon: GeoJSON.Polygon };

/** The page the product text is on: SPC's current-year page or its yearly archive; WPC's MPD page. */
export function mdSourceUrl(type: DiscussionOffice, id: number, year: number, now: number): string {
  const number = String(id).padStart(4, '0');
  if (type === 'wpc') return `https://www.wpc.ncep.noaa.gov/metwatch/metwatch_mpd_multi.php?md=${id}&yr=${year}`;
  return year === new Date(now).getUTCFullYear()
    ? `https://www.spc.noaa.gov/products/md/md${number}.html`
    : `https://www.spc.noaa.gov/products/md/${year}/md${number}.html`;
}

const HEADINGS: Record<DiscussionOffice, RegExp> = { spc: /Mesoscale Discussion\s+\d+/i, wpc: /Mesoscale Precipitation Discussion\s+\d+/i };

/**
 * The discussion, read and parsed. SPC answers 404 for a number it has not issued; WPC answers with a page
 * (often a 500) that holds no product, so a page without the product's heading is not found too. A product
 * without its number, concern or outline is a feed that has changed: `UpstreamError`.
 */
export async function loadMd(request: { type: DiscussionOffice; id: number; year: number }, fetcher: FetchPage, signal: AbortSignal, now: number): Promise<LoadedMd> {
  const { type, id, year } = request;
  const source = type === 'spc' ? 'SPC' : 'WPC';
  let page;
  try {
    page = await fetcher(mdSourceUrl(type, id, year, now), signal);
  } catch (error) {
    throw signal.aborted ? error : new UpstreamError(source, error);
  }
  const text = extractDiscussionText(page.text);
  if (page.status === 404 || (type === 'wpc' && !HEADINGS.wpc.test(text))) throw new MdNotFoundError(`${type} ${id} ${year}`);
  if (page.status >= 400) throw new UpstreamError(source, new Error(`HTTP ${page.status}`));
  const parsed = parseDiscussionText(text, type);
  if (!HEADINGS[type].test(text) || parsed.number !== id) throw new MdNotFoundError(`${type} ${id} ${year}`);
  if (!parsed.polygon || !parsed.concerning) throw new UpstreamError(source, new Error('discussion without its concern or outline'));
  return { ...parsed, polygon: parsed.polygon };
}
