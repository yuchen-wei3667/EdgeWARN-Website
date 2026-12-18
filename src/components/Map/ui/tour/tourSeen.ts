import { MAP_COMPACT_QUERY } from '../../breakpoints';

/** Whether the first-visit tour has run, shared with the "What's new" modal, which waits for it. */
const SEEN_KEY = 'ew-map-tour-done';
/** Fired on window when the tour ends (finished or skipped). */
export const MAP_TOUR_DONE_EVENT = 'ew:map-tour-done';

export const readTourSeen = (): boolean => {
    try { return window.localStorage.getItem(SEEN_KEY) === '1'; } catch { return true; }
};

export const writeTourSeen = (): void => {
    try { window.localStorage.setItem(SEEN_KEY, '1'); } catch { /* storage unavailable */ }
    window.dispatchEvent(new Event(MAP_TOUR_DONE_EVENT));
};

/** A shared link (layers, a model, a station in the URL) opens as sent, with no tour over it. */
export const hasDeepLink = (): boolean => window.location.search !== '';

/** Whether this visit will run the tour: desktop map, never seen, not opened from a shared link. */
export const mapTourWillRun = (): boolean =>
    !readTourSeen() && !hasDeepLink() && !window.matchMedia(MAP_COMPACT_QUERY).matches;
