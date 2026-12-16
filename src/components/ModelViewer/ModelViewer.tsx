'use client';

import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useSettings } from '@/hooks/useSettings';
import { MAP_PHONE_QUERY } from '../Map/breakpoints';
import { ModelViewerLayout } from './ModelViewerLayout';
import { useModelViewer } from './useModelViewer';

/** Forecast comparisons read model buckets directly in the browser. */
export default function ModelViewer() {
    const { settings } = useSettings();
    const isPhone = useMediaQuery(MAP_PHONE_QUERY);
    const viewer = useModelViewer({ tempUnit: settings.tempUnit, windSpeedUnit: settings.windSpeedUnit, isPhone });
    return <ModelViewerLayout viewer={viewer} settings={settings} isPhone={isPhone} tempUnit={settings.tempUnit} windSpeedUnit={settings.windSpeedUnit} />;
}
