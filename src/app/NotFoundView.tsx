'use client';

import { useEffect } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LandingFooter, LandingNav } from '@/components/Landing/LandingChrome';
import { useMapContext } from '@/components/Map/context/MapContext';
import '@/components/Landing/landing.css';
import styles from './not-found.module.css';

const HomepageMap = dynamic(() => import('@/components/Map/HomepageMap'), {
  ssr: false,
  loading: () => null,
});

/**
 * The 404, drawn as the landing's hero: the same nav, gradient headline, buttons, scrim and footer (all from
 * landing.css), over live radar instead of the archived storm.
 */
export default function NotFoundView({ fontClassName, modelCount }: { fontClassName: string; modelCount: number }) {
  const pathname = usePathname();
  const { connectionStatus, handleConnect } = useMapContext();

  // The connection only auto-starts on the map pages, and a 404 can be at any path,
  // so start it here to give the backdrop its radar frames.
  useEffect(() => {
    if (connectionStatus === 'idle') void handleConnect();
  }, [connectionStatus, handleConnect]);

  return (
    <div className={`ew-landing ${fontClassName} ${styles.page}`}>
      <LandingNav home="/" modelCount={modelCount} />

      <main className={`stage ${styles.stage}`}>
        <div className="map" aria-hidden="true">
          <div className="zoom"><div className="ew-home-map"><HomepageMap /></div></div>
        </div>
        <section className="hero" aria-labelledby="not-found-title">
          <div className="copy">
            <h1 id="not-found-title">There&apos;s no page at this address.</h1>
            <p className="line1">
              {pathname ? <>Nothing lives at <code className={styles.path}>{pathname}</code>. </> : null}
              The link may be old or mistyped. Start again from the homepage, or check the weather where you are.
            </p>
            <div className="acts">
              <Link className="btn on-dark" href="/">Go to the homepage</Link>
              <Link className="btn line" href="/dashboard">Open dashboard</Link>
            </div>
          </div>
        </section>
      </main>

      <LandingFooter />
    </div>
  );
}
