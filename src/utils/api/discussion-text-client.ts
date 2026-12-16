interface DiscussionTextResponse {
    content?: unknown;
    error?: unknown;
}

export async function fetchDiscussionText(
    sourceUrl: string,
    signal?: AbortSignal,
    /** The site origin for callers outside the browser, where a relative URL does not resolve. */
    baseUrl = '',
): Promise<string> {
    const params = new URLSearchParams({ url: sourceUrl });
    const response = await fetch(`${baseUrl}/api/discussions?${params.toString()}`, {
        cache: 'no-store',
        signal,
    });
    const payload = await response.json() as DiscussionTextResponse;

    if (!response.ok) {
        throw new Error(
            typeof payload.error === 'string'
                ? payload.error
                : 'The discussion text could not be loaded.',
        );
    }
    if (typeof payload.content !== 'string' || !payload.content.trim()) {
        throw new Error('No discussion text was found on the source page.');
    }

    return payload.content.trim();
}
