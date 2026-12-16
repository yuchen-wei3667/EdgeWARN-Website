/** Where the JSON usage guide answers; `/automation/models` with no arguments is rewritten here. */
export const GUIDE_PATH = '/automation/models/guide';

/** The proxy's path, kept next to the decision it guards so the matcher cannot drift from it. */
export const AUTOMATION_MODELS_PATH = '/automation/models';

/**
 * Whether a request to `/automation/models` wants the guide: an empty query (or `?` alone), or `help=1` among other
 * keys. Any other key, even an unknown one, goes to the page, which reports it.
 */
export function isGuideRequest(search: string): boolean {
    const params = new URLSearchParams(search);
    return [...params.keys()].length === 0 || params.get('help') === '1';
}
