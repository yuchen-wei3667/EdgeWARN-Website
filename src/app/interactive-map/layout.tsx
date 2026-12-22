import type { ReactNode } from 'react';
import { preconnect } from 'react-dom';
import { MRMS_BUCKET_URL } from '@edgewarn/web-utils/mrms';
import { OPENFREEMAP_DARK_STYLE } from '@/config/basemap';
import { pageMetadata } from '@/config/site';
import WhatsNew from '@/components/WhatsNew/WhatsNew';
import { routeReleaseNotes } from '@/server/releases/releaseNotes';

// The page is a client component, so its metadata lives here. The canonical drops the map's URL state.
export const metadata = pageMetadata('/interactive-map');

export default function Layout({ children }: { children: ReactNode }) {
  // The first requests the map makes: the basemap style and the listing of radar scans. Their connections are open by
  // the time the scripts have loaded. `anonymous` because a page's fetches use a connection of their own.
  for (const url of [OPENFREEMAP_DARK_STYLE, MRMS_BUCKET_URL]) preconnect(new URL(url).origin, { crossOrigin: 'anonymous' });
  return (
    <>
      {children}
      <WhatsNew route="map" releases={routeReleaseNotes('map')} />
    </>
  );
}
