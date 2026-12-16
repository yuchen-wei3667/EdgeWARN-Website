'use client';

import { ExpiringMap, ExpiringSet } from '../../../utils/helpers/expiringMap.ts';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { NWSAlertFeature } from '@/types';
import { normalizeOfficialAlertId } from '@edgewarn/web-utils/alerts';
import { alertEASKey, isEASVerificationCandidate } from '@edgewarn/web-utils/alerts';
import { readPlayedEASAlerts, recordPlayedEASAlerts } from '@/utils/alerts/eas-playback-history';
import type { EASVerification } from '@edgewarn/web-utils/alerts/nws';
import { playEASAudio, unlockEASAudio } from '@/utils/helpers/eas-audio';

/**
 * Verifies top-banner alerts against the raw weather.gov text product
 * (`/api/nws/eas`) for a "BULLETIN - EAS ACTIVATION REQUESTED" request and
 * plays the EAS tone for newly verified alerts.
 *
 * Returns the verified EAS alerts plus replay affordance state. Playback is
 * deduplicated across mounts via localStorage.
 */
export function useEASVerification(rawAlerts: NWSAlertFeature[]) {
  const playedAlerts = useRef(new ExpiringSet<string>());
  const checkedAlerts = useRef(new ExpiringMap<string, EASVerification>());
  const pendingChecks = useRef(new Map<string, Promise<EASVerification | null>>());
  const pendingSound = useRef(false);
  const pendingPlaybackKeys = useRef(new Set<string>());
  const [needsInteraction, setNeedsInteraction] = useState(false);
  const [easKeys, setEasKeys] = useState(() => new Set<string>());
  const [currentEasKeys, setCurrentEasKeys] = useState(() => new Set<string>());

  const topAlerts = useMemo(() => rawAlerts.filter(isEASVerificationCandidate), [rawAlerts]);
  const easAlerts = useMemo(() => topAlerts.filter(alert => easKeys.has(alertEASKey(alert))), [topAlerts, easKeys]);
  const currentEasAlerts = useMemo(() => topAlerts.filter(alert => currentEasKeys.has(alertEASKey(alert))), [topAlerts, currentEasKeys]);

  const playEASTone = useCallback((keys: string[] = []) => {
    keys.forEach(key => pendingPlaybackKeys.current.add(key));
    pendingSound.current = true;
    window.setTimeout(() => {
      if (pendingSound.current) setNeedsInteraction(true);
    }, 0);
    void playEASAudio().then(played => {
      pendingSound.current = !played;
      setNeedsInteraction(!played);
      if (played && pendingPlaybackKeys.current.size) {
        const completedKeys = [...pendingPlaybackKeys.current];
        completedKeys.forEach(key => playedAlerts.current.add(key));
        pendingPlaybackKeys.current.clear();
        try { recordPlayedEASAlerts(completedKeys, window.localStorage); } catch { /* Storage may be unavailable. */ }
      }
    }).catch(() => {
      setNeedsInteraction(true);
    });
  }, []);

  useEffect(() => {
    try {
      for (const key of readPlayedEASAlerts(window.localStorage)) playedAlerts.current.add(key);
    } catch { /* In-memory deduplication still works when storage is unavailable. */ }
  }, []);

  useEffect(() => {
    const unlock = () => {
      void unlockEASAudio().then(unlocked => {
        if (unlocked && pendingSound.current) playEASTone();
      });
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [playEASTone]);

  useEffect(() => {
    if (!currentEasAlerts.length) {
      pendingSound.current = false;
      pendingPlaybackKeys.current.clear();
    }
  }, [currentEasAlerts.length]);

  useEffect(() => {
    if (!topAlerts.length) return;
    let cancelled = false;
    void Promise.all(topAlerts.map(async alert => {
      const key = alertEASKey(alert);
      const cached = checkedAlerts.current.get(key);
      if (cached) return { key, verification: cached };

      let request = pendingChecks.current.get(key);
      if (!request) {
        const id = normalizeOfficialAlertId(alert.id || alert.properties.id);
        request = fetch(`/api/nws/eas?id=${encodeURIComponent(id)}`, { cache: 'no-store' })
          .then(async response => response.ok ? response.json() as Promise<EASVerification> : null)
          .then(result => result?.matched ? result : null)
          .catch(() => null)
          .finally(() => pendingChecks.current.delete(key));
        pendingChecks.current.set(key, request);
      }
      const verification = await request;
      if (verification) checkedAlerts.current.set(key, verification);
      return { key, verification };
    })).then(results => {
      if (cancelled) return;
      const verifiedKeys = new Set(results.filter(result => result.verification?.easRequested).map(result => result.key));
      const currentKeys = new Set(results.filter(result => result.verification?.currentIssuanceRequestsEAS).map(result => result.key));
      setEasKeys(verifiedKeys);
      setCurrentEasKeys(currentKeys);
      const newKeys = [...currentKeys]
        .filter(key => !playedAlerts.current.has(key) && !pendingPlaybackKeys.current.has(key));
      if (newKeys.length) {
        playEASTone(newKeys);
      }
    });
    return () => { cancelled = true; };
  }, [topAlerts, playEASTone]);

  return { easAlerts, easKeys, currentEasKeys, needsInteraction, playEASTone };
}
