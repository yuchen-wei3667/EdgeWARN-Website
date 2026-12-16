import type { ExportBounds } from '../../../config/models/export.ts';
import { getDataset, type ModelId } from '@edgewarn/web-utils/models';
import type { ViewerStep } from '../viewerFrames.ts';
import { isComparisonPanel, type PanelEntry } from '../../../components/ModelViewer/viewerComparison.ts';
import type { ExportJobSpec } from '../../../components/ModelViewer/export/ExportRenderer.tsx';
import { exportProjection, intersectBounds, regionBounds } from './projection.ts';
import { exportSize, exportTimes, type ExportSettings } from './settings.ts';

interface ExportPlan {
    /** The area the source has data for; null when a blend's models share none. */
    domain: ExportBounds | null;
    domainError: string | null;
    /** The area the export shows, and the projection that draws it. */
    bounds: ExportBounds;
    projection: ExportJobSpec['projection'];
    size: { width: number; height: number };
    times: number[];
    timeError: string | null;
    /** Why there is nothing to render yet, or null when `spec` is set. */
    reason: string | null;
    spec: ExportJobSpec | null;
}

interface PlanOptions {
    /** The model whose domain stands in while there is no entry (a source that cannot be built yet). */
    fallbackModel: ModelId;
    /** Fail instead of switching video container when the browser cannot encode the format. */
    strictFormat?: boolean;
}

/** What one export renders: the domain, region, projection, size and times, and the job spec when all of it is valid. */
export function planExport(settings: ExportSettings, entry: PanelEntry | null, steps: readonly ViewerStep[], { fallbackModel, strictFormat = false }: PlanOptions): ExportPlan {
    const domain = !entry
        ? getDataset(fallbackModel).capabilities.bounds
        : isComparisonPanel(entry)
            ? intersectBounds(entry.compare.operands.map(o => getDataset(o.model).capabilities.bounds))
            : getDataset(entry.model).capabilities.bounds;
    const domainError = entry && !domain ? 'These models have no area in common.' : null;
    const bounds = regionBounds(settings.region, domain ?? getDataset(entry?.model ?? fallbackModel).capabilities.bounds);
    const projection = exportProjection(bounds);
    const { width, height } = exportSize(settings.sizeId);
    const { times, error: timeError } = exportTimes(steps, settings);
    const reason = domainError ?? timeError;
    const spec: ExportJobSpec | null = reason || !entry
        ? null
        : { mode: settings.mode, format: settings.format, strictFormat, entry, times, fps: settings.fps, size: { width, height }, bounds, projection };
    return { domain, domainError, bounds, projection, size: { width, height }, times, timeError, reason, spec };
}
