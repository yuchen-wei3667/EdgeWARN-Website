import type { CSSProperties } from 'react';
import type { Colormap } from '@/types';
import { colormapStops } from '@edgewarn/web-utils/colormap';

function getColorString(rgb: [number, number, number]): string {
    return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
}

export function getColormapGradientStyle(colormap: Colormap | null): CSSProperties {
    if (!colormap) return {};
    const stops = colormapStops(colormap);
    if (stops.length === 0) return {};
    if (colormap.range[1] - colormap.range[0] <= 0) return { background: getColorString(stops[0].rgb) };
    const css = stops.map((stop) => `${getColorString(stop.rgb)} ${stop.percent}%`);
    return { background: `linear-gradient(to right, ${css.join(', ')})` };
}
