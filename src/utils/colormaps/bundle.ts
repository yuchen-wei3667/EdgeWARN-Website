/** The colormap catalog bundled with the site (`public/colormaps.json`), read with the package's parser. */

import type { Colormap } from '@/types';
import { extractColormaps } from '@edgewarn/web-utils/colormap';

/**
 * Bundled GUI colormap catalog shipped with the site (`public/colormaps.json`,
 * served at `/colormaps.json`). It is the only coloring source for render
 * products. Fetched once per page load and shared by every caller.
 */
const BUNDLED_COLORMAP_URL = '/colormaps.json';
let bundledColormapsPromise: Promise<Colormap[]> | null = null;

export function loadBundledColormaps(): Promise<Colormap[]> {
    if (!bundledColormapsPromise) {
        bundledColormapsPromise = (async () => {
            if (typeof window === 'undefined') return [];
            const response = await fetch(BUNDLED_COLORMAP_URL, {
                headers: { Accept: 'application/json' },
            });
            if (!response.ok) {
                throw new Error(`Bundled colormaps request failed: ${response.status}`);
            }
            return extractColormaps(await response.json());
        })().catch((error: unknown) => {
            bundledColormapsPromise = null;
            throw error;
        });
    }
    return bundledColormapsPromise;
}
