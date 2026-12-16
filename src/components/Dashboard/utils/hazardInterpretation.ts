import type { OutlookHit, OutlookKind } from '../types';

const SPC: Record<string, [string, number]> = {
  TSTM: ['Thunderstorms are possible today.', 1],
  MRGL: ['Isolated severe thunderstorms are possible today.', 2],
  SLGT: ['Scattered severe thunderstorms are possible today.', 3],
  ENH: ['Numerous severe thunderstorms may develop today.', 4],
  MDT: ['A significant severe-weather episode is possible today.', 5],
  HIGH: ['A major severe-weather outbreak is possible today.', 6],
};

const ERO: Record<string, [string, number]> = {
  Marginal: ['Localized flash flooding is possible.', 2],
  Slight: ['Scattered flash flooding is possible.', 3],
  Moderate: ['Numerous flash floods are possible, including significant events.', 5],
  High: ['A widespread, potentially catastrophic flash-flood event is possible.', 6],
};

const WSSI: Record<string, [string, number]> = {
  'WINTER WEATHER AREA': ['Winter weather may cause travel impacts.', 1],
  MINOR: ['Minor winter-weather impacts are possible.', 2],
  MODERATE: ['Considerable winter-weather disruptions are possible.', 3],
  MAJOR: ['Major winter-weather disruptions are possible.', 5],
  EXTREME: ['Extreme, potentially life-threatening winter-weather impacts are possible.', 6],
};

export function interpretOutlook(kind: OutlookKind, rawCategory: unknown, day = 1): OutlookHit | null {
  const raw = String(rawCategory ?? '').trim();
  const lookup = kind === 'spc' ? SPC : kind === 'wpc-ero' ? ERO : WSSI;
  const normalized = kind === 'spc' || kind === 'wpc-winter' ? raw.toUpperCase() : raw.split(' ')[0];
  const match = lookup[normalized];
  if (!match) return null;
  return {
    kind,
    title: kind === 'spc' ? 'Severe Weather' : kind === 'wpc-ero' ? 'Excessive Rainfall' : 'Winter Weather',
    summary: day === 1 ? match[0] : match[0].replace(/ today\.$/, ' on this day.'),
    technical: kind === 'spc' ? `SPC Day ${day}: ${normalized}` : kind === 'wpc-ero' ? `WPC Day ${day}: ${normalized} Risk` : `WSSI Day ${day}: ${normalized}`,
    priority: match[1],
    day,
    level: normalized,
  };
}
