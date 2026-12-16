const HOME_TO_MAP_TRANSITION_KEY = 'ew:home-to-map-transition';
export const HOME_TO_MAP_INTRO_DURATION_MS = 720;

export function markHomeToMapTransition(): void {
    if (typeof window === 'undefined') return;

    try {
        window.sessionStorage.setItem(HOME_TO_MAP_TRANSITION_KEY, '1');
    } catch {
        // Ignore storage failures and fall back to a normal navigation.
    }
}

export function consumeHomeToMapTransition(): boolean {
    if (typeof window === 'undefined') return false;

    try {
        const hasTransitionMarker = window.sessionStorage.getItem(HOME_TO_MAP_TRANSITION_KEY) === '1';
        window.sessionStorage.removeItem(HOME_TO_MAP_TRANSITION_KEY);
        return hasTransitionMarker;
    } catch {
        return false;
    }
}
