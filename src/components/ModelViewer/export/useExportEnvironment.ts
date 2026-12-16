'use client';

import { useEffect, useState } from 'react';
import type { Colormap } from '@/types';
import { useSettings } from '@/hooks/useSettings';
import { loadBundledColormaps } from '@/utils/colormaps/bundle';

/**
 * What the studio takes from the viewer, for a page that has none: the bundled colormaps, the units and the map
 * render quality from the saved settings. `ready` is true once the colormaps are in; `error` when they cannot load.
 */
export function useExportEnvironment() {
    const { settings } = useSettings();
    const [colormaps, setColormaps] = useState<Colormap[]>([]);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        let live = true;
        loadBundledColormaps().then(
            loaded => { if (live) setColormaps(loaded); },
            () => { if (live) setError('The colormaps could not be loaded.'); },
        );
        return () => { live = false; };
    }, []);
    return {
        colormaps, ready: colormaps.length > 0, error,
        tempUnit: settings.tempUnit, windSpeedUnit: settings.windSpeedUnit, quality: settings.mapRenderQuality,
    };
}
