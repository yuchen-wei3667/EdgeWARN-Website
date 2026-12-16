import type { HourlyCard } from '@/components/Forecast/types';

export function hourlyHazardLabel(hour: HourlyCard): string {
  if (hour.category === 'thunder') return 'Thunderstorms possible';
  if (hour.category === 'snow' || hour.category === 'sleet' || hour.category === 'freezing-rain') return 'Snow or ice possible';
  if (hour.precipitation != null && hour.precipitation >= 60) return 'Rain likely';
  if (hour.category === 'rain' || (hour.precipitation != null && hour.precipitation >= 30)) return 'Rain possible';
  return 'Quiet';
}

export function summarizeHazardWindow(hours: HourlyCard[]): string | null {
  const hazardous = hours.filter(hour => hourlyHazardLabel(hour) !== 'Quiet');
  if (!hazardous.length) return null;
  if (hazardous.length === 1) return `${hourlyHazardLabel(hazardous[0])} near ${hazardous[0].label}.`;
  if (hazardous[0].label === 'Now') return `${hourlyHazardLabel(hazardous[0])} through ${hazardous[hazardous.length - 1].label}.`;
  return `${hourlyHazardLabel(hazardous[0])} from about ${hazardous[0].label} through ${hazardous[hazardous.length - 1].label}.`;
}
