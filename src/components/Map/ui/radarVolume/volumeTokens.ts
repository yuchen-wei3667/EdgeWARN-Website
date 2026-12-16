import { ExpiringMap } from '@/utils/helpers/expiringMap';
import styles from './radarVolume.module.css';
import { rootFontSizePx } from '@/utils/helpers/dom';

/** Paint values for the shapes drawn on the map, read once from the module's token block. */
interface VolumeMapTokens {
    draw: string;
    halo: string;
    lineWidth: number;
    haloWidth: number;
    outlineWidth: number;
    /** Dash lengths as multiples of the line width (what MapLibre expects). */
    dash: [number, number];
    handlePx: number;
}

/** A CSS length token (rem) in pixels. */
export function lengthToken(style: CSSStyleDeclaration, name: string): number {
    const raw = style.getPropertyValue(name).trim();
    const value = parseFloat(raw);
    if (!Number.isFinite(value)) return 0;
    return raw.endsWith('rem') ? value * rootFontSizePx() : value;
}

const tokenCache = new ExpiringMap<string, VolumeMapTokens>();

export function readVolumeMapTokens(): VolumeMapTokens {
    const cached = tokenCache.get('tokens');
    if (cached) return cached;
    const host = document.createElement('div');
    host.className = styles.tokens;
    document.body.appendChild(host);
    const style = getComputedStyle(host);
    const lineWidth = lengthToken(style, '--rv-line-width') || 2.5;
    const tokens: VolumeMapTokens = {
        draw: style.getPropertyValue('--rv-draw').trim(),
        halo: style.getPropertyValue('--rv-halo').trim(),
        lineWidth,
        haloWidth: lengthToken(style, '--rv-halo-width') || lineWidth + 2,
        outlineWidth: lengthToken(style, '--rv-outline-width') || 2,
        dash: [(lengthToken(style, '--rv-dash-on') || 6) / lineWidth, (lengthToken(style, '--rv-dash-off') || 4) / lineWidth],
        handlePx: lengthToken(style, '--rv-handle-size') || 20,
    };
    host.remove();
    tokenCache.set('tokens', tokens);
    return tokens;
}
