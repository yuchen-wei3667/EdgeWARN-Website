import { Radar } from 'lucide-react';
import type { Colormap } from '@/types';
import type { RadarVolumeApi } from '../../hooks/useRadarVolume';
import type { FloatingWindowDefinition } from '../floating';
import { RadarVolumeWindow, ResetViewButton, scanSubtitle } from './RadarVolumeWindow';

/** The floating window definition for Radar volume; the draw tools open it, so it has no side-rail button. */
export function radarVolumeWindow(volume: RadarVolumeApi, colormaps: Colormap[]): FloatingWindowDefinition {
    return {
        id: 'volume',
        label: 'Radar volume',
        title: 'Radar volume',
        subtitle: scanSubtitle(volume),
        icon: <Radar aria-hidden="true" />,
        actions: volume.tab === '3d' ? <ResetViewButton onClick={volume.resetView} /> : undefined,
        children: <RadarVolumeWindow volume={volume} colormaps={colormaps} />,
    };
}

