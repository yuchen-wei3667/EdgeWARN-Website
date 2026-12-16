/**
 * Every keyboard binding on the interactive map, in one list, plus the guards that decide whether a
 * keydown may act. Import-free of React and the map, so it runs under Node tests.
 */

type ShortcutScope = 'global' | 'timeline' | 'tool' | 'window';
type ShortcutGroup = 'Windows' | 'Tools' | 'Timeline' | 'Map' | 'General';

export type ShortcutId =
    | 'window.layers'
    | 'window.models'
    | 'window.alerts'
    | 'window.search'
    | 'tool.locate'
    | 'tool.path'
    | 'tool.measure'
    | 'tool.circle'
    | 'tool.profile'
    | 'tool.box'
    | 'map.split'
    | 'timeline.play'
    | 'timeline.back'
    | 'timeline.forward'
    | 'timeline.now'
    | 'timeline.archive'
    | 'timeline.first'
    | 'timeline.last'
    | 'timeline.pageBack'
    | 'timeline.pageForward'
    | 'timeline.tiltUp'
    | 'timeline.tiltDown'
    | 'general.help'
    | 'general.escape'
    | 'viewer.models'
    | 'viewer.runs'
    | 'viewer.member.prev'
    | 'viewer.member.next'
    | 'viewer.sounding'
    | 'viewer.export'
    | 'viewer.locations'
    | 'sounding.location'
    | 'sounding.compare'
    | 'sounding.parcels'
    | 'sounding.export'
    | 'sounding.source'
    | 'sounding.parcel.sb'
    | 'sounding.parcel.ml'
    | 'sounding.parcel.mu'
    | 'sounding.parcel.eff'
    | 'sounding.reset';

interface ShortcutDef {
    id: ShortcutId;
    /** KeyboardEvent.key values. Single letters match either case. */
    keys: string[];
    label: string;
    group: ShortcutGroup;
    scope: ShortcutScope;
    desktopOnly: boolean;
    /** False when a handler elsewhere (the Escape layering, the timeline slider) owns the key. */
    handled: boolean;
    /** Holding the key keeps acting. Toggles leave this off. */
    allowRepeat?: boolean;
    /** Acts while a dialog has focus. Off by default, so dialogs keep their own keys. */
    allowInDialog?: boolean;
    /** Leaves the key to a focused control (a button, slider, link) so its native activation runs once. */
    skipWhenInteractive?: boolean;
}

