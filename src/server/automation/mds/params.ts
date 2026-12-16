import type { DiscussionOffice } from '@/utils/api/discussionText';
import { parseOffice } from '../outlooks/params';

interface MdCardParams {
  type: DiscussionOffice;
  id: number;
  year: number;
  download: boolean;
  /** Every problem with the query; the route answers 400 with all of them. */
  issues: string[];
}

/** First year either office's pages are read for. */
const FIRST_YEAR = 2000;

/**
 * The `/automation/mds` query: `type` and `id` are required; `year` defaults to the current UTC year,
 * since a number alone repeats every year. Unknown keys are ignored.
 */
export function parseMdParams(search: URLSearchParams, now: number): MdCardParams {
  const issues: string[] = [];
  const type = parseOffice(search.get('type'));
  if (!type) issues.push('type must be spc or wpc.');
  const rawId = search.get('id')?.trim() ?? '';
  const id = /^\d{1,4}$/.test(rawId) && Number(rawId) >= 1 ? Number(rawId) : null;
  if (id === null) issues.push('id must be the discussion number, 1 to 9999.');
  const thisYear = new Date(now).getUTCFullYear();
  const rawYear = search.get('year')?.trim();
  let year = thisYear;
  if (rawYear) {
    if (/^\d{4}$/.test(rawYear) && Number(rawYear) >= FIRST_YEAR && Number(rawYear) <= thisYear) year = Number(rawYear);
    else issues.push(`year must be a 4-digit year from ${FIRST_YEAR} to ${thisYear}.`);
  }
  return { type: type ?? 'spc', id: id ?? 0, year, download: search.get('download') === '1', issues };
}
