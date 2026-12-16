import type { ReactNode } from 'react';
import { pageMetadata } from '@/config/site';

export const metadata = pageMetadata('/dashboard/extreme-weather');

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
