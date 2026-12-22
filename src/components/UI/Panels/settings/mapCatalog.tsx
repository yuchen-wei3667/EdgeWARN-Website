'use client';

import { useState } from 'react';
import { Bell, Database, Map as MapIcon, Palette, Ruler } from 'lucide-react';
import { updateSettings, type AppSettings } from '@/hooks/useSettings';
import {
    formatClock, formatDistanceMeters, formatHailMm, formatHeightFeet, formatPrecipInches, formatPressureMb, formatTempC, formatWindKnots,
} from '@/utils/units/displayUnits';
import type { SettingsCatalog } from './settingsCatalog';
import { MAP_INDEX, PAGES, SECTIONS, UNIT_PRESETS, presetOf, sectionSummary, type SectionId, type UnitPreset } from './settingsModel';
import { serverNameFor, type SettingsEnv } from './SettingsRows';
import styles from './settings.module.css';

function UnitsPreview({ settings }: { settings: AppSettings }) {
    // Sample readings in the units they arrive in, shown the way the map would show them, at the time the page opened.
    const [scannedMs] = useState(() => Date.now());
    return (
        <div className={styles.preview} aria-live="polite">
            <p><b>Cell 4821</b> {formatDistanceMeters(33_800, settings, 0)} away, moving NE at {formatWindKnots(26, settings)}, hail {formatHailMm(31.75, settings)}, tops {formatHeightFeet(42_000, settings)}</p>
            <p>KHPN {formatTempC(7.2, settings)}, {formatPressureMb(1017.3, settings)}, {formatPrecipInches(0.84, settings)} of rain. Scanned {formatClock(scannedMs, settings)}</p>
        </div>
    );
}

function UnitsIntro({ settings }: { settings: AppSettings }) {
    const preset = presetOf(settings);
    return (
        <>
            <UnitsPreview settings={settings} />
            <div className={styles.preset} role="group" aria-label="Unit presets">
                {(Object.keys(UNIT_PRESETS) as UnitPreset[]).map((name) => (
                    <button key={name} type="button" className={styles.button} aria-pressed={preset === name} onClick={() => updateSettings(UNIT_PRESETS[name])}>{name}</button>
                ))}
            </div>
        </>
    );
}

const TABLE_COUNT = PAGES.pal.items.filter((item) => item.kind === 'colorTable').length;

/** The interactive map's settings. */
export const MAP_CATALOG: SettingsCatalog<SettingsEnv> = {
    sections: SECTIONS,
    pages: PAGES,
    index: MAP_INDEX,
    icons: { map: MapIcon, alerts: Bell, units: Ruler, view: Palette, data: Database } satisfies Record<SectionId, typeof MapIcon>,
    summary: (id, { settings, env, customTables, cacheMb }) => sectionSummary(id as SectionId, settings, {
        placeName: env.location.manual ? env.location.name.split(',')[0] : null,
        customTables,
        serverName: serverNameFor(env.connection.apiUrl),
        cacheMb,
    }),
    pageSummary: (id, { env, customTables }) => (id === 'pal'
        ? customTables ? `${customTables} imported, ${Math.max(0, TABLE_COUNT - customTables)} built in` : 'All built in'
        : serverNameFor(env.connection.apiUrl)),
    intro: (id, settings) => (id === 'units' ? <UnitsIntro settings={settings} /> : null),
    searchHint: 'Try a unit, a layer or a sound.',
};
