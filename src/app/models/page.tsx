'use client';

import dynamic from 'next/dynamic';

// Dynamic import to avoid SSR of the MapLibre component which depends on window
const ModelViewer = dynamic(() => import('@/components/ModelViewer/ModelViewer'), {
  ssr: false,
  loading: () => null,
});

export default function ModelsPage() {
  return <ModelViewer />;
}
