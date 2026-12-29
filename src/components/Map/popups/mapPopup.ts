/**
 * Where a popup built from popupHtml.ts goes: a MapLibre popup at its point on desktop, or a sheet
 * docked along the bottom on the compact (phone) map. Only one sheet is docked at a time.
 */
import type { Map as MapLibreMap, Popup as MapLibrePopup } from 'maplibre-gl';
import { prefersReducedMotion } from '@/utils/helpers/dom';
import { MAP_COMPACT_QUERY } from '../breakpoints';
import { attachSheetDrag } from './sheetDrag';

export interface MapPopupHandle {
    setHtml(html: string): void;
    remove(): void;
    isOpen(): boolean;
    /** Slide the map until the whole popup shows. For tall ones; a docked sheet always does. */
    keepInView(): void;
    readonly element: HTMLElement;
}

export interface MapPopupOptions {
    html: string;
    /** A `data-pop-action` control was used. */
    onAction?: (action: string, popup: MapPopupHandle) => void;
    /** A `data-pop-item` list row was used. */
    onPick?: (id: string, popup: MapPopupHandle) => void;
    onClose?: () => void;
    /** False when the map's own click handling decides what a tap on the map means. Default true. */
    closeOnMapClick?: boolean;
}

/** Room `keepInView` leaves around a popup (CSS px): the status pill sits at the top, the timeline at the bottom. */
const VIEW_ROOM = { top: 72, bottom: 72, side: 72 };
const VIEW_SLIDE_MS = 300;

function isCompactMap(): boolean {
    return typeof window !== 'undefined' && Boolean(window.matchMedia?.(MAP_COMPACT_QUERY).matches);
}

let docked: MapPopupHandle | null = null;

/** Every popup open now, so a click the map never sees can still close them. */
const openPopups = new Set<MapPopupHandle>();

export function closeOpenPopups(): void {
    for (const handle of [...openPopups]) handle.remove();
}

function wire(element: HTMLElement, options: MapPopupOptions, handle: () => MapPopupHandle): (event: Event) => void {
    const click = (event: Event) => {
        const target = (event.target as Element).closest<HTMLElement>('[data-pop-close], [data-pop-action], [data-pop-item]');
        if (!target) return;
        if (target.dataset.popClose !== undefined) handle().remove();
        else if (target.dataset.popAction !== undefined) options.onAction?.(target.dataset.popAction, handle());
        else if (target.dataset.popItem !== undefined) options.onPick?.(target.dataset.popItem, handle());
    };
    element.addEventListener('click', click);
    return click;
}

function onEscape(close: () => void): () => void {
    const key = (event: KeyboardEvent) => {
        // An open dialog (the discussion reader) takes its own Escape first.
        if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('.discussion-modal-overlay')) close();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
}

/** The phone sheet on its own, for popups that only exist on the compact map. */
export function openDockedPopup(map: MapLibreMap, options: MapPopupOptions): MapPopupHandle {
    docked?.remove();
    const element = document.createElement('div');
    element.className = 'ew-pop-dock';
    element.setAttribute('role', 'region');
    element.setAttribute('aria-label', 'Map details');
    const grab = document.createElement('div');
    grab.className = 'ew-pop-dock__grab';
    grab.setAttribute('aria-hidden', 'true');
    const body = document.createElement('div');
    body.innerHTML = options.html;
    element.append(grab, body);

    let open = true;
    const handle: MapPopupHandle = {
        element,
        setHtml: (html) => { body.innerHTML = html; },
        isOpen: () => open,
        keepInView: () => {},
        remove: () => {
            if (!open) return;
            open = false;
            stopDrag();
            stopEscape();
            map.off('click', handle.remove);
            element.remove();
            if (docked === handle) docked = null;
            openPopups.delete(handle);
            options.onClose?.();
        },
    };
    wire(element, options, () => handle);
    const stopDrag = attachSheetDrag(element, { onDismiss: () => handle.remove() });
    const stopEscape = onEscape(() => handle.remove());
    document.body.append(element);
    // The tap that opened the sheet is still being delivered; the next one on the map closes it.
    if (options.closeOnMapClick !== false) window.setTimeout(() => { if (open) map.on('click', handle.remove); }, 0);
    docked = handle;
    openPopups.add(handle);
    return handle;
}

export function openMapPopup(
    map: MapLibreMap,
    Popup: typeof import('maplibre-gl').Popup,
    lngLat: { lng: number; lat: number } | [number, number],
    options: MapPopupOptions,
): MapPopupHandle {
    if (isCompactMap()) return openDockedPopup(map, options);

    const element = document.createElement('div');
    element.innerHTML = options.html;
    const popup: MapLibrePopup = new Popup({ closeButton: false, maxWidth: 'none', className: 'ew-pop-host' });
    const handle: MapPopupHandle = {
        element,
        setHtml: (html) => { element.innerHTML = html; },
        isOpen: () => popup.isOpen(),
        keepInView: () => {
            // MapLibre picks the side a popup opens to from its size, so a popup that grew is placed again first.
            popup.setLngLat(popup.getLngLat());
            const box = element.getBoundingClientRect();
            const frame = map.getContainer().getBoundingClientRect();
            const slide = (start: number, end: number, low: number, high: number): number =>
                start < low ? start - low : end > high ? Math.min(end - high, start - low) : 0;
            const dx = slide(box.left, box.right, frame.left + VIEW_ROOM.side, frame.right - VIEW_ROOM.side);
            const dy = slide(box.top, box.bottom, frame.top + VIEW_ROOM.top, frame.bottom - VIEW_ROOM.bottom);
            if (dx !== 0 || dy !== 0) map.panBy([dx, dy], { duration: prefersReducedMotion() ? 0 : VIEW_SLIDE_MS });
        },
        remove: () => { popup.remove(); },
    };
    wire(element, options, () => handle);
    const stopEscape = onEscape(() => popup.remove());
    popup.on('close', () => {
        openPopups.delete(handle);
        stopEscape();
        options.onClose?.();
    });
    popup.setLngLat(lngLat);
    popup.setDOMContent(element);
    popup.addTo(map);
    openPopups.add(handle);
    return handle;
}
