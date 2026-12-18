'use client';

import { useEffect, useState, type ComponentType } from 'react';

// Loaded in the browser only (MapLibre needs window), and without Suspense: `next/dynamic` suspends, and React holds
// back the commit that resolves a suspended boundary until 300 ms after its fallback showed, which delayed every
// effect of the viewer (the run listing, the map, the first frame) by about a quarter of a second on each visit.
export default function ModelsPage() {
  const [ModelViewer, setModelViewer] = useState<ComponentType | null>(null);
  useEffect(() => {
    let live = true;
    void import('@/components/ModelViewer/ModelViewer').then((m) => { if (live) setModelViewer(() => m.default); });
    return () => { live = false; };
  }, []);
  return ModelViewer ? <ModelViewer /> : null;
}
