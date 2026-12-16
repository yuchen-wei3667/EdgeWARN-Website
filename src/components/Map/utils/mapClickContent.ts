import type { Cell, NWSAlertFeature } from '@/types';
import { normalizeLongitude, pointInGeometry } from '@edgewarn/web-utils/geo';
import { getAlertIdentifier } from './alertPopup';

export type MapClickCategory = 'cell' | 'alert' | 'outlook';

export interface MapClickItem {
    id: string;
    category: MapClickCategory;
    title: string;
    subtitle?: string;
    geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon;
    cell?: Cell;
    alert?: NWSAlertFeature;
    source?: string;
    properties?: GeoJSON.GeoJsonProperties;
    priority?: number;
    /** Optional legacy detail action (for discussion popups with richer controls). */
    onSelect?: () => void;
}

/**
 * What a tap opens without the chooser. One category is enough: two alerts go straight to the alert
 * popup at "1 of 2". A lone discussion opens its details; cells keep their list, which opens the cell card.
 */
export function initialPick(items: readonly MapClickItem[]): { category: MapClickCategory | null; selected: MapClickItem | null } {
    const categories = [...new Set(items.map(item => item.category))];
    if (categories.length !== 1) return { category: null, selected: null };
    const category = categories[0];
    if (category === 'alert') return { category, selected: items[0] };
    if (items.length === 1 && category !== 'cell') return { category, selected: items[0] };
    return { category, selected: null };
}

const categoryRank: Record<MapClickCategory, number> = { cell: 0, alert: 1, outlook: 2 };
const severityRank: Record<string, number> = { Extreme: 4, Severe: 3, Moderate: 2, Minor: 1 };

export function queryMapClickItems(items: Iterable<MapClickItem>, lat: number, lon: number): MapClickItem[] {
    const unique = new Map<string, MapClickItem>();
    for (const item of items) {
        if (pointInGeometry(lat, normalizeLongitude(lon), item.geometry) && !unique.has(item.id)) unique.set(item.id, item);
    }
    return [...unique.values()].sort((a, b) => {
        const categoryDelta = categoryRank[a.category] - categoryRank[b.category];
        if (categoryDelta) return categoryDelta;
        if (a.category === 'alert' && b.category === 'alert') {
            return (severityRank[b.alert?.properties.severity ?? ''] ?? 0) - (severityRank[a.alert?.properties.severity ?? ''] ?? 0);
        }
        return (b.priority ?? 0) - (a.priority ?? 0) || a.title.localeCompare(b.title);
    });
}

export function alertMapClickItem(feature: NWSAlertFeature, geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon): MapClickItem {
    return {
        id: `alert:${getAlertIdentifier(feature)}`,
        category: 'alert', title: feature.properties.event || 'NWS Alert', subtitle: feature.properties.severity,
        geometry, alert: feature,
    };
}
