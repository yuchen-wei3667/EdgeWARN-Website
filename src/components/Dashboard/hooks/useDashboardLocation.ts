'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useManualLocation, type ManualLocation } from '@/hooks/useManualLocation';
import { useUserLocation } from '@/hooks/useUserLocation';
import { placeLabel, searchLocation } from '@/utils/geo/nominatim';
import { trackEvent } from '@/utils/analytics';
import {
  DASHBOARD_LOCATION_PARAM,
  formatLocationParam,
  locationParamMatches,
  parseLocationParam,
  shouldDeferLocationUrlSync,
} from '../utils/locationParam';
import type { DashboardLocation } from '../types';

const COORD_EPSILON = 0.00005;

function coordsClose(aLat: number, aLon: number, bLat: number, bLon: number): boolean {
  return Math.abs(aLat - bLat) < COORD_EPSILON && Math.abs(aLon - bLon) < COORD_EPSILON;
}

export function useDashboardLocation() {
  const manual = useManualLocation();
  const gps = useUserLocation({ manualLocation: manual.settings.location, manualEnabled: manual.settings.enabled });
  const { startTracking, stopTracking } = gps;
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const locationParam = searchParams.get(DASHBOARD_LOCATION_PARAM);
  const [resolvingQuery, setResolvingQuery] = useState(false);
  const pendingCoordinateParamRef = useRef<string | null>(null);
  const resolvedQueryRef = useRef<string | null>(null);
  const resolvingQueryRef = useRef<string | null>(null);

  useEffect(() => {
    if (!manual.settings.enabled) startTracking();
    return stopTracking;
  }, [manual.settings.enabled, startTracking, stopTracking]);

  // The dashboard needs one location fix, not a continuous GPS stream that
  // restarts every downstream weather request as the device position drifts.
  useEffect(() => {
    if (gps.location && !gps.location.isManual) stopTracking();
  }, [gps.location, stopTracking]);

  const location = useMemo<DashboardLocation | null>(() => {
    if (!gps.location) return null;
    return {
      lat: gps.location.lat,
      lon: gps.location.lon,
      // An empty name means "not resolved yet": the page shows a skeleton until the forecast names the place.
      name: gps.location.isManual ? manual.settings.location.name : '',
      source: gps.location.isManual ? 'manual' : 'gps',
    };
  }, [gps.location, manual.settings.location.name]);

  const [locateError, setLocateError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);

  const selectManual = useCallback((selected: ManualLocation) => {
    setLocateError(null);
    manual.setLocation(selected);
  }, [manual]);

  /**
   * The locate button. Asks for one fix first and only switches off the saved city once it arrives, so a denied
   * or failed request leaves the current place on screen and in storage. The failure is one line for the field.
   */
  const locate = useCallback(() => {
    setLocateError(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocateError('This browser can’t share your location. Search for a place instead.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      () => { setLocating(false); manual.activateGPS(); },
      error => {
        setLocating(false);
        setLocateError(error.code === error.PERMISSION_DENIED
          ? 'Location is off for this site. Allow it in your browser settings, or search for a place.'
          : 'Couldn’t find your location. Try again, or search for a place.');
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 },
    );
  }, [manual]);

  const clearLocateError = useCallback(() => setLocateError(null), []);

  /** Store the name the forecast found for a place that had none (a shared `?location=lat,lon` link). */
  const storedLocation = manual.settings.location;
  const nameLocation = useCallback((name: string) => {
    if (!manual.settings.enabled || storedLocation.name || !name) return;
    manual.setLocation({ ...storedLocation, name });
  }, [manual, storedLocation]);

  // URL -> state: `?location=` wins over stored/GPS state so shared links open
  // the same place. Accepts `lat,lon` or a free-text place search.
  useEffect(() => {
    const parsed = parseLocationParam(locationParam);
    if (!parsed) {
      pendingCoordinateParamRef.current = null;
      resolvedQueryRef.current = null;
      return;
    }
    if (parsed.kind === 'coords') {
      resolvedQueryRef.current = null;
      // Keep the URL authoritative while the manual-location hook propagates
      // the new coordinates into its mirrored GPS-like state.
      if (locationParam === pendingCoordinateParamRef.current) {
        if (gps.location && coordsClose(gps.location.lat, gps.location.lon, parsed.lat, parsed.lon)) {
          pendingCoordinateParamRef.current = null;
        }
        return;
      }
      const stored = manual.settings.location;
      pendingCoordinateParamRef.current = locationParam;
      if (manual.settings.enabled && coordsClose(stored.lat, stored.lon, parsed.lat, parsed.lon)) {
        return;
      }
      if (gps.location && coordsClose(gps.location.lat, gps.location.lon, parsed.lat, parsed.lon)) {
        pendingCoordinateParamRef.current = null;
        return;
      }
      // Categorical method only — never the coordinates themselves.
      trackEvent('dashboard_location_set', { method: 'url' });
      manual.setLocation({
        lat: parsed.lat,
        lon: parsed.lon,
        // Named once the forecast resolves the point (nameLocation); never "Custom (lat, lon)".
        name: '',
        source: 'manual',
        accuracy: 10,
      });
      return;
    }
    // Free-text place name: geocode once per distinct query, then pin to coords.
    pendingCoordinateParamRef.current = null;
    if (resolvedQueryRef.current === parsed.query || resolvingQueryRef.current === parsed.query) return;
    resolvingQueryRef.current = parsed.query;
    setResolvingQuery(true);
    let cancelled = false;
    void searchLocation(parsed.query).then(results => {
      if (cancelled) return;
      const first = results[0];
      if (!first) return;
      const lat = Number(first.lat);
      const lon = Number(first.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
      resolvedQueryRef.current = parsed.query;
      // Categorical method only — never the query text (may be a home address).
      trackEvent('dashboard_location_set', { method: 'url' });
      manual.setLocation({
        lat,
        lon,
        name: placeLabel(first),
        source: 'manual',
        accuracy: 10,
      });
    }).finally(() => {
      if (cancelled) return;
      resolvingQueryRef.current = null;
      setResolvingQuery(false);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- applies the URL's location once per change of the param, not on every GPS or settings update.
  }, [locationParam]);

  // State -> URL: reflect the resolved location so every place has its own URL.
  const locationLat = location?.lat;
  const locationLon = location?.lon;
  const searchString = searchParams.toString();
  useEffect(() => {
    if (locationLat == null || locationLon == null || resolvingQuery) return;
    const parsed = parseLocationParam(locationParam);
    // Don't clobber a place-name query before its geocode resolves.
    if (parsed?.kind === 'query' && resolvedQueryRef.current !== parsed.query) return;
    if (shouldDeferLocationUrlSync(locationParam, pendingCoordinateParamRef.current, locationLat, locationLon)) return;
    if (pendingCoordinateParamRef.current === locationParam) pendingCoordinateParamRef.current = null;
    if (locationParamMatches(locationParam, locationLat, locationLon)) return;
    const params = new URLSearchParams(searchString);
    params.set(DASHBOARD_LOCATION_PARAM, formatLocationParam(locationLat, locationLon));
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  }, [locationLat, locationLon, locationParam, searchString, pathname, router, resolvingQuery]);

  return {
    location,
    loading: (!location && gps.isTracking) || (resolvingQuery && !location) || (!location && locating),
    locating,
    locateError,
    clearLocateError,
    selectManual,
    locate,
    nameLocation,
  };
}
