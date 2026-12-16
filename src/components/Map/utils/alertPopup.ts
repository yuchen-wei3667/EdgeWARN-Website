import type { NWSAlertFeature } from '@/types';
import { getFeatureAlertCacheKey } from '@edgewarn/web-utils/alerts';
import { clamp } from '@edgewarn/web-utils/geo';

export interface ClickPopupAnchor {
    x: number;
    y: number;
    placement: 'above' | 'below';
}

const CLICK_POPUP_HALF_WIDTH = 176;
const CLICK_POPUP_ESTIMATED_HEIGHT = 290;
const CLICK_POPUP_EDGE_MARGIN = 12;
const CLICK_POPUP_PIN_OFFSET = 18;

export function getAlertIdentifier(feature: NWSAlertFeature): string {
    return getFeatureAlertCacheKey(feature);
}

export function computeClickPopupAnchorFromPoint(
    point: { x: number; y: number },
    containerWidth: number,
    containerHeight: number,
): ClickPopupAnchor {
    const minX = CLICK_POPUP_EDGE_MARGIN + CLICK_POPUP_HALF_WIDTH;
    const maxX = Math.max(minX, containerWidth - CLICK_POPUP_EDGE_MARGIN - CLICK_POPUP_HALF_WIDTH);
    const x = clamp(point.x, minX, maxX);

    const hasSpaceAbove = point.y >= CLICK_POPUP_ESTIMATED_HEIGHT + CLICK_POPUP_EDGE_MARGIN;
    const hasSpaceBelow = (containerHeight - point.y) >= CLICK_POPUP_ESTIMATED_HEIGHT;
    const placement: 'above' | 'below' = hasSpaceAbove || !hasSpaceBelow ? 'above' : 'below';

    const baseY = placement === 'above'
        ? point.y - CLICK_POPUP_PIN_OFFSET
        : point.y + CLICK_POPUP_PIN_OFFSET;
    const y = clamp(baseY, CLICK_POPUP_EDGE_MARGIN, containerHeight - CLICK_POPUP_EDGE_MARGIN);

    return { x, y, placement };
}
