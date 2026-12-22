'use client';

import { useCallback, useSyncExternalStore } from 'react';
import type { MapRenderQuality } from '@/components/Map/maplibre/mapPixelRatio';
import { isGoesSectorId, type GoesSectorId } from '@edgewarn/web-utils/goes';
import { DEFAULT_GOES_SATELLITE, isGoesSatellite, type GoesSatellite } from '@/config/goes';
import { EXPORT_IMAGE_FORMATS, EXPORT_LIMITS, EXPORT_SIZES, type ExportImageFormat, type ExportSizeId } from '@/config/models/export';
import type { ContourWeight } from '@/config/modelContourStyle';
import type { WindSpacing } from '@/config/modelFieldToolStyle';
import { MAP_ALERT_SEVERITIES, type MapAlertSeverity } from '@/components/Map/layers/nws/alertSeverities';

const STORAGE_KEY = 'edgewarn-settings';

/** Default opacities, in percent, for the layers that start at one. */
export interface LayerOpacityDefaults {
    radar: number;
    model: number;
    satellite: number;
    stormProb: number;
    alertFill: number;
}

export interface AppSettings {
    playbackSpeed: number;       // ms between frames: 2000, 1000, 500, 250
    tempUnit: 'C' | 'F';
    windSpeedUnit: 'kts' | 'mph' | 'km/h';
    showTooltip: boolean;
    showStormCast: boolean;
    autoSnapToLatest: boolean;
    enableLocationAlerts: boolean;
    minimumAlertSeverity: 'Extreme' | 'Severe' | 'Moderate' | 'Minor';
    enableAlertSounds: boolean;
    mapRenderQuality: MapRenderQuality;
    /** Tornado, severe thunderstorm and flash flood outlines pulse once when they arrive. */
    warningFlash: boolean;
    /** What a station plot shows. */
    stationLabel: 'temp' | 'dew' | 'wind' | 'all';
    /** `system` follows the operating system's reduce-motion setting. */
    motion: 'system' | 'reduce' | 'full';
    /** Radar and satellite opacity in forecast hours, in percent of their own. */
    forecastRadarDim: number;
    /** How often the alerts at the user's location are checked while the alert layer is off. */
    locationPollMs: number;
    alertTone: 'alarm' | 'eas' | 'chime';
    /** Percent. */
    alertVolume: number;
    /** The NWS severity levels drawn on the map; an alert with no ranked severity counts as Unknown. */
    mapAlertSeverities: MapAlertSeverity[];
    distanceUnit: 'mi' | 'nm' | 'km';
    heightUnit: 'ft' | 'kft' | 'm';
    hailUnit: 'in' | 'mm';
    pressureUnit: 'inHg' | 'mb';
    precipUnit: 'in' | 'mm';
    timeZone: 'local' | 'utc';
    clockFormat: '12h' | '24h';
    /** What the map opens with when the address names nothing. */
    startupView: 'last' | 'saved' | 'default';
    /** The map query saved as "My view", or null. */
    savedView: string | null;
    layerOpacity: LayerOpacityDefaults;
    goesSatellite: GoesSatellite;
    goesSector: GoesSectorId;
    volumeHideBelowDbz: number;
    volumeHeightStretch: 1 | 2 | 3;

    /* ─── /models only; its units, clock format, hover readout, render quality and motion are the shared ones above ─── */
    /** Opacity of a field's colour fill, in percent. */
    modelsOpacity: number;
    /** ms a forecast step stays up while playing. */
    modelsStepMs: number;
    /** Playback starts over after the last step. */
    modelsRepeat: boolean;
    /** Forecast steps loaded ahead of the one on screen. */
    modelsPreload: number;
    /** Surface fields open with isobars, Highs and Lows. */
    modelsIsobars: boolean;
    /** Upper-air fields draw their level's height contours. */
    modelsHeightContours: boolean;
    modelsContourWeight: ContourWeight;
    modelsContourLabels: boolean;
    modelsWindSpacing: WindSpacing;
    /** What a new meteogram covers. */
    modelsMeteogramRange: '48h' | 'full';
    /** What a new meteogram of an ensemble draws. */
    modelsPlume: 'off' | 'band';
    /** Saved locations are pinned on the map. */
    modelsPins: boolean;
    /** Valid times also show the local time, beside UTC. */
    modelsLocalTime: boolean;
    modelsExportFormat: ExportImageFormat;
    modelsExportSize: ExportSizeId;
    modelsExportFps: number;
    /** What /models opens with when the address names nothing. */
    modelsStartup: 'default' | 'last' | 'saved';
    /** The /models query saved as "My view", or null. */
    modelsSavedView: string | null;
}

