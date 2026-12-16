import type { HazardType, LocationHazard } from '@/components/Dashboard/extreme-weather/types';

/**
 * Severe-tab scope: thunderstorm + flood hazards only.
 * Heat & Cold, Winter, and Tropics live in their own tabs.
 * Forecast-derived wind is not an official severe product, so it stays out:
 * the page shows gusts at the 58 mph severe criterion as a plain text note.
 */
const SEVERE_TAB_HAZARD_TYPES: HazardType[] = ['severe', 'flood'];

export function isSevereTabHazard(hazard: LocationHazard): boolean {
  return SEVERE_TAB_HAZARD_TYPES.includes(hazard.type);
}
