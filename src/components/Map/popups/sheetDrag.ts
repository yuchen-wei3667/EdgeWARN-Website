/**
 * The docked popup sheet's gesture: drag down to put it away, sideways to page. Motion starts from the
 * value on screen, keeps the release velocity and settles on a critically damped spring.
 */
import { prefersReducedMotion } from '@/utils/helpers/dom';
import { lockAxis } from '../ui/mobile/sheet';
import { projectMomentum, releaseVelocity, rubberband } from '../ui/mobile/timeline';

/** Seconds the spring takes to respond: the sheet, and a paged card. */
const SHEET_RESPONSE = 0.3;
const PAGE_RESPONSE = 0.34;
const DECELERATION = 0.998;
/** A sideways flick whose projected travel passes this (px) pages. */
const PAGE_TRAVEL_PX = 90;
/** Share of the sheet's height the projected drag has to pass to put it away. */
const DISMISS_SHARE = 0.5;
const SAMPLES = 5;

/** Critically damped spring from `from` to `to`, starting at `velocity` px/s. Returns a cancel. */
function springTo(from: number, to: number, velocity: number, response: number, frame: (value: number) => void, done?: () => void): () => void {
    if (prefersReducedMotion()) {
        frame(to);
        done?.();
        return () => {};
    }
    const omega = (2 * Math.PI) / response;
    const start = from - to;
    let began: number | null = null;
    let id = 0;
    const step = (time: number) => {
        began ??= time;
        const t = (time - began) / 1000;
        const offset = (start + (velocity + omega * start) * t) * Math.exp(-omega * t);
        frame(to + offset);
        if (Math.abs(offset) < 0.4 && t > 0.05) {
            frame(to);
            done?.();
        } else id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
}

/** Bring a freshly paged card in from the side it came from. */
export function springPageIn(card: HTMLElement, direction: number, velocity = 0): () => void {
    const from = direction * card.offsetWidth * 0.5;
    return springTo(from, 0, velocity, PAGE_RESPONSE, (x) => {
        card.style.transform = x ? `translateX(${x}px)` : '';
        card.style.opacity = x ? String(Math.min(1, 1 - Math.abs(x) / (Math.abs(from) * 1.6))) : '';
    });
}

interface SheetDragOptions {
    /** The sheet was flicked or dragged past half its height. */
    onDismiss: () => void;
    /** A sideways drag pages; absent when there is nothing to page through. */
    onPage?: () => ((direction: 1 | -1, velocity: number) => void) | undefined;
    /** The element that follows a sideways drag. */
    pageTarget?: () => HTMLElement | null;
}

/** Wire the gesture onto `sheet`. Returns the cleanup. */
export function attachSheetDrag(sheet: HTMLElement, { onDismiss, onPage, pageTarget }: SheetDragOptions): () => void {
    let offset = 0;
    let cancelSpring = () => {};
    let drag: { id: number; x: number; y: number; from: number; axis: 'x' | 'y' | null; xs: Array<{ at: number; t: number }>; ys: Array<{ at: number; t: number }> } | null = null;

    const setY = (y: number) => {
        offset = y;
        sheet.style.transform = y ? `translateY(${y}px)` : '';
    };
    const settle = (velocity: number) => { cancelSpring = springTo(offset, 0, velocity, SHEET_RESPONSE, setY); };

    const down = (event: PointerEvent) => {
        // A chart's plot reads values under the finger (popupSeries.ts) rather than moving the sheet.
        if (drag || event.button !== 0 || (event.target as HTMLElement).closest('button, a, input, [data-pop-scrub]')) return;
        // A scrolled sheet scrolls; only the grab strip moves it then.
        if (sheet.scrollTop > 0 && !(event.target as HTMLElement).closest('.ew-pop-dock__grab')) return;
        cancelSpring();
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY, from: offset, axis: null, xs: [], ys: [] };
    };
    const move = (event: PointerEvent) => {
        if (!drag || drag.id !== event.pointerId) return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (!drag.axis) {
            drag.axis = lockAxis(dx, dy);
            if (!drag.axis) return;
            sheet.setPointerCapture(event.pointerId);
        }
        drag.xs.push({ at: event.clientX, t: event.timeStamp });
        drag.ys.push({ at: event.clientY, t: event.timeStamp });
        if (drag.xs.length > SAMPLES) { drag.xs.shift(); drag.ys.shift(); }
        if (drag.axis === 'x') {
            const card = onPage?.() ? pageTarget?.() : null;
            if (card) card.style.transform = `translateX(${dx}px)`;
            return;
        }
        const y = drag.from + dy;
        setY(y < 0 ? -rubberband(-y, sheet.offsetHeight) : y);
    };
    const end = (event: PointerEvent) => {
        if (!drag || drag.id !== event.pointerId) return;
        const done = drag;
        drag = null;
        const cancelled = event.type === 'pointercancel';
        if (done.axis === 'x') {
            const page = onPage?.();
            const card = pageTarget?.();
            if (!page || !card) return;
            const dx = event.clientX - done.x;
            const velocity = releaseVelocity(done.xs, event.timeStamp);
            const travel = dx + projectMomentum(velocity, DECELERATION);
            if (!cancelled && Math.abs(travel) > PAGE_TRAVEL_PX) page(travel < 0 ? 1 : -1, velocity);
            else cancelSpring = springTo(dx, 0, velocity, PAGE_RESPONSE, (x) => { card.style.transform = x ? `translateX(${x}px)` : ''; });
            return;
        }
        if (done.axis !== 'y') {
            if (offset) settle(0);
            return;
        }
        const velocity = releaseVelocity(done.ys, event.timeStamp);
        if (!cancelled && offset + projectMomentum(velocity, DECELERATION) > sheet.offsetHeight * DISMISS_SHARE) {
            cancelSpring = springTo(offset, sheet.offsetHeight, velocity, SHEET_RESPONSE, setY, onDismiss);
        } else settle(velocity);
    };

    sheet.addEventListener('pointerdown', down);
    sheet.addEventListener('pointermove', move);
    sheet.addEventListener('pointerup', end);
    sheet.addEventListener('pointercancel', end);
    return () => {
        cancelSpring();
        sheet.removeEventListener('pointerdown', down);
        sheet.removeEventListener('pointermove', move);
        sheet.removeEventListener('pointerup', end);
        sheet.removeEventListener('pointercancel', end);
    };
}
