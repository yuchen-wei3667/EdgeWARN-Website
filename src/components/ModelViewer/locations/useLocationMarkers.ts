'use client';

import { useEffect, useRef } from 'react';
import type { Map as MapLibreMap, Marker } from 'maplibre-gl';
import { loadMapLibre } from '../../Map/maplibre/loadMapLibre';
import styles from '../ModelViewer.module.css';
import type { LocationValue } from './useLocationValues';
import type { ViewerLocation } from './viewerLocations';

interface Pin { marker: Marker; value: HTMLElement; num: HTMLElement; digits: HTMLElement; deg: HTMLElement; unit: HTMLElement; lat: number; lng: number }

/** The CSS variable holding the colormap's color for the pin's value; unset, the stylesheet's neutral fill shows. */
const DATA_COLOR = '--mv-loc-data';
/** Relative luminance above which dark ink reads better than light on the tile's fill. */
const DARK_INK_ABOVE = 0.3;
/** Values this large drop their decimal on the tile; the locations panel keeps the exact figure. */
const WHOLE_FROM = 10;

function span(className: string): HTMLElement {
    const el = document.createElement('span');
    el.className = className;
    return el;
}

/** Which ink reads on an `rgb(r, g, b)` fill (WCAG relative luminance). */
function inkOn(color: string): 'dark' | 'light' {
    const [r, g, b] = (color.match(/\d+/g) ?? []).map(Number)
        .map(c => c / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > DARK_INK_ABOVE ? 'dark' : 'light';
}

/**
 * What the tile says for a value: temperatures as whole degrees with a hung degree sign, other numbers with a small unit,
 * and a category name (which is not a number) as a word.
 */
function pinReading({ text, value, unit }: { text: string; value: number; unit: string }) {
    if (!text.startsWith(value.toFixed(1))) return { digits: text, deg: '', unit: '', word: true };
    if (unit.startsWith('°')) return { digits: String(Math.round(value)), deg: '°', unit: '', word: false };
    return { digits: Math.abs(value) >= WHOLE_FROM ? String(Math.round(value)) : value.toFixed(1), deg: '', unit, word: false };
}

/**
 * A pin per saved location on the map: a tile whose pointer ends on the point, the value on the colormap's color and
 * the display name under it. Elements are built once and their text and color updated in place, so scrubbing the
 * timeline does not rebuild them.
 */
export function useLocationMarkers(map: MapLibreMap | null, locations: readonly ViewerLocation[], values: ReadonlyMap<string, LocationValue>, show: boolean) {
    const pins = useRef(new Map<string, Pin>());

    useEffect(() => {
        const current = pins.current;
        if (!map || !show) return;
        let cancelled = false;
        void loadMapLibre().then(({ Marker }) => {
            if (cancelled) return;
            const wanted = new Set(locations.map(l => l.id));
            for (const [id, pin] of current) if (!wanted.has(id)) { pin.marker.remove(); current.delete(id); }
            for (const { id, name, lat, lng } of locations) {
                const known = current.get(id);
                if (known && known.lat === lat && known.lng === lng) continue;
                known?.marker.remove();
                const element = document.createElement('div');
                element.className = styles.pin;
                const plate = span(styles.pinPlate);
                const value = span(styles.pinValue);
                const num = span(styles.pinNum);
                const digits = span('');
                const deg = span(styles.pinDeg);
                const unit = span(styles.pinUnit);
                const label = span(styles.pinName);
                label.textContent = name;
                num.append(digits, deg);
                value.append(num, unit);
                plate.append(value, label);
                element.append(plate);
                const marker = new Marker({ element, anchor: 'center' }).setLngLat([lng, lat]).addTo(map);
                current.set(id, { marker, value, num, digits, deg, unit, lat, lng });
            }
            paint(current, values);
        });
        return () => { cancelled = true; };
        // The pins are rebuilt only when the places or the map change; values repaint in the effect below.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [map, locations, show]);

    useEffect(() => { paint(pins.current, values); }, [values]);

    useEffect(() => {
        const current = pins.current;
        return () => { for (const pin of current.values()) pin.marker.remove(); current.clear(); };
    }, [map, show]);
}

function paint(pins: ReadonlyMap<string, Pin>, values: ReadonlyMap<string, LocationValue>) {
    for (const [id, pin] of pins) {
        const entry = values.get(id);
        const shown = entry?.shown ?? null;
        const element = pin.marker.getElement();
        const reading = shown ? pinReading(shown) : null;
        pin.digits.textContent = reading?.digits ?? '';
        pin.deg.textContent = reading?.deg ?? '';
        pin.unit.textContent = reading?.unit ?? '';
        pin.num.dataset.word = String(!!reading?.word);
        pin.value.hidden = !shown;
        if (shown?.color) { element.style.setProperty(DATA_COLOR, shown.color); element.dataset.ink = inkOn(shown.color); }
        else { element.style.removeProperty(DATA_COLOR); delete element.dataset.ink; }
        element.dataset.stale = String(!!entry?.stale);
    }
}
