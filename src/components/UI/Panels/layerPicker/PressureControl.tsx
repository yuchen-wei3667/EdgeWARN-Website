'use client';

import type { LayerProduct } from './buildLayerFamilies';
import { ColoredProductControl } from './ColoredProductControl';

// A visual altitude cue: warm amber near the ground, teal to deep blue aloft.
const PRESSURE_COLORS = [
    { pressure: 1000, rgb: [251, 191, 36] },
    { pressure: 850, rgb: [163, 202, 112] },
    { pressure: 700, rgb: [45, 212, 191] },
    { pressure: 500, rgb: [14, 165, 233] },
    { pressure: 250, rgb: [30, 64, 175] },
];

function pressureColor(pressure: number): string {
    const upper = PRESSURE_COLORS.findIndex((stop) => stop.pressure <= pressure);
    if (upper <= 0) return `rgb(${PRESSURE_COLORS[upper === 0 ? 0 : PRESSURE_COLORS.length - 1].rgb.join(', ')})`;
    const low = PRESSURE_COLORS[upper - 1];
    const high = PRESSURE_COLORS[upper];
    const fraction = (low.pressure - pressure) / (low.pressure - high.pressure);
    return `rgb(${low.rgb.map((channel, i) => Math.round(channel + (high.rgb[i] - channel) * fraction)).join(', ')})`;
}

export function PressureControl({ products, selectedId, label, onSelect }: {
    products: LayerProduct[];
    selectedId: string;
    label: string;
    onSelect: (id: string) => void;
}) {
    const index = Math.max(0, products.findIndex((product) => product.id === selectedId));
    const colors = products.map((product) => pressureColor(product.pressureMb!));
    const gradient = `linear-gradient(to right, ${colors.length === 1 ? `${colors[0]}, ${colors[0]}` : colors.join(', ')})`;
    return <ColoredProductControl products={products} index={index} valueText={`${products[index].pressureMb} mb`} label={`${label} pressure level; higher altitude to the right`} color={colors[index]} gradient={gradient} onSelect={onSelect} />;
}
