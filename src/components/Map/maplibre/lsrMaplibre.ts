import type { LSRFeature } from '@/types';
import { buildReportPopupHtml, reportTitleCase } from './reportPopup';
import { formatDateUTC } from '@edgewarn/web-utils/time';

interface LSRCategoryStyle {
    label: string;
    bg: string;
    border: string;
    glow: string;
}

export function getLSRCategoryStyle(feature: LSRFeature): LSRCategoryStyle {
    const typeText = feature.properties.typetext.toUpperCase();
    const code = feature.properties.type.toUpperCase();

    if (typeText.includes('TORNADO') || typeText.includes('FUNNEL')) {
        return { label: 'TOR', bg: '#ef4444', border: '#fecaca', glow: 'rgba(239,68,68,0.35)' };
    }
    if (typeText.includes('HAIL')) {
        return { label: 'HAL', bg: '#a855f7', border: '#e9d5ff', glow: 'rgba(168,85,247,0.35)' };
    }
    if (typeText.includes('WIND') || code === 'G' || code === 'D' || code === 'N') {
        return { label: 'WND', bg: '#f59e0b', border: '#fde68a', glow: 'rgba(245,158,11,0.35)' };
    }
    if (typeText.includes('FLOOD')) {
        return { label: 'FLD', bg: '#06b6d4', border: '#a5f3fc', glow: 'rgba(6,182,212,0.35)' };
    }
    if (typeText.includes('SNOW') || typeText.includes('SLEET') || typeText.includes('ICE') || code === 'S') {
        return { label: 'WXR', bg: '#3b82f6', border: '#bfdbfe', glow: 'rgba(59,130,246,0.35)' };
    }
    if (typeText.includes('RAIN')) {
        return { label: 'RAN', bg: '#22c55e', border: '#bbf7d0', glow: 'rgba(34,197,94,0.35)' };
    }

    return { label: 'LSR', bg: '#64748b', border: '#e2e8f0', glow: 'rgba(100,116,139,0.35)' };
}

export function formatLSRMagnitude(feature: LSRFeature): string | null {
    const { magnitude, magf, unit } = feature.properties;
    const value = magnitude || (magf !== null ? String(magf) : '');
    if (!value) return null;
    return unit ? `${value} ${unit}` : value;
}

export function getLSRFeatureKey(feature: LSRFeature): string {
    const { product_id, valid, typetext, city } = feature.properties;
    return [product_id, valid, typetext, city, feature.id].filter(Boolean).join('|');
}

export function buildLSRMarkerHtml(feature: LSRFeature): string {
    const style = getLSRCategoryStyle(feature);
    return `
        <div style="display:flex;align-items:center;justify-content:center;min-width:34px;height:24px;padding:0 8px;border-radius:9999px;background:${style.bg};border:1px solid ${style.border};box-shadow:0 0 0 1px rgba(15,23,42,0.55),0 6px 16px ${style.glow};color:#fff;font-size:10px;font-weight:800;letter-spacing:0.08em;">
            ${style.label}
        </div>
    `;
}

export function buildLSRPopupHtml(feature: LSRFeature): string {
    const props = feature.properties;
    // The county is left out: city and state place the report, and the extra name wrapped the line.
    const location = [props.city, props.state || props.st].filter(Boolean).join(', ');
    return buildReportPopupHtml({
        color: getLSRCategoryStyle(feature).bg,
        title: reportTitleCase(props.typetext) || 'Local storm report',
        subtitle: [location, formatDateUTC(props.valid)].filter(Boolean).join(' at '),
        magnitude: formatLSRMagnitude(feature),
        remark: props.remark || null,
        source: props.source ? `NWS local storm report · ${props.source}` : 'NWS local storm report',
    });
}
