import type { ReactNode } from 'react';
import DashboardClientBoundary from '@/components/Dashboard/DashboardClientBoundary';
import { pageMetadata } from '@/config/site';

// A server file so it can export metadata; the sub-routes override it in their own layouts.
export const metadata = pageMetadata('/dashboard');

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <DashboardClientBoundary>{children}</DashboardClientBoundary>;
}