export const SHORTCUTS: ShortcutDef[] = [
    { id: 'window.layers', keys: ['m'], label: 'Map layers', group: 'Windows', scope: 'window', desktopOnly: true, handled: true },
    { id: 'window.models', keys: ['h'], label: 'Models', group: 'Windows', scope: 'window', desktopOnly: true, handled: true },
    { id: 'window.alerts', keys: ['a'], label: 'Active alerts', group: 'Windows', scope: 'window', desktopOnly: true, handled: true },
    { id: 'window.search', keys: ['/'], label: 'Search layers', group: 'Windows', scope: 'window', desktopOnly: true, handled: true, allowRepeat: true, allowInDialog: true },
    { id: 'tool.locate', keys: ['l'], label: 'Locate me', group: 'Tools', scope: 'tool', desktopOnly: true, handled: true },
    { id: 'tool.path', keys: ['p'], label: 'Storm path', group: 'Tools', scope: 'tool', desktopOnly: true, handled: true },
    { id: 'tool.measure', keys: ['d'], label: 'Measure distance', group: 'Tools', scope: 'tool', desktopOnly: true, handled: true },
    { id: 'tool.circle', keys: ['c'], label: 'Draw circle', group: 'Tools', scope: 'tool', desktopOnly: true, handled: true },
    { id: 'tool.profile', keys: ['v'], label: 'Vertical profile', group: 'Tools', scope: 'tool', desktopOnly: true, handled: true },
    { id: 'tool.box', keys: ['b'], label: '3D volume', group: 'Tools', scope: 'tool', desktopOnly: true, handled: true },
    { id: 'map.split', keys: ['s'], label: 'Split view', group: 'Map', scope: 'global', desktopOnly: true, handled: true },
    { id: 'timeline.play', keys: [' '], label: 'Play or pause', group: 'Timeline', scope: 'timeline', desktopOnly: false, handled: true, skipWhenInteractive: true },
    { id: 'timeline.back', keys: ['ArrowLeft'], label: 'Back one frame', group: 'Timeline', scope: 'timeline', desktopOnly: false, handled: true, allowRepeat: true, allowInDialog: true },
    { id: 'timeline.forward', keys: ['ArrowRight'], label: 'Forward one frame', group: 'Timeline', scope: 'timeline', desktopOnly: false, handled: true, allowRepeat: true, allowInDialog: true },
    { id: 'timeline.now', keys: ['n'], label: 'Back to now', group: 'Timeline', scope: 'timeline', desktopOnly: false, handled: true, allowRepeat: true, allowInDialog: true },
    { id: 'timeline.archive', keys: ['g'], label: 'Go to a past time', group: 'Timeline', scope: 'timeline', desktopOnly: true, handled: true },
    { id: 'timeline.first', keys: ['Home'], label: 'Earliest frame', group: 'Timeline', scope: 'timeline', desktopOnly: false, handled: false },
    { id: 'timeline.last', keys: ['End'], label: 'Latest frame', group: 'Timeline', scope: 'timeline', desktopOnly: false, handled: false },
    { id: 'timeline.pageBack', keys: ['PageUp'], label: 'Back one page', group: 'Timeline', scope: 'timeline', desktopOnly: false, handled: false },
    { id: 'timeline.pageForward', keys: ['PageDown'], label: 'Forward one page', group: 'Timeline', scope: 'timeline', desktopOnly: false, handled: false },
    // Radar mode only: elsewhere the handler declines and the arrows pan the map or scroll the page.
    { id: 'timeline.tiltUp', keys: ['ArrowUp'], label: 'Next elevation up (station open)', group: 'Timeline', scope: 'timeline', desktopOnly: true, handled: true, allowRepeat: true, skipWhenInteractive: true },
    { id: 'timeline.tiltDown', keys: ['ArrowDown'], label: 'Next elevation down (station open)', group: 'Timeline', scope: 'timeline', desktopOnly: true, handled: true, allowRepeat: true, skipWhenInteractive: true },
    { id: 'general.help', keys: ['?'], label: 'Keyboard shortcuts', group: 'General', scope: 'global', desktopOnly: true, handled: true, allowInDialog: true },
    { id: 'general.escape', keys: ['Escape'], label: 'Close window or cancel', group: 'General', scope: 'global', desktopOnly: false, handled: false },
];

/**
 * The `/models` page's keys: its own window keys (the map's M and H do not apply there) and the map's
 * playback keys, which act on forecast steps. Kept out of SHORTCUTS so the map's key sheet does not list them.
 */
export const VIEWER_SHORTCUTS: ShortcutDef[] = [
    { id: 'viewer.models', keys: ['m'], label: 'Models', group: 'Windows', scope: 'window', desktopOnly: true, handled: true },
    { id: 'viewer.locations', keys: ['l'], label: 'Locations', group: 'Windows', scope: 'window', desktopOnly: true, handled: true },
    { id: 'viewer.member.prev', keys: ['['], label: 'Previous ensemble member', group: 'Timeline', scope: 'timeline', desktopOnly: true, handled: true, allowRepeat: true, skipWhenInteractive: true },
    { id: 'viewer.member.next', keys: [']'], label: 'Next ensemble member', group: 'Timeline', scope: 'timeline', desktopOnly: true, handled: true, allowRepeat: true, skipWhenInteractive: true },
    { id: 'viewer.sounding', keys: ['k'], label: 'Sounding at the held point', group: 'Tools', scope: 'tool', desktopOnly: true, handled: true },
    { id: 'viewer.export', keys: ['e'], label: 'Export image or video', group: 'Windows', scope: 'window', desktopOnly: true, handled: true },
    ...SHORTCUTS.filter(def => ['timeline.play', 'timeline.back', 'timeline.forward', 'tool.path', 'tool.measure', 'tool.circle', 'general.help', 'general.escape'].includes(def.id)),
];

/**
 * The `/sounding` page's keys: its window keys, the parcel shown (1-4), the reset of edits, and the map's playback
 * keys, which here step the valid times. Kept out of SHORTCUTS and VIEWER_SHORTCUTS so neither page lists them.
 */
