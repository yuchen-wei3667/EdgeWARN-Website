/**
 * Which colour scale the legend shows first: the one of the layer drawn on top. Layers draw in slots
 * (`maplibre/layerOrder.ts`): MRMS and GOES in `raster`, model fields, a NEXRAD station, snow analyses and SST in
 * `raster-model` above them. Within one slot the layer turned on last
 * comes first. Order of turning on alone is not enough: a link that opens with a model field over MRMS registers
 * both at once, and the legend then named the radar under the field.
 */

/** Layer keys drawn in the `raster-model` slot, besides the active model field. */
const ABOVE_RADAR = new Set(['nexrad_station_radar', 'nohrsc_depth', 'nohrsc_swe', 'gibs_sst']);

function drawRank(layer: string, modelField: string | null): number {
    if (layer === modelField || ABOVE_RADAR.has(layer)) return 1;
    return 0;
}

/**
 * `recency` lists layers oldest first, as `useVisibleLayerOrder` keeps them; `layers` are the ones with a scale.
 * Returns `layers` topmost first.
 */
export function orderLegendLayers(recency: readonly string[], layers: readonly string[], modelField: string | null): string[] {
    const ordered = [...recency.filter((layer) => layers.includes(layer)), ...layers.filter((layer) => !recency.includes(layer))];
    const age = new Map(ordered.map((layer, index) => [layer, index]));
    return ordered.sort((a, b) => drawRank(b, modelField) - drawRank(a, modelField) || (age.get(b) ?? 0) - (age.get(a) ?? 0));
}
