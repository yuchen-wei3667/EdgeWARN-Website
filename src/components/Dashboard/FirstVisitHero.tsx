'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import homeStyles from './home/home.module.css';

const STORAGE_KEY = 'edgewarn.siteAgreement';

/**
 * The site agreement as one line with "Accept", pinned above the tab bar (bottom of the viewport on desktop).
 * It rises from the bottom when it appears and leaves the same way on accept. Nothing is blocked behind it.
 */
export function FirstVisitHero() {
  const [state, setState] = useState<'hidden' | 'shown' | 'leaving'>('hidden');

  useEffect(() => {
    // Read browser storage after mounting without changing the server render.
    const frame = window.requestAnimationFrame(() => {
      try {
        const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null');
        if (stored?.agreed === true && stored?.version === 1 && stored?.basis === 'explicit-acceptance') return;
      } catch {
        // Missing, invalid, or unavailable storage should still show the notice.
      }

      setState('shown');
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  function acceptAgreement() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
        agreed: true,
        version: 1,
        recordedAt: new Date().toISOString(),
        basis: 'explicit-acceptance',
      }));
    } catch {
      // Acceptance still dismisses this notice, but cannot persist without storage.
    }
    setState('leaving');
  }

  if (state === 'hidden') return null;

  return (
    <section
      className={homeStyles.consent}
      data-gone={state === 'leaving'}
      aria-label="Site agreement"
      onTransitionEnd={event => { if (state === 'leaving' && event.target === event.currentTarget) setState('hidden'); }}
    >
      <p>
        Using EdgeWARN means you agree to the <Link href="/terms">Terms</Link> and <Link href="/privacy">Privacy Policy</Link>.
      </p>
      <button type="button" onClick={acceptAgreement} className={`${homeStyles.btn} ${homeStyles.btnPrimary} ${homeStyles.btnSmall} ${homeStyles.press}`}>
        Accept
      </button>
    </section>
  );
}
