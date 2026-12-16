'use client';

import type { ReactNode } from 'react';
import { DashboardProvider } from './DashboardProvider';
import { DashboardShell } from './DashboardShell';
import { DailyForecastPreferences } from './DailyForecastPreferences';

export default function DashboardClientLayout({ children }: { children: ReactNode }) {
  return (
    <DailyForecastPreferences><DashboardProvider>
      <DashboardShell>{children}</DashboardShell>
    </DashboardProvider></DailyForecastPreferences>
  );
}
