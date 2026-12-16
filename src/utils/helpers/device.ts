/**
 * What the raster stacks size their budgets from. Imports nothing, so MRMS, GOES and model config can
 * share it without importing each other.
 */

export interface DeviceEnv {
    deviceMemory?: number;
    coarsePointer?: boolean;
    viewportWidth?: number;
    hardwareConcurrency?: number;
}

/** Phone class means 4 GB or less, or a coarse pointer under the md breakpoint. */
export function isPhoneClass(env: DeviceEnv): boolean {
    if (env.deviceMemory !== undefined && env.deviceMemory <= 4) return true;
    return Boolean(env.coarsePointer) && (env.viewportWidth ?? Infinity) < 768;
}

/** This browser's device environment. Browser only. */
export function readDeviceEnv(): DeviceEnv {
    const nav = navigator as Navigator & { deviceMemory?: number };
    return {
        deviceMemory: nav.deviceMemory,
        coarsePointer: window.matchMedia?.('(pointer: coarse)').matches,
        viewportWidth: window.innerWidth,
        hardwareConcurrency: nav.hardwareConcurrency,
    };
}

/** True when this browser has workers and native inflate (`DecompressionStream`). */
export function supportsWorkerInflate(): boolean {
    return typeof Worker !== 'undefined' && typeof DecompressionStream !== 'undefined';
}
