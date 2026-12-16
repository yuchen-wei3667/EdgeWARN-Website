import type { Scene } from './lifecycle';

/**
 * Scroll-pinned sections (depth dial, minutes, toolkit, trust strip): on a wide, tall screen the section is a tall track whose
 * content sticks to the viewport, and the scroll position inside the track is the playhead. Stepped sections read both the
 * step it is in and a continuous position between the steps.
 */
interface ScrollSteps {
    /** The section's page top and its scroll range (track height minus one viewport). */
    track(): { top: number; range: number };
    /** How far through the steps the scroll is, 0 to 1. */
    progress(): number;
    /** The step the scroll position is in. */
    at(): number;
    /** The continuous position: i in the middle of step i, held at the first and last step. */
    position(): number;
    /** Scrolls to a progress. */
    seek(progress: number): void;
    /** Scrolls to the middle of step i. */
    go(step: number): void;
    /** Jumps (no smooth scroll) to continuous position `position`, so a control dragged by hand moves the page 1:1. */
    follow(position: number): void;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** Progress through a track after `scrolled` of its `range`; `lead` is the share before the first step. */
export const scrollProgress = (scrolled: number, range: number, lead = 0) => clamp01((scrolled / range - lead) / (1 - lead));

export const stepAt = (progress: number, count: number) => Math.min(count - 1, Math.floor(progress * count));

export const stepPosition = (progress: number, count: number) => Math.min(count - 1, Math.max(0, progress * count - 0.5));

/** `lead`: the share of the track before the first step, an intro the steps do not use. */
export function scrollSteps(scene: Scene, section: HTMLElement, count: number, lead = 0): ScrollSteps {
    const track = () => ({ top: section.getBoundingClientRect().top + window.scrollY, range: Math.max(1, section.offsetHeight - window.innerHeight) });
    const progress = () => {
        const { top, range } = track();
        return scrollProgress(window.scrollY - top, range, lead);
    };
    const seek = (to: number, instant = false) => {
        const { top, range } = track();
        window.scrollTo({ top: top + range * (lead + (1 - lead) * to), behavior: instant || scene.reduce ? 'instant' : 'smooth' });
    };
    return {
        track,
        progress,
        at: () => stepAt(progress(), count),
        position: () => stepPosition(progress(), count),
        seek: to => seek(to),
        go: step => seek((step + 0.5) / count),
        follow: position => seek((position + 0.5) / count, true),
    };
}

/**
 * The phone form of a scrubbed section: `track` is a tall box and `stage` (position: sticky in landing.css) stays under the nav
 * while it scrolls, so the scroll through the track is the playhead, as a pinned section's is on desktop. Progress runs 0 to 1
 * from the moment the stage sticks until it lets go.
 */
export function stageTrack(scene: Scene, track: HTMLElement, stage: HTMLElement, count = 1) {
    const extent = () => ({
        top: track.getBoundingClientRect().top - (parseFloat(getComputedStyle(stage).top) || 0),
        range: Math.max(1, track.offsetHeight - stage.offsetHeight),
    });
    const progress = () => { const { top, range } = extent(); return clamp01(-top / range); };
    const seek = (to: number) => {
        const { top, range } = extent();
        window.scrollTo({ top: window.scrollY + top + to * range, behavior: scene.reduce ? 'instant' : 'smooth' });
    };
    return { progress, seek, at: () => stepAt(progress(), count), go: (step: number) => seek((step + 0.5) / count) };
}

/** Runs `callback` again once the page's fonts are ready (layout measured before then can be off). */
export function afterFonts(scene: Scene, callback: () => void): void {
    document.fonts?.ready.then(() => { if (scene.alive()) callback(); });
}

/**
 * Pins a section (adds .pinned) when the pin query allows and its `.in` content fits one viewport. `onChange(pinned)`
 * runs on every scroll while pinned, and after every re-check.
 */
export function pinSection(scene: Scene, section: HTMLElement, onChange: (pinned: boolean) => void): { pinned(): boolean; refresh(): void } {
    const inner = section.querySelector<HTMLElement>('.in');
    if (!inner) throw new Error('Landing page: a pinned section needs an .in wrapper');
    let pinned = false;

    const update = () => {
        section.classList.toggle('pinned', scene.pinQuery.matches && !scene.reduce);
        pinned = section.classList.contains('pinned');
        if (pinned) {
            const style = getComputedStyle(inner);
            const first = inner.firstElementChild as HTMLElement | null, last = inner.lastElementChild as HTMLElement | null;
            // layout offsets, not client rects: the scroll reveals move these children with transforms
            const contentHeight = first && last ? last.offsetTop + last.offsetHeight - first.offsetTop : 0;
            pinned = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + contentHeight <= window.innerHeight;
            section.classList.toggle('pinned', pinned);
        }
        onChange(pinned);
    };
    let frame = 0;
    const updateSoon = () => { if (!frame) frame = scene.frame(() => { frame = 0; update(); }); };

    scene.pinQuery.addEventListener('change', update, { signal: scene.signal });
    scene.onWindow('scroll', () => { if (pinned) onChange(true); }, { passive: true });
    scene.onWindow('resize', updateSoon);
    update();
    afterFonts(scene, update);
    return { pinned: () => pinned, refresh: () => onChange(pinned) };
}

/**
 * A pinned section with `count` steps: onStep(i) as the scroll moves through them, and onPosition with the continuous
 * position (null when not pinned). The returned pick(i) scrolls to step i while pinned, and otherwise calls onStep(i).
 */
export function pinSteps(scene: Scene, section: HTMLElement, count: number, onStep: (step: number) => void, onPosition: (position: number | null) => void, stack?: StackSteps): { pick(step: number): void } {
    const steps = scrollSteps(scene, section, count);
    const pin = pinSection(scene, section, pinned => {
        if (pinned) onStep(steps.at());
        onPosition(pinned ? steps.position() : null);
    });
    return { pick: step => (pin.pinned() ? steps.go(step) : stack?.active() ? stack.go(step) : onStep(step)) };
}

interface StackSteps {
    /** True while the phone layout is on (scene.stackQuery). */
    active(): boolean;
    /** Scrolls the text for `step` up to the reading line, so the panel and its words change together. */
    go(step: number): void;
}

/** Where the reading line sits in the room left under the stuck panel: a block is the current step once its top passes it. */
const READING_LINE = 0.3;
/** Space kept between the stuck panel and a block brought up by go() (px). */
const GO_GAP = 16;

/**
 * The phone form of a stepped section, where nothing pins: `stick` (a panel with position: sticky in landing.css) stays under
 * the nav while text `blocks` scroll beneath it, and block i is step i once its top crosses the reading line, so the panel
 * always shows what the text in view describes, as the pinned desktop layout does. Above the first block the step is
 * `before`, which may be a step with no block of its own (the trust strip's "Both"). onStep runs on every change.
 */
export function stackSteps(scene: Scene, stick: HTMLElement, blocks: HTMLElement[], onStep: (step: number) => void, { before = 0, dwell = false } = {}): StackSteps {
    const active = () => scene.stackQuery.matches;
    /** The panel's bottom edge once it has stuck, and the reading line under it, in viewport px. */
    const lines = () => {
        const stuck = parseFloat(getComputedStyle(stick).top) + stick.offsetHeight;
        return { stuck, line: stuck + READING_LINE * (window.innerHeight - stuck) };
    };
    let current: number | null = null;
    /* With `dwell`, a block whose words (its one child) fit the room under the panel pauses: .dwell (landing.css) gives it
       extra height and sticks the words GO_GAP under the stuck panel, where go() puts them too, so they stay still for a
       stretch of scrolling once fully in view. A block too tall for the room just scrolls, as freezing it would hide its end. */
    const placeDwell = () => {
        const { stuck } = lines(), room = window.innerHeight - stuck - 2 * GO_GAP;
        blocks.forEach(block => {
            const words = block.firstElementChild as HTMLElement | null;
            const on = dwell && active() && !!words && words.offsetHeight <= room;
            block.classList.toggle('dwell', on);
            block.style.setProperty('--step-top', `${stuck + GO_GAP}px`);
        });
    };
    const update = () => {
        if (!active()) { current = null; return; }
        const { line } = lines();
        let next = before;
        blocks.forEach((block, i) => { if (block.getBoundingClientRect().top <= line) next = i; });
        if (next === current) return;
        current = next;
        onStep(next);
    };
    const go = (step: number) => {
        const { stuck, line } = lines();
        const target = step < blocks.length
            ? blocks[step].getBoundingClientRect().top - stuck - GO_GAP
            : blocks[0].getBoundingClientRect().top - line - GO_GAP;   // `before`: the first block waits just under the line
        window.scrollTo({ top: window.scrollY + target, behavior: scene.reduce ? 'instant' : 'smooth' });
    };
    const remeasure = () => { placeDwell(); update(); };
    scene.onWindow('scroll', update, { passive: true });
    scene.onWindow('resize', remeasure);
    scene.stackQuery.addEventListener('change', remeasure, { signal: scene.signal });
    afterFonts(scene, remeasure);
    remeasure();
    return { active, go };
}
