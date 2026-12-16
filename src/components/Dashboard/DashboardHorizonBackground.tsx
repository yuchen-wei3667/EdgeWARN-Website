'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { WeatherCategory } from '@/components/Forecast/types';
import { drawCloudLayer } from './horizon/clouds';
import { drawGroundLayer } from './horizon/ground';
import { startLightning } from './horizon/lightning';
import { buildScene } from './horizon/scene';
import { drawSkyLayer } from './horizon/sky';
import { solarPosition } from '@edgewarn/web-utils/geo';
import { cardTheme } from './horizon/theme';
import { parseWindLabel } from './utils/wind-arrow';
import styles from './horizon/horizon.module.css';
import { prefersReducedMotion } from '@/utils/helpers/dom';

/** The sun moves slowly, so the picture is redrawn this often. */
const REDRAW_INTERVAL_MS = 5 * 60 * 1000;
const MAX_DEVICE_PIXEL_RATIO = 1.5;

interface Props {
  /** The weather category the current-conditions card uses; the sky stays hidden until it is known. */
  category: WeatherCategory | null;
  location: { lat: number; lon: number } | null;
  windLabel?: string;
  cloudCoverPercent?: number | null;
  /** Draw the sky for this moment instead of now. For the background test page. */
  at?: Date;
  /** Phones: keep the sun or moon in the top corner, above the content column, so it never sits behind text. */
  band?: boolean;
}

function fit(canvas: HTMLCanvasElement, dpr: number): { ctx: CanvasRenderingContext2D; width: number; height: number } | null {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx || width === 0 || height === 0) return null;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, width, height };
}

/** A landscape under a sky that follows today's weather: the card themes, the sun or moon, stars at night, and real clouds. */
export function DashboardHorizonBackground({ category, location, windLabel, cloudCoverPercent, at, band = false }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const skyRef = useRef<HTMLCanvasElement>(null);
  const cloudsRef = useRef<HTMLCanvasElement>(null);
  const groundRef = useRef<HTMLCanvasElement>(null);
  const lightningRef = useRef<HTMLCanvasElement>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), REDRAW_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, []);

  const wind = useMemo(() => parseWindLabel(windLabel ?? ''), [windLabel]);
  // Time moves in steps of the redraw interval, so memo on the rounded time and not on every render.
  const slot = Math.floor(now / REDRAW_INTERVAL_MS);
  const atTime = at?.getTime();
  const scene = useMemo(() => {
    if (!category || !location) return null;
    return buildScene({
      category,
      cloudCoverPercent,
      windMph: wind.speedMph,
      windFromDeg: wind.directionDegrees,
      sun: solarPosition(location.lat, location.lon, atTime ? new Date(atTime) : new Date(slot * REDRAW_INTERVAL_MS)),
      seed: `horizon-${location.lat.toFixed(2)}-${location.lon.toFixed(2)}-${category}`,
    });
  }, [category, location, cloudCoverPercent, wind.speedMph, wind.directionDegrees, slot, atTime]);

  const paint = useCallback(() => {
    const root = rootRef.current;
    const sky = skyRef.current;
    const clouds = cloudsRef.current;
    const ground = groundRef.current;
    if (!root) return;
    if (!scene || !sky || !clouds || !ground) {
      root.dataset.ready = 'false';
      return;
    }
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DEVICE_PIXEL_RATIO);
    const theme = cardTheme(scene.category);
    const skyBox = fit(sky, dpr);
    const cloudBox = fit(clouds, dpr);
    const groundBox = fit(ground, dpr);
    if (!skyBox || !cloudBox || !groundBox) return;
    drawSkyLayer(skyBox.ctx, skyBox.width, skyBox.height, scene, theme, band);
    drawCloudLayer(cloudBox.ctx, cloudBox.width, skyBox.width, cloudBox.height, dpr, scene, theme);
    drawGroundLayer(groundBox.ctx, groundBox.width, groundBox.height, scene, theme);
    // Set on the element directly: a paint is a DOM update, not something React renders.
    root.dataset.ready = 'true';
  }, [scene, band]);

  const storm = scene?.precipitation === 'storm';
  useEffect(() => {
    const canvas = lightningRef.current;
    if (!storm || !canvas || prefersReducedMotion()) return undefined;
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DEVICE_PIXEL_RATIO);
    let box = { width: canvas.clientWidth, height: canvas.clientHeight };
    const resize = () => {
      box = { width: canvas.clientWidth, height: canvas.clientHeight };
      canvas.width = Math.round(box.width * dpr);
      canvas.height = Math.round(box.height * dpr);
      canvas.getContext('2d')?.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const stop = startLightning(canvas, () => box);
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('resize', resize);
      stop();
    };
  }, [storm]);

  useEffect(() => {
    paint();
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === 'undefined') return undefined;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(paint);
    });
    observer.observe(root);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [paint]);

  return <>
    <div ref={rootRef} className={styles.horizon} data-ready="false" data-weather={scene?.category} aria-hidden="true">
      <canvas ref={skyRef} className={styles.layer} />
      <canvas ref={cloudsRef} className={`${styles.layer} ${styles.clouds}`} />
      <canvas ref={groundRef} className={styles.layer} />
    </div>
    {/* Above the cards, not behind them: a strike is short, and behind a glass card it would make the card re-blur on every frame of the flash. */}
    {storm && <div className={styles.strikes} aria-hidden="true"><canvas ref={lightningRef} className={styles.layer} /></div>}
  </>;
}
