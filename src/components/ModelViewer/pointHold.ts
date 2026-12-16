/** Shared mouse/touch hold recognizer. Coordinates stay at the original press. */
export const POINT_HOLD_MS = 500;
const POINT_HOLD_TOLERANCE = 6;

interface HoldEvent { pointerId: number; button: number; clientX: number; clientY: number }
interface HoldClock {
    schedule(callback: () => void, ms: number): unknown;
    clear(handle: unknown): void;
}

export function pointHold(onHold: (x: number, y: number) => void, clock: HoldClock) {
    let press: HoldEvent | null = null;
    let timer: unknown = null;
    let suppress = false;
    const pointers = new Set<number>();
    const cancel = () => {
        if (timer !== null) clock.clear(timer);
        timer = null;
        press = null;
    };
    return {
        down(event: HoldEvent) {
            pointers.add(event.pointerId);
            cancel();
            suppress = false;
            if (pointers.size !== 1 || event.button !== 0) return;
            press = { ...event };
            timer = clock.schedule(() => {
                if (!press) return;
                const { clientX, clientY } = press;
                timer = null;
                press = null;
                suppress = true;
                onHold(clientX, clientY);
            }, POINT_HOLD_MS);
        },
        move(event: HoldEvent) {
            if (press && event.pointerId === press.pointerId && Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) > POINT_HOLD_TOLERANCE) cancel();
        },
        up(event: { pointerId: number }) { pointers.delete(event.pointerId); cancel(); },
        cancel,
        consumeClick() { const consumed = suppress; suppress = false; return consumed; },
        dispose() { cancel(); pointers.clear(); suppress = false; },
    };
}