export const DEFAULT_SETTINGS: Readonly<AppSettings> = Object.freeze({
    playbackSpeed: 1000,
    tempUnit: 'F',
    windSpeedUnit: 'mph',
    showTooltip: true,
    showStormCast: true,
    autoSnapToLatest: true,
    // Location alerts are opt-in: they require the user's geolocation.
    enableLocationAlerts: false,
    minimumAlertSeverity: 'Moderate',
    enableAlertSounds: true,
    // A 1x drawing buffer substantially reduces custom-layer fragment work on
    // high-DPI displays. Users can opt back into native display resolution.
    mapRenderQuality: 'performance',
    warningFlash: true,
    // Station plots draw the whole plot unless told otherwise.
    stationLabel: 'all',
    motion: 'system',
    forecastRadarDim: 40,
    locationPollMs: 60_000,
    alertTone: 'alarm',
    alertVolume: 100,
    mapAlertSeverities: [...MAP_ALERT_SEVERITIES],
    distanceUnit: 'mi',
    heightUnit: 'ft',
    hailUnit: 'in',
    pressureUnit: 'inHg',
    precipUnit: 'in',
    timeZone: 'local',
    clockFormat: '12h',
    startupView: 'last',
    savedView: null,
    layerOpacity: { radar: 60, model: 70, satellite: 75, stormProb: 70, alertFill: 40 },
    goesSatellite: DEFAULT_GOES_SATELLITE,
    goesSector: 'C',
    volumeHideBelowDbz: 20,
    volumeHeightStretch: 2,
    modelsOpacity: 70,
    modelsStepMs: 700,
    modelsRepeat: true,
    modelsPreload: 6,
    modelsIsobars: true,
    modelsHeightContours: true,
    modelsContourWeight: 'normal',
    modelsContourLabels: true,
    modelsWindSpacing: 'normal',
    modelsMeteogramRange: '48h',
    modelsPlume: 'off',
    modelsPins: true,
    modelsLocalTime: false,
    modelsExportFormat: 'png',
    modelsExportSize: 'landscape',
    modelsExportFps: EXPORT_LIMITS.defaultFps,
    modelsStartup: 'default',
    modelsSavedView: null,
}) as AppSettings;

const PLAYBACK_SPEEDS: readonly number[] = [2000, 1000, 500, 250];
const LOCATION_POLL_MS: readonly number[] = [30_000, 60_000, 300_000];
const TEMP_UNITS: readonly AppSettings['tempUnit'][] = ['C', 'F'];
const WIND_UNITS: readonly AppSettings['windSpeedUnit'][] = ['kts', 'mph', 'km/h'];
const SEVERITIES: readonly AppSettings['minimumAlertSeverity'][] = ['Extreme', 'Severe', 'Moderate', 'Minor'];
const MAP_RENDER_QUALITIES: readonly MapRenderQuality[] = ['performance', 'native'];

function pickEnum<T extends string | number>(value: unknown, allowed: readonly T[], fallback: T): T {
    return allowed.includes(value as T) ? (value as T) : fallback;
}

function pickBool(value: unknown, fallback: boolean): boolean {
    return typeof value === 'boolean' ? value : fallback;
}

/** A saved page query, or null. */
function pickView(value: unknown): string | null {
    return typeof value === 'string' && value.length < 4096 ? value : null;
}

function pickPercent(value: unknown, fallback: number, max = 100): number {
    return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(0, Math.round(value))) : fallback;
}

