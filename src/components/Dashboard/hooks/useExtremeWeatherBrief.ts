'use client';

import { useMemo } from 'react';
import type { ForecastBundle } from '@/components/Forecast/types';
import type { NWSAlertFeature } from '@/types';
import type { OutlookHit } from '../types';
import type { LocalDiscussion } from './useDashboardDiscussions';
import type { LightningCandidate } from '@edgewarn/web-utils/mrms';
import type { StormProbImpact } from '../utils/stormProb';
import { buildDashboardBrief, type DashboardBrief } from '../utils/dashboardBrief';

export type { DashboardBrief };

export function useExtremeWeatherBrief(
  alerts: NWSAlertFeature[],
  outlook: OutlookHit[],
  forecast: ForecastBundle | null,
  discussions: LocalDiscussion[],
  stormProb: StormProbImpact[] = [],
  lightning: LightningCandidate | null = null,
): DashboardBrief {
  return useMemo(
    () => buildDashboardBrief({ alerts, outlook, forecast, discussions, stormProb, lightning }),
    [alerts, forecast, outlook, discussions, stormProb, lightning],
  );
}
