'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Map as MapLibreMap, Marker as MapLibreMarker } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import Link from 'next/link';

import type { Colormap } from '@/types';
import { DEFAULT_PRODUCT } from '@/components/Map/constants';
import { loadBundledColormaps } from '@/utils/colormaps/bundle';
import { isMrmsPipelineSupported } from '@/components/Map/layers/mrms/mrmsPipelineSingleton';
import { fetchMrmsTimeline } from '@/components/Map/layers/mrms/mrmsSource';
import { OPENFREEMAP_DARK_STYLE } from '@/components/Map/maplibre/engine';
import { loadMapLibre } from '@/components/Map/maplibre/loadMapLibre';
import { keepGeographicBoundariesAboveImagery } from '@/components/Map/maplibre/layerOrder';
import { useRadarMapLibreLayer } from '@/components/Map/maplibre/useRadarMapLibreLayer';
import { LAYER_SLOT } from '@/components/Map/maplibre/layerOrder';
import { ensureOverlayLayers, removeOverlay, setOverlayData } from '@/components/Map/maplibre/geojsonOverlay';
import { subscribeStyleRecovery } from '@/components/Map/maplibre/styleRecovery';
import { formatTimeLabel } from '@edgewarn/web-utils/time';

type RadarLocation = {
  lat: number;
  lon: number;
  city: string;
};

/** One alert's polygon and its official NWS colour, drawn over the radar. */
export type RadarAlertArea = {
  geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon;
  color: string;
};

const RADAR_PRODUCT_ID = DEFAULT_PRODUCT;
const RADAR_OPACITY = 0.82;
const LOCATION_ZOOM = 7;
const ALERT_SOURCE_ID = 'forecast-alert-area';
const ALERT_FILL_LAYER_ID = 'forecast-alert-area-fill';
const ALERT_LINE_LAYER_ID = 'forecast-alert-area-line';
const ALERT_LAYER_IDS = [ALERT_FILL_LAYER_ID, ALERT_LINE_LAYER_ID];
const ALERT_FILL_OPACITY = 0.12;
const ALERT_LINE_WIDTH = 2;

/** The location dot, with its city label to the right when asked. */
function markerElement(city: string | null): HTMLElement {
  const element = document.createElement('div');
  element.className = 'ew-forecast-map-marker';
  const dot = document.createElement('span');
  dot.className = 'ew-forecast-map-marker__dot';
  element.appendChild(dot);
  if (city) {
    const label = document.createElement('span');
    label.className = 'ew-forecast-map-tooltip';
    label.textContent = city;
    element.appendChild(label);
  }
  return element;
}

