'use client';

import { useState, useEffect, useCallback, useRef, type CSSProperties } from 'react';
import { colormapColor } from '@/components/Map/layers/mrms/mrmsColor';
import { PopupIcon } from '@/components/Map/popups/PopupFrame';
import { compassPoint } from '@/utils/helpers/geo';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { Colormap } from '@/types';
import { GOES_PRODUCTS, isGoesCompositeId } from '@edgewarn/web-utils/goes';
import { mrmsValueText } from '@edgewarn/web-utils/mrms';
import { sampleSstAt } from '@/utils/gibs/sstSample';
import type { ModelSample } from '@/components/Map/maplibre/useModelMapLibreLayer';
import type { NexradSample } from '@/types';
import type { RawTileSample } from '@/components/Map/maplibre/useRadarMapLibreLayer';
import { useSettings } from '@/hooks/useSettings';
import { convertCelsius, formatHeightFeet, tempLabel } from '@/utils/units/displayUnits';

interface MapCursorPoint {
    lat: number;
    lng: number;
}

// Interface for a single layer's value data
interface LayerValue {
    productName: string;
    colormap: Colormap;
    value: number | null;
    color: string | null;
    isValid: boolean;
    units?: string;
    sampleKind?: 'scalar' | 'vector';
    directionDegrees?: number;
    /** Shown instead of the number (categories such as precipitation type). */
    text?: string;
    beamHeightMeters?: number;
}

// Updated props to accept multiple visible layers
interface ColormapTooltipProps {
    map: MapLibreMap | null;
    visibleLayers: Array<{
        productId: string;
        colormap: Colormap;
    }>;
    rawValueResolver?: (product: string, latlng: MapCursorPoint) => RawTileSample | null;
    modelValueResolver?: (latlng: MapCursorPoint) => ModelSample | null;
    nexradValueResolver?: (latlng: MapCursorPoint) => NexradSample | null;
}

interface TooltipState {
    visible: boolean;
    x: number;
    y: number;
    lat: number;
    lon: number;
    layerValues: LayerValue[];
}

const FEET_PER_METER = 3.28084;

