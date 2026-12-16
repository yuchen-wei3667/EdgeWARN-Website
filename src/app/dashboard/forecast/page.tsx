'use client';

import { useDashboard } from '@/components/Dashboard/DashboardProvider';
import { TenDayForecast } from '@/components/Dashboard/TenDayForecast';

export default function DashboardForecastPage() {
  const { weather } = useDashboard();
  return <TenDayForecast state={weather.forecast} alerts={weather.alerts.data} outlook={weather.outlook.data} />;
}
