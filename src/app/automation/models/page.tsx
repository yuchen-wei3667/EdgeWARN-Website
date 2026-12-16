'use client';

import dynamic from 'next/dynamic';

// MapLibre and WebCodecs need window, so the runner never renders on the server.
const AutomationExport = dynamic(() => import('@/components/Automation/models/AutomationExport'), {
  ssr: false,
  loading: () => null,
});

export default function AutomationModelsPage() {
  return <AutomationExport />;
}
