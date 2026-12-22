'use client';

import dynamic from 'next/dynamic';
import { loadMapLibre } from '@/components/Map/maplibre/loadMapLibre';

// Dynamic import to avoid SSR of the MapLibre component which depends on window
const InteractiveMap = dynamic(() => {
  // The map asks for MapLibre only once it has mounted; starting it here downloads both at once.
  void loadMapLibre().catch(() => {});
  return import('@/components/Map/InteractiveMap');
}, {
  ssr: false,
  loading: () => null,
});

export default function InteractiveMapPage() {
  return <InteractiveMap />;
}
