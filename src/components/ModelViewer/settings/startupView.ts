import type { AppSettings } from '@/hooks/useSettings';
import { EXPORT_PARAM } from '../../../utils/models/export/settingsParams.ts';

/** The last /models query, for Settings › Startup and storage › Open Models with › Last session. */
const LAST_VIEW_KEY = 'edgewarn-last-models-view';
/** What ages out of a kept view: the time, a pinned run, a storm and an open export. */
const MOMENT_KEYS = ['fh', 'valid', 'run', 'storm', EXPORT_PARAM];
const PANEL_KEYS = ['panel1', 'panel2', 'panel3', 'panel4'];

/** A /models query as a view to come back to: models, fields, layers, layout and place, on whatever run is newest then. */
export function viewQuery(search: string | URLSearchParams): string {
    const query = new URLSearchParams(search);
    for (const key of MOMENT_KEYS) query.delete(key);
    for (const key of PANEL_KEYS) {
        const text = query.get(key);
        if (text === null) continue;
        const panel = new URLSearchParams(text);
        panel.delete('run');
        query.set(key, panel.toString());
    }
    return query.toString();
}

/** The query /models boots from: its address as it is, or the startup view when the address names nothing. */
export function bootQuery(search: string, settings: Pick<AppSettings, 'modelsStartup' | 'modelsSavedView'>, last: string | null): string {
    if (search.replace(/^\?/, '')) return search;
    if (settings.modelsStartup === 'saved') return settings.modelsSavedView ?? '';
    return settings.modelsStartup === 'last' ? last ?? '' : '';
}

export function readLastView(): string | null {
    try { return window.localStorage.getItem(LAST_VIEW_KEY); } catch { return null; }
}

export function rememberView(query: URLSearchParams): void {
    try {
        const view = viewQuery(query);
        // Playback writes the link every step; the view it leaves is the same.
        if (window.localStorage.getItem(LAST_VIEW_KEY) !== view) window.localStorage.setItem(LAST_VIEW_KEY, view);
    } catch { /* storage unavailable */ }
}
