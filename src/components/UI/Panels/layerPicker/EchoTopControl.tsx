'use client';

import colormapBundle from '../../../../../public/colormaps.json';
import type { LayerProduct } from './buildLayerFamilies';
import { ColoredProductControl } from './ColoredProductControl';

const colormap = colormapBundle.flatMap((group) => group.colormaps).find((map) => map.name === 'NWS_Reflectivity')!;
const thresholds = colormap.thresholds.flatMap((stop) => 'rgb' in stop && stop.rgb ? [{ value: stop.value, rgb: stop.rgb }] : []);
const rgb = (color: number[]) => `rgb(${color.join(', ')})`;

function colorAt(value: number): string {
    const stops = thresholds;
    const upper = stops.findIndex((stop) => stop.value >= value);
    if (upper <= 0) return rgb(stops[upper === 0 ? 0 : stops.length - 1].rgb);
    const low = stops[upper - 1];
    const high = stops[upper];
    const fraction = (value - low.value) / (high.value - low.value);
    return rgb(low.rgb.map((channel, i) => Math.round(channel + (high.rgb[i] - channel) * fraction)));
}

/** Preserve every CMAP stop between products while the thumb steps over available thresholds. */
export function EchoTopControl({ products, selectedId, label, onSelect }: {
    products: LayerProduct[];
    selectedId: string;
    label: string;
    onSelect: (id: string) => void;
}) {
    const index = Math.max(0, products.findIndex((product) => product.id === selectedId));
    const values = products.map((product) => product.reflectivityDbz);
    const optionColor = (value: number | undefined) => value === undefined ? 'var(--ew-float-muted)' : colorAt(value);
    const stops = [`${optionColor(values[0])} 0%`];
    for (let i = 1; i < values.length; i++) {
        const low = values[i - 1];
        const high = values[i];
        if (low !== undefined && high !== undefined) {
            for (const stop of thresholds) {
                if (stop.value <= low || stop.value >= high) continue;
                const position = (i - 1 + (stop.value - low) / (high - low)) / (values.length - 1) * 100;
                stops.push(`${rgb(stop.rgb)} ${position}%`);
            }
        }
        stops.push(`${optionColor(values[i])} ${i / (values.length - 1) * 100}%`);
    }
    if (values.length === 1) stops.push(`${optionColor(values[0])} 100%`);
    const valueText = values[index] === undefined ? 'Hi-Res' : `${values[index]} dBZ`;
    return <ColoredProductControl products={products} index={index} valueText={valueText} label={`${label} product`} color={optionColor(values[index])} gradient={`linear-gradient(to right, ${stops.join(', ')})`} onSelect={onSelect} />;
}
