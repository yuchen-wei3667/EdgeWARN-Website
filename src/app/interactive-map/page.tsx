'use client';

import dynamic from 'next/dynamic';

// Dynamic import to avoid SSR of the MapLibre component which depends on window
const InteractiveMap = dynamic(() => import('@/components/Map/InteractiveMap'), {
  ssr: false,
  loading: () => null,
});

export default function InteractiveMapPage() {
  return <InteractiveMap />;
}