export const SOUNDING_SHORTCUTS: ShortcutDef[] = [
    { id: 'sounding.location', keys: ['l'], label: 'Location', group: 'Windows', scope: 'window', desktopOnly: true, handled: true },
    { id: 'sounding.compare', keys: ['c'], label: 'Compare models', group: 'Windows', scope: 'window', desktopOnly: true, handled: true },
    { id: 'sounding.parcels', keys: ['p'], label: 'Parcels and display', group: 'Windows', scope: 'window', desktopOnly: true, handled: true },
    { id: 'sounding.export', keys: ['e'], label: 'Export', group: 'Windows', scope: 'window', desktopOnly: true, handled: true },
    { id: 'sounding.source', keys: ['d'], label: 'Data source', group: 'Windows', scope: 'window', desktopOnly: true, handled: true },
    { id: 'sounding.parcel.sb', keys: ['1'], label: 'Surface-based parcel', group: 'Tools', scope: 'tool', desktopOnly: false, handled: true },
    { id: 'sounding.parcel.ml', keys: ['2'], label: 'Mixed-layer parcel', group: 'Tools', scope: 'tool', desktopOnly: false, handled: true },
    { id: 'sounding.parcel.mu', keys: ['3'], label: 'Most unstable parcel', group: 'Tools', scope: 'tool', desktopOnly: false, handled: true },
    { id: 'sounding.parcel.eff', keys: ['4'], label: 'Effective-layer parcel', group: 'Tools', scope: 'tool', desktopOnly: false, handled: true },
    { id: 'sounding.reset', keys: ['r'], label: 'Reset edits', group: 'Tools', scope: 'tool', desktopOnly: false, handled: true },
    ...SHORTCUTS.filter(def => ['timeline.play', 'timeline.back', 'timeline.forward', 'general.help', 'general.escape'].includes(def.id)),
];

/** The fields of a KeyboardEvent the guards read. */
interface KeyLike {
    key: string;
    repeat: boolean;
    isComposing: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
}

/** The subset of Element the guards read, so tests can pass plain objects. */
interface ElementLike {
    tagName: string;
    isContentEditable?: boolean;
    parentElement: ElementLike | null;
    getAttribute(name: string): string | null;
    hasAttribute(name: string): boolean;
}

const asElement = (target: EventTarget | null): ElementLike | null => {
    const element = target as unknown as ElementLike | null;
    return element && typeof element.tagName === 'string' ? element : null;
};

const TEXT_ENTRY_TAGS = ['INPUT', 'TEXTAREA', 'SELECT'];
const INTERACTIVE_TAGS = ['BUTTON', 'A', 'SUMMARY', 'SELECT', 'INPUT', 'TEXTAREA'];
const INTERACTIVE_ROLES = ['button', 'checkbox', 'switch', 'menuitem', 'menuitemradio', 'radio', 'option', 'tab', 'slider'];

/** Typing: a text field or contenteditable has the focus, so letters belong to it. */
export function isTextEntry(target: EventTarget | null): boolean {
    const element = asElement(target);
    return !!element && (element.isContentEditable === true || TEXT_ENTRY_TAGS.includes(element.tagName));
}

/**
 * A focused control that Space or Enter would activate. The timeline's own slider is the exception:
 * it is focusable for arrow keys, and Space there should still play.
 */
export function isInteractive(target: EventTarget | null): boolean {
    const element = asElement(target);
    if (!element) return false;
    if (INTERACTIVE_TAGS.includes(element.tagName)) return true;
    const role = element.getAttribute('role');
    if (role === 'slider') return element.getAttribute('aria-label') !== 'Map time';
    return role !== null && INTERACTIVE_ROLES.includes(role);
}

/** Inside an open dialog element or any element with the dialog role, including the element itself. */
export function inDialog(target: EventTarget | null): boolean {
    for (let element = asElement(target); element; element = element.parentElement) {
        if (element.tagName === 'DIALOG' && element.hasAttribute('open')) return true;
        if (element.getAttribute('role') === 'dialog') return true;
    }
    return false;
}

const keyMatches = (keys: string[], key: string): boolean => keys.some(bound =>
    bound.length === 1 && key.length === 1 ? bound.toLowerCase() === key.toLowerCase() : bound === key);

/** The binding a key press means, or null. Ctrl, Meta and Alt are never part of a binding. */
export function bindingFor(event: KeyLike, defs: ShortcutDef[] = SHORTCUTS): ShortcutDef | null {
    if (event.ctrlKey || event.metaKey || event.altKey) return null;
    return defs.find(def => keyMatches(def.keys, event.key)) ?? null;
}

/** Whether a matched binding may act on this keydown, given where focus is. */
export function mayRun(def: ShortcutDef, event: KeyLike, target: EventTarget | null): boolean {
    if (event.isComposing) return false;
    if (event.repeat && !def.allowRepeat) return false;
    if (isTextEntry(target)) return false;
    if (!def.allowInDialog && inDialog(target)) return false;
    if (def.skipWhenInteractive && isInteractive(target)) return false;
    return true;
}
