'use client';

import { Suspense } from 'react';
import dynamic from 'next/dynamic';

// Dynamic import to avoid SSR: the page draws the charts in the browser
const RaobSounding = dynamic(() => import('@/components/Sounding/RaobSounding').then((m) => m.RaobSounding), {
  ssr: false,
  loading: () => null,
});

export default function RaobSoundingPage() {
  // The page reads its link from the search params, which needs a Suspense boundary
  return <Suspense fallback={null}><RaobSounding /></Suspense>;
}
