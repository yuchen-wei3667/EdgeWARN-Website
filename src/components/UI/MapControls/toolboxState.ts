/**
 * What the map tools strip needs to know about itself, kept free of React so it can be tested in Node.
 * Whether the strip is open is per viewer (localStorage, with a fallback when storage is blocked).
 */

/** What a ToolButton tells the toolbox about itself. The button itself is drawn by the tool and portalled into the strip. */
export interface ToolboxEntry {
    id: string;
    label: string;
    /** On, or showing a panel. Drives the dot on the closed toolbox button and the name on its label. */
    active: boolean;
    disabled: boolean;
    /** Why the tool is unavailable, shown in its tooltip; null when it is available. */
    reason: string | null;
    /** The key that runs the tool, as a key cap, or null. */
    key: string | null;
}

const TOOLBOX_OPEN_KEY = 'ew-map-toolbox-open';
const OPEN_EVENT = 'ew-map-toolbox-open';

/** Open unless the stored value says closed. Unset means open, so the tools are visible by default. */
export function parseToolboxOpen(value: string | null): boolean {
    return value !== '0';
}

/** A tool's name without its key in brackets: "Vertical profile (V)" becomes "Vertical profile". */
export function plainToolName(label: string): string {
    return label.replace(/\s*\([^)]*\)\s*$/, '');
}

/** The closed toolbox button's name: names the active tool, with a count when more than one is on. */
export function toolboxLabel(entries: readonly ToolboxEntry[]): string {
    const on = entries.filter(entry => entry.active);
    if (on.length === 0) return 'Map tools';
    const first = plainToolName(on[0].label);
    return on.length === 1 ? `Map tools, ${first} on` : `Map tools, ${first} +${on.length - 1} on`;
}

/** Where focus is when Escape is pressed. Only the toggle and a tool button fold the strip. */
type ToolboxFocus = 'toggle' | 'tool' | 'other';

/** Escape folds the strip only from the toggle or one of its tool buttons, never from a tool popup. */
export function foldsOnEscape(focus: ToolboxFocus): boolean {
    return focus !== 'other';
}

/** Classifies where focus is for Escape: the toggle itself, a strip button, or anywhere else. */
export function escapeFocus(activeIsToggle: boolean, activeIsStripButton: boolean): ToolboxFocus {
    if (activeIsToggle) return 'toggle';
    return activeIsStripButton ? 'tool' : 'other';
}

/** Reads the stored open state. A blocked store reads as open. */
export function readToolboxOpen(): boolean {
    try {
        return parseToolboxOpen(window.localStorage.getItem(TOOLBOX_OPEN_KEY));
    } catch {
        return true;
    }
}

/** Stores the open state and tells the strip in this page. A blocked store still changes the page for this visit. */
export function writeToolboxOpen(open: boolean): void {
    try {
        window.localStorage.setItem(TOOLBOX_OPEN_KEY, open ? '1' : '0');
    } catch {
        // Storage unavailable: the strip still opens or closes for this page.
    }
    window.dispatchEvent(new Event(OPEN_EVENT));
}

/** Subscribes to open-state changes made in this page or another tab. */
export function subscribeToolboxOpen(onChange: () => void): () => void {
    window.addEventListener(OPEN_EVENT, onChange);
    window.addEventListener('storage', onChange);
    return () => {
        window.removeEventListener(OPEN_EVENT, onChange);
        window.removeEventListener('storage', onChange);
    };
}
