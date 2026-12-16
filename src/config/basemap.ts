/**
 * The basemap every map draws on. Kept apart from the browser map engine so the server (the
 * `/automation/alerts` card) can render the same style without importing it.
 */
export const OPENFREEMAP_DARK_STYLE = 'https://tiles.openfreemap.org/styles/dark';
