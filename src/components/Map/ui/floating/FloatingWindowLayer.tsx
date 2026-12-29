'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import type { FloatingWindowsApi } from './useFloatingWindows';
import type { FloatingWindowId, FloatMetrics } from './floatingGeometry';
import { FloatingWindow } from './FloatingWindow';
import styles from './FloatingWindow.module.css';
import { inDialog } from '../../keyboard/shortcutRegistry';
import { useShortcuts } from '../../keyboard/useShortcuts';
import { rootFontSizePx } from '../../../../utils/helpers/dom';

/** The id of the Map layers search box, which `/` focuses. */
export const LAYER_SEARCH_ID = 'ew-layer-search';
/** The window tokens without the layer's box: a window's content shown outside the layer (the phone sheet) needs them. */
export const floatingTokensClass = styles.tokens;

export interface FloatingWindowDefinition {
    id: FloatingWindowId;
    /** Accessible name of the window, also used in "Close …". */
    label: string;
    title: string;
    subtitle?: ReactNode;
    icon: ReactNode;
    /** Title-bar controls, e.g. the Models run picker. */
    actions?: ReactNode;
    /** Let the window height follow its content. */
    fitContent?: boolean;
    children: ReactNode;
}

interface FloatingWindowLayerProps {
    windows: FloatingWindowsApi;
    definitions: FloatingWindowDefinition[];
    /** The map's M, H, A and / keys. Another page that lays its windows out here binds its own and turns these off. Esc always closes the front window. */
    mapShortcuts?: boolean;
}

const SIZED_IDS: FloatingWindowId[] = ['layers', 'models', 'alerts', 'connection', 'volume', 'cell', 'compare', 'runs', 'help', 'point', 'ensemble', 'location', 'parcels', 'export', 'source', 'profile'];

function readMetrics(layer: HTMLElement): FloatMetrics {
    const computed = getComputedStyle(layer);
    const token = (name: string): number => parseFloat(computed.getPropertyValue(name)) || 0;
    const rem = rootFontSizePx();
    const sizes = Object.fromEntries(SIZED_IDS.map((id) => [id, { w: token(`--ew-float-width-${id}`), h: token(`--ew-float-height-${id}`) }])) as FloatMetrics['sizes'];
    return {
        boundsW: layer.clientWidth / rem,
        boundsH: layer.clientHeight / rem,
        barH: token('--ew-float-bar-height'),
        inset: token('--ew-float-inset'),
        gap: token('--ew-float-gap'),
        minW: token('--ew-float-min-width'),
        minH: token('--ew-float-min-height'),
        maxW: token('--ew-float-max-width'),
        maxH: token('--ew-float-max-height'),
        resizeStep: token('--ew-float-resize-step'),
        toolClear: token('--ew-float-tool-clearance'),
        sizes,
    };
}

/**
 * Renders the open windows over the map and owns their shortcuts: `Esc` closes the front window,
 * `M` toggles Map layers, `H` toggles Models, `A` toggles Active alerts, and `/` opens layers with
 * search focused.
 * Sits inside the map area so the map's size is the
 * limit for dragging.
 */
export function FloatingWindowLayer({ windows, definitions, mapShortcuts = true }: FloatingWindowLayerProps) {
    const layerRef = useRef<HTMLDivElement | null>(null);
    const { setMetrics, metrics, openIds, frontId } = windows;

    useEffect(() => {
        const layer = layerRef.current;
        if (!layer) return;
        const measure = () => setMetrics(readMetrics(layer));
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(layer);
        return () => observer.disconnect();
    }, [setMetrics]);

    const { close, open, toggle } = windows;
    useShortcuts(mapShortcuts ? {
        'window.layers': () => { toggle('layers'); },
        'window.models': () => { toggle('models'); },
        'window.alerts': () => { toggle('alerts'); },
        'window.search': () => {
            open('layers');
            // The search box mounts on the next render.
            requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(LAYER_SEARCH_ID)?.focus()));
        },
    } : {});
    useEffect(() => {
        // Esc closes the front window. It stays out of the registry because it also layers with the drag and fan captures.
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.defaultPrevented || event.key !== 'Escape' || !frontId) return;
            if (inDialog(event.target)) return;
            event.preventDefault();
            close(frontId);
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [frontId, close]);

    return (
        <div ref={layerRef} className={styles.layer}>
            {metrics && definitions.map((definition) => {
                const rect = windows.rectOf(definition.id);
                const index = openIds.indexOf(definition.id);
                if (!rect || index < 0) return null;
                return (
                    <FloatingWindow
                        key={definition.id}
                        label={definition.label}
                        title={definition.title}
                        subtitle={definition.subtitle}
                        icon={definition.icon}
                        actions={definition.actions}
                        fitContent={definition.fitContent}
                        rect={rect}
                        metrics={metrics}
                        order={index}
                        isFront={frontId === definition.id}
                        onClose={() => close(definition.id)}
                        onFront={() => windows.front(definition.id)}
                        onMove={(x, y) => windows.moveTo(definition.id, x, y)}
                        onResize={(w, h) => windows.resizeTo(definition.id, w, h)}
                    >
                        {definition.children}
                    </FloatingWindow>
                );
            })}
        </div>
    );
}
