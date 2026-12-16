import { getModelField, isVectorField } from '@edgewarn/web-utils/models';
import type { EnsembleProduct, ModelDataset, ModelId } from '@edgewarn/web-utils/models';
import { isComputedProduct, MEMBER_READ_MB, membersRead } from '@edgewarn/web-utils/models';

/** Whether the worker can reduce this field over members: a wind (two components) or a category cannot be averaged. */
export function canReduce(fieldId: string, model: ModelId): boolean {
    const def = getModelField(fieldId);
    if (!def) return false;
    return def.kind !== 'vector' && def.kind !== 'categorical' && !isVectorField(def, model);
}

/** An absent cycle restriction means the product is available on every cycle. */
export function normalizedSpreadAvailable(dataset: ModelDataset, cycle: number | null | undefined): boolean {
    const product = dataset.products.find((item) => item.id === 'nsprd');
    return !!product && (cycle == null || !product.cycles || product.cycles.includes(cycle));
}

/** Round up to a whole megabyte once past ten, so "about 15 MB" does not claim a precision it lacks. */
const megabytes = (mb: number): string => `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;

/** "Reads 51 members, about 15 MB per frame" for a computed product; "1 member, about 0.3 MB" otherwise. */
export function costLine(dataset: ModelDataset, product: EnsembleProduct): string {
    if (product === 'nsprd') return 'Reads the current spread and 30 previous runs per frame';
    const members = membersRead(dataset, product);
    const size = megabytes(members * MEMBER_READ_MB);
    if (dataset.products.some((p) => p.id === product && p.object && p.computed)) {
        return `Tries published product first; up to ${members} members, about ${size} per frame if unavailable`;
    }
    return members === 1 ? `1 member, about ${size} per frame` : `Reads ${members} members, about ${size} per frame`;
}

/** The tag a computed product carries in the select: "(computed, about 15 MB)". */
export const computedTag = (dataset: ModelDataset, product: EnsembleProduct): string =>
    product === 'nsprd' ? ' (30-run climatology)' :
    dataset.products.some((p) => p.id === product && p.object && p.computed) ? ' (published when available)'
        : isComputedProduct(dataset, product) ? ` (computed, about ${megabytes(membersRead(dataset, product) * MEMBER_READ_MB)})` : '';
