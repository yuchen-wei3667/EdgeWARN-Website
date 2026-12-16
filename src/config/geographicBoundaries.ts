import type { LineLayerSpecification } from 'maplibre-gl';

/** Shoreline strokes use CSS pixels, as required by MapLibre's paint properties. */
export const GEOGRAPHIC_BOUNDARY_STYLE = {
    color: '#94a3b8',
    opacity: 0.65,
    width: ['interpolate', ['linear'], ['zoom'], 3, 0.75, 8, 1.25],
} satisfies { color: string; opacity: number; width: NonNullable<LineLayerSpecification['paint']>['line-width'] };
