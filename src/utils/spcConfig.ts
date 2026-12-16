import type { SpcConfig } from '@/types/layers';

/** The newly enabled mode wins; individual hazard overlays may be combined. */
export function resolveSpcConfig(previous: SpcConfig, next: SpcConfig): SpcConfig {
    if (next.categorical && !previous.categorical) {
        return { categorical: true, tornado: false, hail: false, wind: false };
    }
    if (next.tornado || next.hail || next.wind) return { ...next, categorical: false };
    return next;
}
