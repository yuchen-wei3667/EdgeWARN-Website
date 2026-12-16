/**
 * Escapes a value for safe interpolation into an HTML string sink
 * (e.g. MapLibre popup `setHTML`). Coerces non-string values to
 * strings; null/undefined become an empty string.
 */
export function escapeHtml(value: unknown): string {
    if (value === null || value === undefined) {
        return '';
    }

    return String(value)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
}

/**
 * Returns an escaped `http`/`https` URL safe for use in an `href` attribute,
 * or null if the value is missing or uses a disallowed scheme
 * (e.g. `javascript:`, `data:`). Use this for any href built from external data.
 */
export function safeHttpUrl(value: unknown): string | null {
    if (value === null || value === undefined) {
        return null;
    }

    const raw = String(value).trim();
    if (!raw) {
        return null;
    }

    let parsed: URL;
    try {
        parsed = new URL(raw);
    } catch {
        return null;
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null;
    }

    return escapeHtml(parsed.href);
}
