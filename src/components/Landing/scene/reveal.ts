import type { Scene } from './lifecycle';
import { smoothstep, span } from './shared';

/**
 * Headings and blocks below the depth dial (which has its own intro) rise in with the scroll, 1:1 and reversible. "Free."
 * grows instead. Off with reduced motion.
 */
const TARGETS = [
    '#minutes .in > h2', '#minutes .lede', '#minutes .mins > *',
    '#toolkit .in > h2', '#toolkit .lede', '#toolkit .tk',
    '#trust .in > h2', '#trust .lede', '#trust .tmap > *',
    '#free .big', '#free .facts li', '#free .selfhost',
    '#open h2', '#open .lede', '#open .acts',
].join(',');
/** Share of the viewport the block's container scrolls up through while it arrives. */
const ARRIVE_SHARE = 0.3;
const RISE_REM = 2;
const GROW_FROM = 0.85;

export function mountReveal(scene: Scene): void {
    if (scene.reduce) return;
    const elements = scene.all(TARGETS);
    const update = () => {
        const viewport = window.innerHeight;
        // measured on the parent, which the element's own transform does not move
        const arrived = elements.map(el => smoothstep(span(0, ARRIVE_SHARE * viewport, viewport - (el.parentElement ?? el).getBoundingClientRect().top)));
        elements.forEach((el, i) => {
            const p = arrived[i], done = p === 1;
            el.style.opacity = done ? '' : p.toFixed(3);
            el.style.transform = done ? '' : el.matches('.big') ? `scale(${(GROW_FROM + (1 - GROW_FROM) * p).toFixed(4)})` : `translate3d(0,${((1 - p) * RISE_REM).toFixed(3)}rem,0)`;
        });
    };
    scene.onWindow('scroll', update, { passive: true });
    scene.onWindow('resize', update);
    // pins and late data change the page's height without a scroll
    scene.onResize(scene.root, update);
    scene.onDispose(() => elements.forEach(el => { el.style.opacity = el.style.transform = ''; }));
    update();
}
