'use client';

import dynamic from 'next/dynamic';

// Dynamic import to avoid SSR of the sounding page, which reads window.location and loads MapLibre and a worker
const SoundingAnalyzer = dynamic(() => import('@/components/Sounding/SoundingAnalyzer').then((m) => m.SoundingAnalyzer), {
  ssr: false,
  loading: () => null,
});

export default function SoundingPage() {
  return <SoundingAnalyzer />;
}
