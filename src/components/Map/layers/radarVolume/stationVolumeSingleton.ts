import { acquireNexradPipeline, releaseNexradPipeline } from '../nexrad/nexradPipelineSingleton';
import { StationVolumeStore } from './StationVolumeStore';

let store: StationVolumeStore | null = null;

/** One store per page. Its pipeline is the shared NEXRAD one, so the radar layer and the tools use the same workers. */
export function getStationVolumeStore(): StationVolumeStore {
    store ??= new StationVolumeStore({ acquire: acquireNexradPipeline, release: releaseNexradPipeline });
    return store;
}