/** Validate and clamp an untrusted parsed object into a well-formed AppSettings. Unknown or missing keys take the default. */
export function sanitizeSettings(parsed: unknown): AppSettings {
    const d = DEFAULT_SETTINGS;
    if (!parsed || typeof parsed !== 'object') return { ...d, layerOpacity: { ...d.layerOpacity }, mapAlertSeverities: [...d.mapAlertSeverities] };
    const p = parsed as Record<string, unknown>;
    const ops = (p.layerOpacity && typeof p.layerOpacity === 'object' ? p.layerOpacity : {}) as Record<string, unknown>;
    const severities = Array.isArray(p.mapAlertSeverities)
        ? MAP_ALERT_SEVERITIES.filter((level) => (p.mapAlertSeverities as unknown[]).includes(level))
        : [...d.mapAlertSeverities];
    return {
        playbackSpeed: pickEnum(p.playbackSpeed, PLAYBACK_SPEEDS, d.playbackSpeed),
        tempUnit: pickEnum(p.tempUnit, TEMP_UNITS, d.tempUnit),
        windSpeedUnit: pickEnum(p.windSpeedUnit, WIND_UNITS, d.windSpeedUnit),
        showTooltip: pickBool(p.showTooltip, d.showTooltip),
        showStormCast: pickBool(p.showStormCast, d.showStormCast),
        autoSnapToLatest: pickBool(p.autoSnapToLatest, d.autoSnapToLatest),
        enableLocationAlerts: pickBool(p.enableLocationAlerts, d.enableLocationAlerts),
        minimumAlertSeverity: pickEnum(p.minimumAlertSeverity, SEVERITIES, d.minimumAlertSeverity),
        enableAlertSounds: pickBool(p.enableAlertSounds, d.enableAlertSounds),
        mapRenderQuality: pickEnum(p.mapRenderQuality, MAP_RENDER_QUALITIES, d.mapRenderQuality),
        warningFlash: pickBool(p.warningFlash, d.warningFlash),
        stationLabel: pickEnum(p.stationLabel, ['temp', 'dew', 'wind', 'all'] as const, d.stationLabel),
        motion: pickEnum(p.motion, ['system', 'reduce', 'full'] as const, d.motion),
        forecastRadarDim: pickPercent(p.forecastRadarDim, d.forecastRadarDim),
        locationPollMs: pickEnum(p.locationPollMs, LOCATION_POLL_MS, d.locationPollMs),
        alertTone: pickEnum(p.alertTone, ['alarm', 'eas', 'chime'] as const, d.alertTone),
        alertVolume: pickPercent(p.alertVolume, d.alertVolume),
        mapAlertSeverities: severities,
        distanceUnit: pickEnum(p.distanceUnit, ['mi', 'nm', 'km'] as const, d.distanceUnit),
        heightUnit: pickEnum(p.heightUnit, ['ft', 'kft', 'm'] as const, d.heightUnit),
        hailUnit: pickEnum(p.hailUnit, ['in', 'mm'] as const, d.hailUnit),
        pressureUnit: pickEnum(p.pressureUnit, ['inHg', 'mb'] as const, d.pressureUnit),
        precipUnit: pickEnum(p.precipUnit, ['in', 'mm'] as const, d.precipUnit),
        timeZone: pickEnum(p.timeZone, ['local', 'utc'] as const, d.timeZone),
        clockFormat: pickEnum(p.clockFormat, ['12h', '24h'] as const, d.clockFormat),
        startupView: pickEnum(p.startupView, ['last', 'saved', 'default'] as const, d.startupView),
        savedView: pickView(p.savedView),
        layerOpacity: {
            radar: pickPercent(ops.radar, d.layerOpacity.radar),
            model: pickPercent(ops.model, d.layerOpacity.model),
            satellite: pickPercent(ops.satellite, d.layerOpacity.satellite),
            stormProb: pickPercent(ops.stormProb, d.layerOpacity.stormProb),
            alertFill: pickPercent(ops.alertFill, d.layerOpacity.alertFill),
        },
        goesSatellite: isGoesSatellite(p.goesSatellite) ? p.goesSatellite : d.goesSatellite,
        goesSector: isGoesSectorId(p.goesSector) ? p.goesSector : d.goesSector,
        volumeHideBelowDbz: pickPercent(p.volumeHideBelowDbz, d.volumeHideBelowDbz, 40),
        volumeHeightStretch: pickEnum(p.volumeHeightStretch, [1, 2, 3] as const, d.volumeHeightStretch),
        modelsOpacity: pickPercent(p.modelsOpacity, d.modelsOpacity),
        modelsStepMs: pickEnum(p.modelsStepMs, [1400, 700, 350, 175], d.modelsStepMs),
        modelsRepeat: pickBool(p.modelsRepeat, d.modelsRepeat),
        modelsPreload: pickEnum(p.modelsPreload, [3, 6, 12], d.modelsPreload),
        modelsIsobars: pickBool(p.modelsIsobars, d.modelsIsobars),
        modelsHeightContours: pickBool(p.modelsHeightContours, d.modelsHeightContours),
        modelsContourWeight: pickEnum(p.modelsContourWeight, ['thin', 'normal', 'bold'] as const, d.modelsContourWeight),
        modelsContourLabels: pickBool(p.modelsContourLabels, d.modelsContourLabels),
        modelsWindSpacing: pickEnum(p.modelsWindSpacing, ['sparse', 'normal', 'dense'] as const, d.modelsWindSpacing),
        modelsMeteogramRange: pickEnum(p.modelsMeteogramRange, ['48h', 'full'] as const, d.modelsMeteogramRange),
        modelsPlume: pickEnum(p.modelsPlume, ['off', 'band'] as const, d.modelsPlume),
        modelsPins: pickBool(p.modelsPins, d.modelsPins),
        modelsLocalTime: pickBool(p.modelsLocalTime, d.modelsLocalTime),
        modelsExportFormat: pickEnum(p.modelsExportFormat, EXPORT_IMAGE_FORMATS.map((f) => f.id), d.modelsExportFormat),
        modelsExportSize: pickEnum(p.modelsExportSize, EXPORT_SIZES.map((s) => s.id), d.modelsExportSize),
        modelsExportFps: pickEnum<number>(p.modelsExportFps, EXPORT_LIMITS.fpsChoices, d.modelsExportFps),
        modelsStartup: pickEnum(p.modelsStartup, ['default', 'last', 'saved'] as const, d.modelsStartup),
        modelsSavedView: pickView(p.modelsSavedView),
    };
}

