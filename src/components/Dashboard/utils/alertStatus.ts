import type { NWSAlertFeature } from '@/types';
import type { SourceState } from '../types';

/**
 * Whether the alert check at the location can be trusted, and so whether an empty list may read as "no warnings".
 * `unknown` covers a failed check, a partial one (the NWS point source failed) and no check at all.
 * The status pill and the footer both read this, so they can never disagree.
 */
type AlertStatus = 'checking' | 'ok' | 'unknown';

export function alertStatus(weather: { alerts: SourceState<NWSAlertFeature[]> }): AlertStatus {
  const { alerts } = weather;
  if (alerts.error) return 'unknown';
  if (!alerts.updatedAt) return alerts.loading ? 'checking' : 'unknown';
  return 'ok';
}
