import { createScene } from './lifecycle';
import { mountDepth } from './depth';
import { mountHero } from './hero';
import { mountMinutes } from './minutes';
import { mountReveal } from './reveal';
import { mountToolkit } from './toolkit';
import { mountTrust } from './trust';

/**
 * The landing page's scenes, first written in the approved artifact "EdgeWARN Landing Mockup"
 * (https://claude.ai/artifact/HYKssZWPt7Y3X1s5JL8zS4). Each section owns the DOM inside its containers in LandingPage.tsx
 * (React renders them once and never again). Canvas text uses the page's self-hosted Sora through the root's font family.
 *
 * Starts every scene inside `root` and returns the teardown: listeners, observers, timers, animation loops and the GPU
 * context all stop when the page unmounts, and async loads that finish after that are ignored.
 */
export function mountLanding(root: HTMLElement): () => void {
    const { scene, teardown } = createScene(root);
    void mountTrust(scene);
    mountDepth(scene);
    mountMinutes(scene);
    mountHero(scene);
    mountToolkit(scene);
    mountReveal(scene);
    return teardown;
}
