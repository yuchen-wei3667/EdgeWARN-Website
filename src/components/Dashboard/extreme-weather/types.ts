export type HazardLevel = 'Minimal' | 'Low' | 'Elevated' | 'Significant' | 'Severe';

export type HazardType =
  | 'severe'
  | 'flood'
  | 'heat'
  | 'cold'
  | 'wind'
  | 'winter'
  | 'tropical'
  | 'fire';

export interface LocationHazard {
  type: HazardType;
  level: HazardLevel;
  /** 0-based offset from today (0 = today / Day 1). */
  dayIndex: number;
  start?: string | null;
  end?: string | null;
  headline: string;
  summary: string;
  /** Official issuer, e.g. 'SPC', 'WPC', 'NWS'. Never 'EdgeWARN' for the source itself. */
  officialSource: string;
  officialCategory?: string;
  probability?: string | number | null;
  affectsPoint: boolean;
  distanceKm?: number | null;
  sourceUpdatedAt: string | null;
}

export interface HazardDay {
  dayIndex: number;
  /** e.g. '2026-09-13' in location time zone; falls back to UTC date. */
  dateKey: string;
  label: string;
  level: HazardLevel;
  hazards: LocationHazard[];
}

/** 0-based day indexes whose official outlook loaded, per source. A day missing here has no data, not no risk. */
export interface OutlookCoverage {
  spc: number[];
  ero: number[];
}

export interface LocationHazardsResult {
  hazards: LocationHazard[];
  heroLevel: HazardLevel;
  activeWarnings: LocationHazard[];
  timeline: HazardDay[];
  updatedAt: string | null;
  errors: string[];
  coverage: OutlookCoverage;
}
