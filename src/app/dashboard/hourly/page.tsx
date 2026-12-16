'use client';

import { useDashboard } from '@/components/Dashboard/DashboardProvider';
import { HourlyForecast } from '@/components/Dashboard/HourlyForecast';

export default function DashboardHourlyPage() {
  const { location, weather } = useDashboard();
  return <HourlyForecast key={location ? `${location.lat},${location.lon}` : 'no-location'} location={location} state={weather.forecast} alerts={weather.alerts.data} />;
}
