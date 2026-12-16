'use client';

import { useMemo, useSyncExternalStore } from 'react';
import type { Colormap, NexradProduct } from '@/types';
import { getMrmsProduct } from '@edgewarn/web-utils/mrms';
import { PRECIP_TYPE_PRODUCT } from '@/utils/mrms/precipType';
import {
    COLOR_TABLES_STORAGE_KEY, colorTableColormaps, parseColorTableSettings, serializeColorTableSettings, updateColorTableSetting,
    type ColorTableSetting, type ColorTableSettings, type ColorTableSource,
} from '@/utils/colormaps/colorTables';
import { NEXRAD_PRODUCT_UNITS, createFallbackNexradColormap, resolveNexradColormap } from '../layers/nexrad/nexradProducts';
import { resolveProductColormap } from '../utils/colormapResolution';

const CHANGE_EVENT = 'ew-color-tables-change';
const NONE: ColorTableSettings = {};

let cachedRaw: string | null | undefined;
let cached: ColorTableSettings = NONE;
/** Settings for this visit when storage refuses them (blocked, or full). */
let unsaved: ColorTableSettings | null = null;

function snapshot(): ColorTableSettings {
    if (unsaved) return unsaved;
    let raw: string | null = null;
    try { raw = window.localStorage.getItem(COLOR_TABLES_STORAGE_KEY); } catch { /* storage unavailable */ }
    if (raw !== cachedRaw) {
        cachedRaw = raw;
        cached = parseColorTableSettings(raw);
    }
    return cached;
}

function subscribe(onChange: () => void): () => void {
    window.addEventListener(CHANGE_EVENT, onChange);
    window.addEventListener('storage', onChange);
    return () => {
        window.removeEventListener(CHANGE_EVENT, onChange);
        window.removeEventListener('storage', onChange);
    };
}

/** Every product's imported table and range, kept in this browser. */
export function useColorTableSettings(): ColorTableSettings {
    return useSyncExternalStore(subscribe, snapshot, () => NONE);
}

/**
 * Changes one product's table or range. Returns false when this browser would not store it; the change
 * then holds until the page reloads.
 */
export function saveColorTableSetting(key: string, change: Partial<ColorTableSetting>): boolean {
    const next = updateColorTableSetting(snapshot(), key, change);
    let stored = true;
    try {
        window.localStorage.setItem(COLOR_TABLES_STORAGE_KEY, serializeColorTableSettings(next));
        unsaved = null;
    } catch {
        stored = false;
        unsaved = next;
    }
    window.dispatchEvent(new Event(CHANGE_EVENT));
    return stored;
}

/** The units a product's values are in, which an imported table's numbers must match. */
export function colorTableUnits(source: ColorTableSource, product: string): string {
    return source === 'nexrad' ? NEXRAD_PRODUCT_UNITS[product as NexradProduct] ?? '' : getMrmsProduct(product)?.units ?? '';
}

/** Whether a product can take a colour table: NEXRAD moments and continuous MRMS products, not categories or precipitation type. */
export function acceptsColorTable(source: ColorTableSource, product: string): boolean {
    if (source === 'nexrad') return product in NEXRAD_PRODUCT_UNITS;
    const mrms = getMrmsProduct(product);
    return !!mrms && !mrms.categories && mrms.id !== PRECIP_TYPE_PRODUCT;
}

/** The map's colormap catalog with each product's imported table or range added after the bundled ones. */
export function useColorTableColormaps(colormaps: Colormap[]): Colormap[] {
    const settings = useColorTableSettings();
    return useMemo(() => {
        if (Object.keys(settings).length === 0) return colormaps;
        const defaultFor = (source: ColorTableSource, product: string): Colormap | null => source === 'nexrad'
            ? resolveNexradColormap(product as NexradProduct, colormaps) ?? createFallbackNexradColormap(product as NexradProduct)
            : resolveProductColormap(product, colormaps);
        return [...colormaps, ...colorTableColormaps(settings, defaultFor, colorTableUnits)];
    }, [colormaps, settings]);
}
