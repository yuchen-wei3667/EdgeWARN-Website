'use client';

import Link, { type LinkProps } from 'next/link';
import type { ReactNode } from 'react';
import { markHomeToMapTransition } from '@/utils/navigation/mapLaunchTransition';
import { trackEvent } from '@/utils/analytics';

export function DashboardMapLink({ href, source, children, className }: LinkProps & { source?: string; children: ReactNode; className?: string }) {
  return <Link href={href} className={className} onClick={() => { trackEvent('dashboard_open_map', { source: source ?? 'dashboard_link' }); markHomeToMapTransition(); }}>{children}</Link>;
}
