'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { placeCard, sameBox, type Box } from './tourGeometry';
import { progressWithinTool, toolPosition, TOUR_TOOLS } from './tourSteps';
import type { MapTour as MapTourState } from './useMapTour';
import styles from './MapTour.module.css';
import { rootFontSizePx } from '@/utils/helpers/dom';

interface Anchor {
    target: Box | null;
    /** The floating window that holds the target, when there is one. */
    host: Box | null;
    view: { w: number; h: number };
}

const boxOf = (rect: DOMRect): Box | null => (rect.width === 0 && rect.height === 0 ? null : { x: rect.left, y: rect.top, w: rect.width, h: rect.height });

/** Follows the anchor every frame, so a window that is still opening or a map that resizes keeps the spotlight on it. */
function useAnchor(selector: string | null): Anchor {
    const [anchor, setAnchor] = useState<Anchor>({ target: null, host: null, view: { w: 0, h: 0 } });
    useEffect(() => {
        if (!selector) return;
        let frame = 0;
        const tick = () => {
            const element = document.querySelector<HTMLElement>(selector);
            const target = element ? boxOf(element.getBoundingClientRect()) : null;
            const hostElement = element?.closest<HTMLElement>('[data-floating-window]');
            const host = hostElement ? boxOf(hostElement.getBoundingClientRect()) : null;
            const view = { w: window.innerWidth, h: window.innerHeight };
            setAnchor((previous) => (sameBox(previous.target, target) && sameBox(previous.host, host) && previous.view.w === view.w && previous.view.h === view.h ? previous : { target, host, view }));
            frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [selector]);
    return anchor;
}

const px = (value: number): string => `${value}px`;

/** The dimmer, spotlight and card of the first-visit tour. Renders nothing while the tour is not running. */
export function MapTour({ tour }: { tour: MapTourState }) {
    const { step, index, steps, next, skip } = tour;
    const anchor = useAnchor(step?.anchor ?? null);
    const layerRef = useRef<HTMLDivElement | null>(null);
    const cardRef = useRef<HTMLElement | null>(null);
    const nextRef = useRef<HTMLButtonElement | null>(null);
    // The key-press line is for a keyboard and mouse; a touch screen (a tablet on the desktop layout) is told to tap.
    const finePointer = useMediaQuery('(hover: hover) and (pointer: fine)');
    const [metrics, setMetrics] = useState({ card: { w: 0, h: 0 }, pad: 0, gap: 0, edge: 0 });

    // Card size and the spacing tokens, in pixels. The card resizes with its text.
    const stepId = step?.id ?? null;
    useEffect(() => {
        const layer = layerRef.current;
        const card = cardRef.current;
        if (!layer || !card) return;
        const read = () => {
            const computed = getComputedStyle(layer);
            const rem = rootFontSizePx();
            const token = (name: string): number => (parseFloat(computed.getPropertyValue(name)) || 0) * rem;
            setMetrics({ card: { w: card.offsetWidth, h: card.offsetHeight }, pad: token('--tour-pad'), gap: token('--tour-gap'), edge: token('--tour-edge') });
        };
        const observer = new ResizeObserver(read);
        observer.observe(card);
        return () => observer.disconnect();
    }, [stepId]);

    // Stops that only explain move focus to Next; rail stops leave it alone so the shortcut keys still work.
    const explaining = step ? step.part !== null : false;
    useEffect(() => {
        if (explaining) nextRef.current?.focus({ preventScroll: true });
    }, [stepId, explaining]);

    if (!step) return null;
    const info = TOUR_TOOLS[step.tool];
    const within = progressWithinTool(steps, index);
    const position = toolPosition(steps, index);
    const last = index === steps.length - 1;
    const { target } = anchor;
    const hole = target && { x: target.x - metrics.pad, y: target.y - metrics.pad, w: target.w + 2 * metrics.pad, h: target.h + 2 * metrics.pad };
    const placed = target && metrics.card.w > 0 ? placeCard({ target, host: anchor.host, view: anchor.view, card: metrics.card, gap: metrics.gap, edge: metrics.edge }) : null;

    const layerStyle = hole && {
        '--hole-x': px(hole.x), '--hole-y': px(hole.y), '--hole-w': px(hole.w), '--hole-h': px(hole.h),
    } as CSSProperties;
    const cardStyle = placed && { '--card-x': px(placed.x), '--card-y': px(placed.y), '--arrow-y': px(placed.arrowY) } as CSSProperties;

    return createPortal(
        <div ref={layerRef} className={styles.layer} style={layerStyle ?? undefined}>
            <div className={styles.guard} aria-hidden="true" />
            {hole && <div className={styles.spot} aria-hidden="true" />}
            <section
                ref={cardRef}
                className={styles.card}
                style={cardStyle ?? undefined}
                data-flip={placed?.flip ?? false}
                data-placed={placed !== null}
                aria-label="Map tour"
            >
                {placed && <i className={styles.arrow} aria-hidden="true" />}
                <div key={step.id} className={styles.text} aria-live="polite">
                    <div className={styles.bars} aria-hidden="true">
                        {Array.from({ length: position.tools }, (_, i) => <i key={i} className={styles.bar} data-on={i <= position.tool} />)}
                    </div>
                    {step.part !== null && <div className={styles.kicker}>{info.title}</div>}
                    <h3 className={styles.title}>
                        {step.title}
                        {step.part === null && <kbd className={styles.kbd}>{info.key}</kbd>}
                    </h3>
                    <p className={styles.body}>{step.body}</p>
                </div>
                <div className={styles.foot}>
                    <span className={styles.progress}>{within.at} of {within.of}</span>
                    {step.part === null ? (
                        finePointer
                            ? <span className={styles.hint}>Press <kbd className={styles.kbd}>{info.key}</kbd> or click it</span>
                            : <span className={styles.hint}>Tap it</span>
                    ) : (
                        <button ref={nextRef} type="button" className={styles.next} onClick={next}>{last ? 'Done' : 'Next'}</button>
                    )}
                </div>
                <button type="button" className={styles.skip} onClick={skip}>Skip tour</button>
            </section>
        </div>,
        document.body,
    );
}