function formatLayerName(value: string): string {
    return value.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function getLayerDisplayName(productId: string, colormap: Colormap): string {
    const metadataName = formatLayerName(colormap.name);
    return metadataName || formatLayerName(productId);
}

function isHoverValue(value: number): boolean {
    return Number.isFinite(value) && value >= 0;
}

/**
 * Displays exact cached scalar values for visible raster layers, alongside
 * the dedicated RAP and NEXRAD samplers.
 */
export default function ColormapTooltip({ map, visibleLayers, rawValueResolver, modelValueResolver, nexradValueResolver }: ColormapTooltipProps) {
    const { settings } = useSettings();
    const [tooltip, setTooltip] = useState<TooltipState>({
        visible: false,
        x: 0,
        y: 0,
        lat: 0,
        lon: 0,
        layerValues: []
    });

    const rafRef = useRef<number | null>(null);
    const pendingRef = useRef<{ latlng: MapCursorPoint; clientX: number; clientY: number } | null>(null);

    // The per-pixel readback below is expensive; coalesce to one run per
    // animation frame since mousemove fires far more often than we can sample.
    const sampleAtCursor = useCallback((latlng: MapCursorPoint, clientX: number, clientY: number) => {
        if (!map || (visibleLayers.length === 0 && !modelValueResolver && !nexradValueResolver)) {
            setTooltip(prev => ({ ...prev, visible: false }));
            return;
        }

        // Collect values from all visible layers
        const layerValues: LayerValue[] = [];
        let hasAnyValidValue = false;

        for (const layer of visibleLayers) {
            // GIBS paints the SST tiles server-side, so its value is read back from the tile pixel
            // and run through the same colormap the legend draws.
            if (layer.colormap.type === 'gibs_sst') {
                const sst = sampleSstAt(latlng.lat, latlng.lng);
                if (sst !== null) {
                    hasAnyValidValue = true;
                    layerValues.push({
                        productName: getLayerDisplayName(layer.productId, layer.colormap),
                        colormap: layer.colormap,
                        value: sst,
                        color: null,
                        isValid: true,
                        units: layer.colormap.units,
                    });
                }
                continue;
            }

            const rawSample = rawValueResolver?.(layer.productId, latlng) ?? null;
            // Temperatures go below zero; other products use negatives as filler, so those stay hidden.
            const isTemperature = layer.colormap.units === '°C';
            if (rawSample && (isTemperature ? Number.isFinite(rawSample.value) : isHoverValue(rawSample.value))) {
                hasAnyValidValue = true;
                layerValues.push({
                    productName: getLayerDisplayName(layer.productId, layer.colormap),
                    colormap: layer.colormap,
                    value: rawSample.value,
                    color: null,
                    isValid: true,
                    units: layer.colormap.units,
                    text: mrmsValueText(layer.productId, rawSample.value),
                });
                continue;
            }

            // RGB imagery has no single scalar source value to report. Keep
            // it out of the scalar tooltip rather than reverse-mapping color.
            if (GOES_PRODUCTS.includes(layer.productId as typeof GOES_PRODUCTS[number]) || isGoesCompositeId(layer.productId)) continue;

            layerValues.push({
                productName: layer.productId,
                colormap: layer.colormap,
                value: null,
                color: null,
                isValid: false,
            });
        }

        const modelSample = modelValueResolver?.(latlng) ?? null;
        // A model value can be negative (temperature, lifted index), unlike a radar value.
        if (modelSample && Number.isFinite(modelSample.value)) {
            hasAnyValidValue = true;
            layerValues.push({
                productName: modelSample.productName,
                colormap: {
                    name: modelSample.productName,
                    description: modelSample.productName,
                    type: modelSample.kind === 'vector' ? 'model_vector' : 'model_sample',
                    units: modelSample.units,
                    interpolate: true,
                    range: [modelSample.value, modelSample.value],
                    thresholds: [{ value: modelSample.value, rgb: [255, 255, 255] }],
                },
                value: modelSample.value,
                color: modelSample.color,
                isValid: true,
                units: modelSample.units,
                sampleKind: modelSample.kind,
                directionDegrees: modelSample.directionDegrees,
                text: modelSample.text,
            });
        }

        const nexradSample = nexradValueResolver?.(latlng) ?? null;
        if (nexradSample && isHoverValue(nexradSample.value)) {
            hasAnyValidValue = true;
            layerValues.push({
                productName: nexradSample.productName,
                colormap: {
                    name: nexradSample.productName,
                    description: nexradSample.productName,
                    type: 'nexrad_sample',
                    units: nexradSample.units,
                    interpolate: true,
                    range: [nexradSample.value, nexradSample.value],
                    thresholds: [{ value: nexradSample.value, rgb: [255, 255, 255] }],
                },
                value: nexradSample.value,
                color: nexradSample.color,
                isValid: true,
                units: nexradSample.units,
                beamHeightMeters: nexradSample.beamHeightMeters,
            });
        }

        // Only show tooltip if we have at least one valid value
        if (!hasAnyValidValue) {
            setTooltip(prev => ({ ...prev, visible: false }));
            return;
        }

        setTooltip({
            visible: true,
            x: clientX + 15,
            y: clientY - 15,
            lat: latlng.lat,
            lon: latlng.lng,
            layerValues
        });
    }, [map, visibleLayers, rawValueResolver, modelValueResolver, nexradValueResolver]);

    const handleMouseOut = useCallback(() => {
        if (rafRef.current !== null) {
            window.cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
        }
        pendingRef.current = null;
        setTooltip(prev => ({ ...prev, visible: false }));
    }, []);

    const handleMouseMove = useCallback((event: { lngLat: { lat: number; lng: number }; originalEvent: MouseEvent }) => {
        // Over an open popup the readout would cover what the popup says, so it steps aside.
        const target = event.originalEvent.target;
        if (target instanceof Element && target.closest('.maplibregl-popup, .ew-pop-anchor, .ew-pop-dock')) {
            handleMouseOut();
            return;
        }
        pendingRef.current = {
            latlng: { lat: event.lngLat.lat, lng: event.lngLat.lng },
            clientX: event.originalEvent.clientX,
            clientY: event.originalEvent.clientY,
        };
        if (rafRef.current !== null) return;
        rafRef.current = window.requestAnimationFrame(() => {
            rafRef.current = null;
            const pending = pendingRef.current;
            if (pending) sampleAtCursor(pending.latlng, pending.clientX, pending.clientY);
        });
    }, [sampleAtCursor, handleMouseOut]);

    useEffect(() => {
        if (!map) return;

        map.on('mousemove', handleMouseMove);
        map.on('mouseout', handleMouseOut);

        return () => {
            map.off('mousemove', handleMouseMove);
            map.off('mouseout', handleMouseOut);
            if (rafRef.current !== null) {
                window.cancelAnimationFrame(rafRef.current);
                rafRef.current = null;
            }
        };
    }, [map, handleMouseMove, handleMouseOut]);

    // Don't render if no visible layers or not hovering over valid data
    if (!tooltip.visible || tooltip.layerValues.length === 0) {
        return null;
    }

    // Filter to only show valid values, limit to 6 layers max
    const validLayerValues = tooltip.layerValues
        .filter(lv => lv.isValid)
        .slice(0, 6);

    if (validLayerValues.length === 0) {
        return null;
    }

    const formatValue = (val: number): string => {
        return val.toFixed(1);
    };
    // Temperatures read in °C follow Settings › Units › Temperature; everything else keeps its own unit.
    const reading = (layer: LayerValue): string => {
        const units = layer.units ?? layer.colormap.units;
        if (units === '°C' && layer.value !== null) return `${formatValue(convertCelsius(layer.value, settings))} ${tempLabel(settings)}`;
        return `${formatValue(layer.value!)} ${units}`;
    };

    // A sample that brings its own colour keeps it; a cached tile value is looked up on its colour scale.
    const swatch = (layer: LayerValue): string => {
        if (layer.color) return layer.color;
        const [r, g, b] = colormapColor(layer.colormap, layer.value ?? 0);
        return `rgb(${r}, ${g}, ${b})`;
    };
    const beamHeight = (meters: number): string => `Beam ${formatHeightFeet(meters * FEET_PER_METER, settings)} above ground`;

    return (
        <div
            className="ew-tip ew-tip--cursor"
            style={{ '--pp-x': `${tooltip.x}px`, '--pp-y': `${tooltip.y}px` } as CSSProperties}
        >
            {validLayerValues.map((layer) => (
                <div key={layer.productName}>
                    <div className="ew-tip__row">
                        <i className="ew-pop__swatch" style={{ '--pp-c': swatch(layer) } as CSSProperties} />
                        <span>{layer.productName}</span>
                        <b>
                            {layer.sampleKind !== 'vector' && layer.text
                                ? layer.text
                                : reading(layer)}
                            {layer.sampleKind === 'vector' && typeof layer.directionDegrees === 'number' && (
                                <span
                                    className="ew-pop__arrow"
                                    role="img"
                                    aria-label={`from ${compassPoint(layer.directionDegrees)}`}
                                    style={{ '--pp-deg': `${layer.directionDegrees + 180}deg` } as CSSProperties}
                                >
                                    <PopupIcon name="up" />
                                </span>
                            )}
                        </b>
                    </div>
                    {layer.beamHeightMeters != null && <div className="ew-tip__sub">{beamHeight(layer.beamHeightMeters)}</div>}
                </div>
            ))}
        </div>
    );
}
