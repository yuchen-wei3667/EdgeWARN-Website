import { fetchSPCOutlook } from '@edgewarn/web-utils/net';
import { fetchWPCEro } from '@edgewarn/web-utils/net';
import { fetchWSSI } from '@edgewarn/web-utils/net';
import type { DashboardLocation, OutlookHit } from '../types';
import { outlookHitsAtPoint } from './outlookHits';

interface LoadedOutlooks {
  hits: OutlookHit[];
  /** Some, not all, of the three outlooks failed. */
  partial: boolean;
}

/** Day 1 SPC, WPC ERO and WSSI hits at the point. Throws when all three fail. */
export async function loadOutlookHits(location: DashboardLocation): Promise<LoadedOutlooks> {
  const results = await Promise.allSettled([fetchSPCOutlook(1, 'categorical', { userAgent: null }), fetchWPCEro(1, { userAgent: null }), fetchWSSI(1, { userAgent: null })]);
  const kinds = ['spc', 'wpc-ero', 'wpc-winter'] as const;
  const collections = results.flatMap((result, index) => result.status === 'fulfilled' ? [{ kind: kinds[index], data: result.value }] : []);
  if (!collections.length) throw new Error('Weather outlook guidance is temporarily unavailable.');
  return { hits: outlookHitsAtPoint(location, collections), partial: results.some(result => result.status === 'rejected') };
}
