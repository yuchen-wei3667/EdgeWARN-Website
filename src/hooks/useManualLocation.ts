'use client';

import { useState, useEffect, useCallback, useRef } from 'react';

const STORAGE_KEY = 'edgewarn-manual-location';
const LEGACY_STORAGE_KEY = 'edgewarn-location-spoofer';
const CHANGE_EVENT = 'edgewarn-manual-location-change';

export type LocationSource = 'manual' | 'gps';

export interface ManualLocation {
    lat: number;
    lon: number;
    name: string;
    accuracy?: number;
    source: LocationSource;
}

interface ManualLocationSettings {
    enabled: boolean;
    location: ManualLocation;
}

const DEFAULTS: ManualLocationSettings = {
    enabled: false,
    location: { lat: 35.4676, lon: -97.5164, name: 'Oklahoma City, OK', accuracy: 10, source: 'manual' },
};

/** Validate and clamp an untrusted parsed object into well-formed settings. */
function sanitizeSettings(parsed: unknown): ManualLocationSettings {
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULTS };
    const p = parsed as Record<string, unknown>;
    const loc = (p.location && typeof p.location === 'object' ? p.location : {}) as Record<string, unknown>;

    const lat = typeof loc.lat === 'number' && Number.isFinite(loc.lat) && loc.lat >= -90 && loc.lat <= 90
        ? loc.lat : DEFAULTS.location.lat;
    const lon = typeof loc.lon === 'number' && Number.isFinite(loc.lon) && loc.lon >= -180 && loc.lon <= 180
        ? loc.lon : DEFAULTS.location.lon;
    const accuracy = typeof loc.accuracy === 'number' && Number.isFinite(loc.accuracy) && loc.accuracy >= 0
        ? loc.accuracy : DEFAULTS.location.accuracy;

    return {
        enabled: typeof p.enabled === 'boolean' ? p.enabled : DEFAULTS.enabled,
        location: {
            lat,
            lon,
            name: typeof loc.name === 'string' ? loc.name : DEFAULTS.location.name,
            accuracy,
            source: loc.source === 'gps' ? 'gps' : 'manual',
        },
    };
}

/** Migrate old localStorage data from the deprecated key to the new format. */
function migrateOldSettings(): ManualLocationSettings | null {
    if (typeof window === 'undefined') return null;
    try {
        const oldRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
        if (!oldRaw) return null;

        const oldParsed = JSON.parse(oldRaw);
        const migrated: ManualLocationSettings = {
            enabled: oldParsed.enabled ?? false,
            location: {
                lat: oldParsed.location?.lat ?? DEFAULTS.location.lat,
                lon: oldParsed.location?.lon ?? DEFAULTS.location.lon,
                name: oldParsed.location?.name ?? DEFAULTS.location.name,
                accuracy: oldParsed.location?.accuracy ?? 10,
                source: 'manual',
            },
        };

        // Save to new key and remove old key
        localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
        localStorage.removeItem(LEGACY_STORAGE_KEY);

        return migrated;
    } catch {
        return null;
    }
}

function loadSettings(): ManualLocationSettings {
    if (typeof window === 'undefined') return { ...DEFAULTS };
    try {
        // Try migration first
        const migrated = migrateOldSettings();
        if (migrated) return migrated;

        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return { ...DEFAULTS };
        return sanitizeSettings(JSON.parse(raw));
    } catch {
        return { ...DEFAULTS };
    }
}

interface UseManualLocationReturn {
    settings: ManualLocationSettings;
    setEnabled: (enabled: boolean) => void;
    setLocation: (location: ManualLocation) => void;
    setCustomLocation: (lat: number, lon: number, name?: string) => void;
    clearManualLocation: () => void;
    activateManual: (location?: ManualLocation) => void;
    activateGPS: () => void;
    isActive: boolean;
}

/**
 * Hook for managing a manual location override for location-based features.
 * Allows users to set a specific location for weather alerts and forecasts
 * at different geographic positions.
 * 
 * When enabled, this should override the real GPS location in useUserLocation.
 */
export function useManualLocation(): UseManualLocationReturn {
    const [settings, setSettings] = useState<ManualLocationSettings>(() => loadSettings());
    const initialized = useRef(false);

    // Mark initialized after mount
    useEffect(() => {
        initialized.current = true;
    }, []);

    // Persist on change and broadcast to other components (skip first render)
    useEffect(() => {
        if (!initialized.current) return;
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
            // Broadcast change to other components in same window
            window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: settings }));
        } catch { /* quota exceeded, ignore */ }
    }, [settings]);

    // Listen for changes from other components/tabs
    useEffect(() => {
        const handleStorageChange = (e: StorageEvent) => {
            if (e.key === STORAGE_KEY && e.newValue) {
                try {
                    setSettings(sanitizeSettings(JSON.parse(e.newValue)));
                } catch { /* ignore parse errors */ }
            }
        };

        const handleCustomChange = (e: CustomEvent<ManualLocationSettings>) => {
            setSettings(e.detail);
        };

        window.addEventListener('storage', handleStorageChange);
        window.addEventListener(CHANGE_EVENT, handleCustomChange as EventListener);
        return () => {
            window.removeEventListener('storage', handleStorageChange);
            window.removeEventListener(CHANGE_EVENT, handleCustomChange as EventListener);
        };
    }, []);

    const setEnabled = useCallback((enabled: boolean) => {
        setSettings(prev => ({ ...prev, enabled }));
    }, []);

    const setLocation = useCallback((location: ManualLocation) => {
        setSettings(prev => ({ ...prev, location, enabled: true }));
    }, []);

    const setCustomLocation = useCallback((lat: number, lon: number, name?: string) => {
        setSettings(prev => ({
            ...prev,
            enabled: true,
            location: {
                lat,
                lon,
                name: name || `Custom (${lat.toFixed(4)}, ${lon.toFixed(4)})`,
                accuracy: 10,
                source: 'manual' as LocationSource,
            },
        }));
    }, []);

    const clearManualLocation = useCallback(() => {
        setSettings(prev => ({ ...prev, enabled: false }));
    }, []);

    const activateManual = useCallback((location?: ManualLocation) => {
        setSettings(prev => ({
            ...prev,
            enabled: true,
            location: location || prev.location,
        }));
    }, []);

    const activateGPS = useCallback(() => {
        setSettings(prev => ({ ...prev, enabled: false }));
    }, []);

    return {
        settings,
        setEnabled,
        setLocation,
        setCustomLocation,
        clearManualLocation,
        activateManual,
        activateGPS,
        isActive: settings.enabled,
    };
}
