import type { OutlookDay, OutlookType } from '@/components/Automation/outlooks/model';

interface OutlookCardParams {
  type: OutlookType;
  day: OutlookDay;
  download: boolean;
  /** Every problem with the query; the route answers 400 with all of them. */
  issues: string[];
}

/** `spc` or `wpc`, any case, or null. */
export function parseOffice(raw: string | null): OutlookType | null {
  const value = raw?.trim().toLowerCase();
  return value === 'spc' || value === 'wpc' ? value : null;
}

/**
 * The `/automation/outlooks` query: `type` and `day` are required; days 6-8 are not offered. Unknown
 * keys are ignored. `auth_token` is not read here.
 */
export function parseOutlookParams(search: URLSearchParams): OutlookCardParams {
  const issues: string[] = [];
  const type = parseOffice(search.get('type'));
  if (!type) issues.push('type must be spc or wpc.');
  const rawDay = search.get('day')?.trim() ?? '';
  const day = /^[1-5]$/.test(rawDay) ? (Number(rawDay) as OutlookDay) : null;
  if (!day) issues.push('day must be 1, 2, 3, 4 or 5.');
  return { type: type ?? 'spc', day: day ?? 1, download: search.get('download') === '1', issues };
}
