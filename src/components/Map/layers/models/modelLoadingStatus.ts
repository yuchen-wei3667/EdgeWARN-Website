import type { ModelLayerStatus } from '../../maplibre/ModelMapLibreLayer';

/** Shared by the interactive map and model viewer, for every dataset and field. */
export function modelLoadingStatus(status: ModelLayerStatus, loadingMessage: string | null): ModelLayerStatus {
    if (status.phase !== 'loading') return status;
    if (status.done > 0) return { ...status, message: `Preparing map: ${status.done} of ${status.total} tiles` };
    return loadingMessage ? { ...status, message: loadingMessage } : status;
}
