import type { ReactNode } from 'react';
import { pageMetadata } from '@/config/site';

// The page is a client component, so its metadata lives here. The canonical drops the map's URL state.
export const metadata = pageMetadata('/interactive-map');

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