export function ForecastRadarViewer({ location, mapHref = '/interactive-map', showControls = true, showLocationLabel = true, onTimestampChange, alertArea, interactive = true }: { location: RadarLocation; mapHref?: string; showControls?: boolean; showLocationLabel?: boolean; onTimestampChange?: (timestamp: string | null) => void; alertArea?: RadarAlertArea | null; /** False for a still preview: no pan or zoom, and touches scroll the page. */ interactive?: boolean }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const markerRef = useRef<MapLibreMarker | null>(null);
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [timestamps, setTimestamps] = useState<string[]>([]);
  const [colormaps, setColormaps] = useState<Colormap[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const latestTimestamp = timestamps.at(-1) ?? null;

  // The map is created once; later location changes move the camera instead.
  const initialLocation = useRef(location);
  const initialInteractive = useRef(interactive);
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let disposed = false;
    let created: MapLibreMap | null = null;
    let resizeObserver: ResizeObserver | null = null;
    void loadMapLibre().then(({ Map: MapLibre }) => {
      if (disposed) return;
      const start = initialLocation.current;
      try {
        created = new MapLibre({
          container,
          style: OPENFREEMAP_DARK_STYLE,
          center: [start.lon, start.lat],
          zoom: LOCATION_ZOOM,
          minZoom: 4,
          maxZoom: 11,
          scrollZoom: false,
          interactive: initialInteractive.current,
          attributionControl: { compact: true },
        }) as MapLibreMap;
      } catch (error) {
        console.error('[ForecastRadarViewer] Failed to create the map:', error);
        return;
      }
      keepGeographicBoundariesAboveImagery(created);
      created.dragRotate.disable();
      created.touchZoomRotate.disableRotation();
      created.keyboard.disableRotation();
      resizeObserver = new ResizeObserver(() => {
        try {
          created?.resize();
        } catch {
          // The map can be mid-teardown while a resize callback is queued.
        }
      });
      resizeObserver.observe(container);
      setMap(created);
    }, (error) => {
      console.error('[ForecastRadarViewer] Failed to load maplibre-gl:', error);
    });
    return () => {
      disposed = true;
      resizeObserver?.disconnect();
      markerRef.current?.remove();
      markerRef.current = null;
      created?.remove();
      setMap(null);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    (async () => {
      try {
        if (!isMrmsPipelineSupported()) throw new Error('MRMS decoding is not supported in this browser');
        const listed = await fetchMrmsTimeline(RADAR_PRODUCT_ID);
        if (cancelled) return;
        setTimestamps(listed);
        setStatus(listed.length > 0 ? 'ready' : 'error');
      } catch (err) {
        console.warn('[ForecastRadarViewer] MRMS listing failed:', err);
        if (cancelled) return;
        setTimestamps([]);
        setStatus('error');
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadBundledColormaps().then((loaded) => { if (!cancelled) setColormaps(loaded); }, () => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!map) return;
    map.jumpTo({ center: [location.lon, location.lat], zoom: Math.max(map.getZoom(), LOCATION_ZOOM) });
    let cancelled = false;
    void loadMapLibre().then(({ Marker }) => {
      if (cancelled) return;
      markerRef.current?.remove();
      markerRef.current = new Marker({ element: markerElement(showLocationLabel ? location.city : null), anchor: 'center' })
        .setLngLat([location.lon, location.lat])
        .addTo(map);
    });
    return () => { cancelled = true; };
  }, [map, location.city, location.lat, location.lon, showLocationLabel]);

  const activeLayers = useMemo(() => ({ [RADAR_PRODUCT_ID]: { visible: true, opacity: RADAR_OPACITY } }), []);
  const productTimestamps = useMemo(() => ({ [RADAR_PRODUCT_ID]: timestamps }), [timestamps]);
  useRadarMapLibreLayer({
    map,
    activeLayers,
    productTimestamps,
    currentTimestamp: latestTimestamp,
    crisp: true,
    colormaps,
  });

  // Keyed by content so a re-fetched copy of the same alert doesn't redraw the layer.
  const alertAreaKey = alertArea ? JSON.stringify(alertArea) : null;
  useEffect(() => {
    if (!map || !alertAreaKey) return;
    const { geometry, color } = JSON.parse(alertAreaKey) as RadarAlertArea;
    const data: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [{ type: 'Feature', geometry, properties: {} }] };
    const draw = () => {
      if (!ensureOverlayLayers(map, ALERT_SOURCE_ID, [
        { id: ALERT_FILL_LAYER_ID, kind: 'fill', slot: LAYER_SLOT.alerts, paint: { 'fill-color': color, 'fill-opacity': ALERT_FILL_OPACITY } },
        { id: ALERT_LINE_LAYER_ID, kind: 'line', slot: LAYER_SLOT.alerts, paint: { 'line-color': color, 'line-width': ALERT_LINE_WIDTH }, layout: { 'line-join': 'round' } },
      ], data)) return;
      setOverlayData(map, ALERT_SOURCE_ID, data);
    };
    draw();
    const stopStyleRecovery = subscribeStyleRecovery(map, draw);
    return () => {
      stopStyleRecovery();
      removeOverlay(map, ALERT_SOURCE_ID, ALERT_LAYER_IDS);
    };
  }, [map, alertAreaKey]);

  const timestampLabel = latestTimestamp ? formatTimeLabel(latestTimestamp).time : '--:--';

  useEffect(() => {
    onTimestampChange?.(latestTimestamp);
  }, [latestTimestamp, onTimestampChange]);

  return (
    <div className="ew-forecast-map-preview" data-interactive={interactive}>
      <div ref={containerRef} className="ew-forecast-map-preview__map" />
      {showControls && <div className="ew-forecast-map-preview__controls">
        <Link href={mapHref} aria-label="Open the latest radar frame on the interactive map">
          <ArrowGlyph />
        </Link>
        <span />
        <strong>{timestampLabel}</strong>
        <em>{status === 'ready' ? 'LIVE' : status === 'loading' ? 'LOADING' : 'UNAVAILABLE'}</em>
      </div>}
    </div>
  );
}

function ArrowGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12h14" />
      <path d="m12 5 7 7-7 7" />
    </svg>
  );
}
