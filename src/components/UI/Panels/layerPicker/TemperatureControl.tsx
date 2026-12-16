'use client';

import { ColoredProductControl } from './ColoredProductControl';
import type { LayerProduct } from './buildLayerFamilies';

const temperatureLabel = (value: number) => `${value === 0 ? '0' : `−${Math.abs(value)}`} °C`;
const temperatureColor = (value: number) => `var(--temperature-${Math.abs(value)})`;

/** Indices keep the slider on available MRMS products, even when a temperature is missing. */
export function TemperatureControl({ products, selectedId, label, onSelect }: {
    products: LayerProduct[];
    selectedId: string;
    label: string;
    onSelect: (id: string) => void;
}) {
    const index = Math.max(0, products.findIndex((product) => product.id === selectedId));
    const temperature = products[index].temperatureC!;
    const colors = products.map((product) => temperatureColor(product.temperatureC!));
    const gradient = `linear-gradient(to right, ${colors.length === 1 ? `${colors[0]}, ${colors[0]}` : colors.join(', ')})`;
    return <ColoredProductControl products={products} index={index} valueText={temperatureLabel(temperature)} label={`${label} temperature`} color={temperatureColor(temperature)} gradient={gradient} onSelect={onSelect} />;
}
