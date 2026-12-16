/** Phone note that the desktop-only tools are not on the phone. */
export const DESKTOP_HINT_COPY = 'Split view, vertical profile and floating windows are on desktop.';

/** The note also shows from this map session on, counted per browser. */
const DESKTOP_HINT_SESSION = 2;

const SESSIONS_KEY = 'ew-map-sessions';
const COUNTED_KEY = 'ew-map-session-counted';
const DISMISSED_KEY = 'ew-desktop-hint-dismissed';

/** Shown until dismissed, and only on a repeat visit. Opening a station no longer shows it: radar mode is busy enough. */
export function shouldShowDesktopHint(input: { dismissed: boolean; sessionCount: number }): boolean {
    if (input.dismissed) return false;
    return input.sessionCount >= DESKTOP_HINT_SESSION;
}

/** Read once when the phone chrome mounts. Null on the server, where there is no storage. */
export function readDesktopNote(): { dismissed: boolean; sessionCount: number } | null {
    if (typeof window === 'undefined') return null;
    return { dismissed: readDesktopHintDismissed(), sessionCount: countMapSession() };
}

/** Storage can be blocked, so a failed read counts as not dismissed. */
export function readDesktopHintDismissed(): boolean {
    try {
        return window.localStorage.getItem(DISMISSED_KEY) === '1';
    } catch {
        return false;
    }
}

export function writeDesktopHintDismissed(): void {
    try {
        window.localStorage.setItem(DISMISSED_KEY, '1');
    } catch {
        // Storage unavailable: the note is hidden for this page only.
    }
}

/** Settings › Tour and tips › Reset tips: the phone's desktop note shows again on the next visit. */
export function resetDesktopHint(): void {
    try {
        window.localStorage.removeItem(DISMISSED_KEY);
    } catch {
        // Storage unavailable: nothing was kept.
    }
}

/** Counts this browser's map sessions once per tab session. Returns 0 when storage is unavailable, so the note waits. */
export function countMapSession(): number {
    try {
        const previous = Number(window.localStorage.getItem(SESSIONS_KEY) ?? 0);
        const known = Number.isFinite(previous) ? previous : 0;
        if (window.sessionStorage.getItem(COUNTED_KEY) === '1') return known;
        window.sessionStorage.setItem(COUNTED_KEY, '1');
        window.localStorage.setItem(SESSIONS_KEY, String(known + 1));
        return known + 1;
    } catch {
        return 0;
    }
}
