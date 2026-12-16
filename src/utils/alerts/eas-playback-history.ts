import { readTimestampHistory, recordTimestampHistory } from '../helpers/timestampHistory.ts';

const STORAGE_KEY = 'edgewarn-dashboard-eas-played-v1';
type PlaybackStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function readPlayedEASAlerts(storage: PlaybackStorage, now = Date.now()): Set<string> {
  return new Set(Object.keys(readTimestampHistory(storage, STORAGE_KEY, now)));
}

export function recordPlayedEASAlerts(keys: Iterable<string>, storage: PlaybackStorage, now = Date.now()): void {
  recordTimestampHistory(storage, STORAGE_KEY, keys, now);
}
