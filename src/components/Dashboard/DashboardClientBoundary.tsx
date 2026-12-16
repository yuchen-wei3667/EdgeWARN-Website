'use client';

import dynamic from 'next/dynamic';
import type { ReactNode } from 'react';

// Mount the shared provider, shell, and route content only in the browser.
const DashboardClientLayout = dynamic(() => import('@/components/Dashboard/DashboardClientLayout'), {
  ssr: false,
  loading: () => <div role="status" style={{ minHeight: '100vh', padding: '2rem', color: '#e2e8f0' }}>Loading EdgeWARN dashboard…</div>,
});

export default function DashboardClientBoundary({ children }: { children: ReactNode }) {
  return <DashboardClientLayout>{children}</DashboardClientLayout>;
}
