'use client';

import { useEffect } from 'react';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useSettings } from '@/hooks/useSettings';
import { MAP_PHONE_QUERY } from '../Map/breakpoints';
import { getModelPipeline, isModelPipelineSupported } from '../Map/layers/models/modelPipelineSingleton';
import { loadMapLibre } from '../Map/maplibre/loadMapLibre';
import { ModelViewerLayout } from './ModelViewerLayout';
import { useModelViewer } from './useModelViewer';

/** Forecast comparisons read model buckets directly in the browser. */
export default function ModelViewer() {
    const { settings } = useSettings();
    const isPhone = useMediaQuery(MAP_PHONE_QUERY);
    const viewer = useModelViewer({ tempUnit: settings.tempUnit, windSpeedUnit: settings.windSpeedUnit, isPhone });
    // The map library and the first model worker load while the run listing is on its way, not after it.
    useEffect(() => {
        void loadMapLibre().catch(() => { /* the map retries when it mounts */ });
        if (isModelPipelineSupported()) getModelPipeline().warm();
    }, []);
    return <ModelViewerLayout viewer={viewer} settings={settings} isPhone={isPhone} tempUnit={settings.tempUnit} windSpeedUnit={settings.windSpeedUnit} />;
}
