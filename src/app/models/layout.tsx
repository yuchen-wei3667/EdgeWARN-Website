import type { ReactNode } from 'react';
import { pageMetadata } from '@/config/site';
import WhatsNew from '@/components/WhatsNew/WhatsNew';
import { routeReleaseNotes } from '@/server/releases/releaseNotes';

export const metadata = pageMetadata('/models');

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <WhatsNew route="models" releases={routeReleaseNotes('models')} />
    </>
  );
}
