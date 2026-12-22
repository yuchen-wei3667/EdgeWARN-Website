import type { AppSettings } from '@/hooks/useSettings';
import { MODEL_WIND_SPACING } from '@/config/modelFieldToolStyle';
import type { ContourLook } from '../../Map/maplibre/useModelContours';

/** How every /models map draws, from Settings: the panels, run sets and exports share it. */
export interface PanelLook {
    /** 0 to 1. */
    opacity: number;
    heightContours: boolean;
    contours: ContourLook;
    wind: (typeof MODEL_WIND_SPACING)[keyof typeof MODEL_WIND_SPACING];
}

export const panelLook = (settings: AppSettings): PanelLook => ({
    opacity: settings.modelsOpacity / 100,
    heightContours: settings.modelsHeightContours,
    contours: { weight: settings.modelsContourWeight, labels: settings.modelsContourLabels },
    wind: MODEL_WIND_SPACING[settings.modelsWindSpacing],
});
