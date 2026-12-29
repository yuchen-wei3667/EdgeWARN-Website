import type { DashboardLocation } from '../types';

/** Interactive-map links used by the home page. */
const point = (lat: number, lon: number) => `lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`;

export const radarMapHref = (location: DashboardLocation) => `/interactive-map?${point(location.lat, location.lon)}&zoom=8&layers=radar`;

/** The river gauges with a flood gauge in the middle, or the location when no gauge is picked. */
export const riverMapHref = (center: Pick<DashboardLocation, 'lat' | 'lon'>) => `/interactive-map?${point(center.lat, center.lon)}&zoom=9&layers=rivers`;

export const alertsMapHref = (location: DashboardLocation) => `/interactive-map?${point(location.lat, location.lon)}&zoom=7&layers=alerts`;
