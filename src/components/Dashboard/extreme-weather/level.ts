import type { HazardLevel } from './types';

const ORDER: HazardLevel[] = ['Minimal', 'Low', 'Elevated', 'Significant', 'Severe'];

export function maxLevel(...levels: HazardLevel[]): HazardLevel {
  let best: HazardLevel = 'Minimal';
  for (const level of levels) {
    if (ORDER.indexOf(level) > ORDER.indexOf(best)) best = level;
  }
  return best;
}

export function spcToLevel(raw: unknown): HazardLevel | null {
  const normalized = String(raw ?? '').trim().toUpperCase();
  switch (normalized) {
    case 'TSTM': return 'Low';
    case 'MRGL': return 'Elevated';
    case 'SLGT': return 'Elevated';
    case 'ENH': return 'Significant';
    case 'MDT': return 'Significant';
    case 'HIGH': return 'Severe';
    default: return null;
  }
}

export function eroToLevel(raw: unknown): HazardLevel | null {
  const normalized = String(raw ?? '').trim().split(' ')[0].toUpperCase();
  switch (normalized) {
    case 'MARGINAL': return 'Low';
    case 'SLIGHT': return 'Elevated';
    case 'MODERATE': return 'Significant';
    case 'HIGH': return 'Severe';
    default: return null;
  }
}

export function wssiToLevel(raw: unknown): HazardLevel | null {
  const normalized = String(raw ?? '').trim().toUpperCase();
  switch (normalized) {
    case 'WINTER WEATHER AREA': return 'Low';
    case 'MINOR': return 'Low';
    case 'MODERATE': return 'Elevated';
    case 'MAJOR': return 'Significant';
    case 'EXTREME': return 'Severe';
    default: return null;
  }
}

export function severityToLevel(severity: unknown): HazardLevel {
  switch (String(severity ?? '').trim().toLowerCase()) {
    case 'extreme': return 'Severe';
    case 'severe': return 'Significant';
    case 'moderate': return 'Elevated';
    case 'minor': return 'Low';
    default: return 'Minimal';
  }
}

export function spcProbabilityToLevel(percent: number | null): HazardLevel | null {
  if (percent == null || !Number.isFinite(percent)) return null;
  if (percent >= 30) return 'Significant';
  if (percent >= 15) return 'Elevated';
  if (percent >= 5) return 'Low';
  if (percent >= 2) return 'Minimal';
  return null;
}
