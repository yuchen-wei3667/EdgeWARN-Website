import type { Colormap, NexradSample } from '@/types';
import { mrmsValueText } from '@edgewarn/web-utils/mrms';
import type { ModelSample } from '../../maplibre/useModelMapLibreLayer';
import type { RawTileSample } from '../../maplibre/useRadarMapLibreLayer';
import { formatReading, type MainLayer } from './splitLayers';

interface Point {
    lat: number;
    lng: number;
}

interface SplitSamplers {
    raw: (product: string, point: Point) => RawTileSample | null;
    model?: (point: Point) => ModelSample | null;
    nexrad?: (point: Point) => NexradSample | null;
    /** The colormap the raster draws with, for its units. */
    colormap: Colormap | null;
}

// The map tooltip treats negative samples as no data; the readout agrees with it.
const isReading = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value) && value >= 0;

/** One side's value at a point, as the cursor readout shows it, or null where it has no data. */
export function splitReading(layer: MainLayer, point: Point, samplers: SplitSamplers): string | null {
    if (!layer) return null;
    if (layer.kind === 'model') {
        const sample = samplers.model?.(point);
        if (!sample || !isReading(sample.value)) return null;
        return sample.text ?? formatReading(sample.value, sample.units);
    }
    if (layer.kind === 'nexrad') {
        const sample = samplers.nexrad?.(point);
        return sample && isReading(sample.value) ? formatReading(sample.value, sample.units) : null;
    }
    const sample = samplers.raw(layer.id, point);
    if (!sample || !isReading(sample.value)) return null;
    const text = layer.kind === 'mrms' ? mrmsValueText(layer.id, sample.value) : undefined;
    return text ?? formatReading(sample.value, samplers.colormap?.units ?? '');
}
