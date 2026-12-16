/**
 * Everything a landing section needs from the page, scoped to one mount: element queries inside the landing root, and
 * listeners, animation frames, timers and observers that all stop when the page unmounts. Async loads check `alive()`
 * before touching the page, so a load that finishes after unmount does nothing.
 */
export interface Scene {
    root: HTMLElement;
    /** Aborts every listener added with `{ signal }`. */
    signal: AbortSignal;
    /** prefers-reduced-motion, read once at mount. */
    reduce: boolean;
    /** The page's font family (the self-hosted Sora from next/font), for canvas text. */
    font: string;
    /** Wide and tall enough for scroll-pinned sections. */
    pinQuery: MediaQueryList;
    /** Phones: stepped sections stack their text under a sticky panel (scroll.ts stackSteps); landing.css uses the same width. */
    stackQuery: MediaQueryList;
    alive(): boolean;
    one<T extends Element = HTMLElement>(selector: string): T;
    all<T extends Element = HTMLElement>(selector: string): T[];
    frame(callback: FrameRequestCallback): number;
    after(ms: number, callback: () => void): number;
    onWindow<K extends keyof WindowEventMap>(type: K, listener: (event: WindowEventMap[K]) => void, options?: AddEventListenerOptions): void;
    onResize(element: Element, callback: () => void): void;
    onIntersect(element: Element, callback: (entry: IntersectionObserverEntry, observer: IntersectionObserver) => void, options?: IntersectionObserverInit): void;
    onDispose(callback: () => void): void;
}

export function createScene(root: HTMLElement): { scene: Scene; teardown: () => void } {
    const controller = new AbortController();
    const observers: Array<ResizeObserver | IntersectionObserver> = [];
    const timers = new Set<number>();
    const disposers: Array<() => void> = [];
    let alive = true;

    const scene: Scene = {
        root,
        signal: controller.signal,
        reduce: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
        font: getComputedStyle(root).fontFamily,
        pinQuery: window.matchMedia('(min-width:901px) and (min-height:640px)'),
        stackQuery: window.matchMedia('(max-width:560px)'),
        alive: () => alive,
        one<T extends Element = HTMLElement>(selector: string): T {
            const element = root.querySelector<T>(selector);
            if (!element) throw new Error(`Landing page: no element for ${selector}`);
            return element;
        },
        all: <T extends Element = HTMLElement>(selector: string) => [...root.querySelectorAll<T>(selector)],
        frame: callback => (alive ? window.requestAnimationFrame(time => { if (alive) callback(time); }) : 0),
        after(ms, callback) {
            const id = window.setTimeout(() => {
                timers.delete(id);
                if (alive) callback();
            }, ms);
            timers.add(id);
            return id;
        },
        onWindow: (type, listener, options) => window.addEventListener(type, listener, { ...options, signal: controller.signal }),
        onResize(element, callback) {
            const observer = new ResizeObserver(() => callback());
            observer.observe(element);
            observers.push(observer);
        },
        onIntersect(element, callback, options) {
            const observer = new IntersectionObserver((entries, self) => callback(entries[0], self), options);
            observer.observe(element);
            observers.push(observer);
        },
        onDispose: callback => { disposers.push(callback); },
    };

    const teardown = () => {
        alive = false;
        controller.abort();
        observers.forEach(observer => observer.disconnect());
        timers.forEach(id => window.clearTimeout(id));
        timers.clear();
        root.querySelectorAll('video').forEach(video => video.pause());
        disposers.forEach(dispose => dispose());
    };
    return { scene, teardown };
}

/** A canvas's 2D context; every canvas on the page supports one. */
export function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Landing page: no 2D canvas context');
    return ctx;
}

/** Device pixels per CSS pixel for canvas backing stores, capped at 2. */
export const canvasRatio = () => Math.min(2, window.devicePixelRatio || 1);