/* ─── One store per page, shared by every caller and kept in step across tabs ─── */

let current: AppSettings | null = null;
const listeners = new Set<() => void>();

function load(): AppSettings {
    try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        return sanitizeSettings(raw ? JSON.parse(raw) : null);
    } catch {
        return sanitizeSettings(null);
    }
}

/** The motion choice is read by `prefersReducedMotion()` (`utils/helpers/dom`) from the root element. */
function applyMotion(settings: AppSettings): void {
    if (typeof document !== 'undefined') document.documentElement.dataset.motion = settings.motion;
}

/** The settings now. On the server, the defaults. Code outside React (popup builders, the flash overlay) reads these. */
export function getSettings(): AppSettings {
    if (typeof window === 'undefined') return DEFAULT_SETTINGS;
    if (!current) {
        current = load();
        applyMotion(current);
    }
    return current;
}

/** The opacity an MRMS radar layer starts at (Settings › Layers › Default opacity › Radar), 0 to 1. */
export const radarOpacityDefault = (): number => getSettings().layerOpacity.radar / 100;

function commit(next: AppSettings): void {
    current = next;
    applyMotion(next);
    try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch { /* quota exceeded or storage blocked: the change holds for this page */ }
    listeners.forEach((listener) => listener());
}

function onStorage(event: StorageEvent): void {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    current = load();
    applyMotion(current);
    listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
    if (listeners.size === 0) window.addEventListener('storage', onStorage);
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
        if (listeners.size === 0) window.removeEventListener('storage', onStorage);
    };
}

export function updateSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]): void {
    const settings = getSettings();
    if (Object.is(settings[key], value)) return;
    commit(sanitizeSettings({ ...settings, [key]: value }));
}

/** Several keys at once, as one change (a unit preset). */
export function updateSettings(change: Partial<AppSettings>): void {
    commit(sanitizeSettings({ ...getSettings(), ...change }));
}

/** Puts the named keys back to their defaults. */
export function resetSettings(keys: readonly (keyof AppSettings)[]): void {
    const change: Partial<AppSettings> = {};
    for (const key of keys) (change as Record<string, unknown>)[key] = DEFAULT_SETTINGS[key];
    updateSettings(change);
}

const serverSnapshot = (): AppSettings => DEFAULT_SETTINGS;

export function useSettings() {
    const settings = useSyncExternalStore(subscribe, getSettings, serverSnapshot);
    const update = useCallback(<K extends keyof AppSettings>(key: K, value: AppSettings[K]) => updateSetting(key, value), []);
    return { settings, updateSetting: update };
}
