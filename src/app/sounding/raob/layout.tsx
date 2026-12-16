import type { ReactNode } from 'react';
import { pageMetadata } from '@/config/site';

export const metadata = pageMetadata('/sounding/raob');

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
