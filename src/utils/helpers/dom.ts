/** Browser environment queries shared by components. Safe to import on the server: each guards `window`. */

/** CSS pixels in one rem (the root font size), 16 when it cannot be read. */
export function rootFontSizePx(): number {
    if (typeof document === 'undefined') return 16;
    return parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
}

/**
 * True when motion should be reduced: the site's Motion setting (written to `<html data-motion>` by the settings
 * store) when it is Reduce or Full, else the system's preference.
 */
export function prefersReducedMotion(): boolean {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    const choice = document.documentElement.dataset.motion;
    if (choice === 'reduce') return true;
    if (choice === 'full') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
