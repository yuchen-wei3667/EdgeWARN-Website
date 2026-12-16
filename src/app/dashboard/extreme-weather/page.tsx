'use client';

import { Suspense } from 'react';
import { ExtremeWeatherPageClient } from '@/components/Dashboard/extreme-weather/ExtremeWeatherPageClient';
import { SeverePageFallback } from '@/components/Dashboard/extreme-weather/SevereSkeleton';

export default function ExtremeWeatherPage() {
  return (
    <Suspense fallback={<SeverePageFallback />}>
      <ExtremeWeatherPageClient />
    </Suspense>
  );
}
