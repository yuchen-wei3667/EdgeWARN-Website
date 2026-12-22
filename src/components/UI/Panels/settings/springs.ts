import { prefersReducedMotion } from '@/utils/helpers/dom';

/* ─── springs: critically damped, started from the value on screen and the finger's velocity ─── */

/** Scroll-like projection of where a flick would stop (Apple's deceleration of 0.998). */
export const project = (velocity: number) => (velocity / 1000) * 0.998 / (1 - 0.998);
export const rubber = (x: number, d: number, c = 0.55) => (x * d * c) / (d + c * Math.abs(x));

export interface SpringHandle { raf: number }

/**
 * Runs `apply` from `from` to `to` on a critically damped spring of `response` seconds, starting at velocity `v0`
 * (units per second). Returns a handle to cancel. Under reduced motion it lands at once.
 */
export function spring(from: number, to: number, v0: number, response: number, apply: (value: number) => void, done?: () => void, epsilon = 0.0015): SpringHandle {
    const handle = { raf: 0 };
    if (prefersReducedMotion()) {
        apply(to);
        done?.();
        return handle;
    }
    const w = (2 * Math.PI) / response;
    const x0 = from - to;
    let t0: number | null = null;
    const step = (ts: number) => {
        if (t0 === null) t0 = ts;
        const t = (ts - t0) / 1000;
        const x = (x0 + (v0 + w * x0) * t) * Math.exp(-w * t);
        apply(to + x);
        if (Math.abs(x) > epsilon || t < 0.05) handle.raf = requestAnimationFrame(step);
        else { apply(to); done?.(); }
    };
    handle.raf = requestAnimationFrame(step);
    return handle;
}
