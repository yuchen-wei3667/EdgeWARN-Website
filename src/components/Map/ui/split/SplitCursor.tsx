'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Map as MapLibreMap, MapMouseEvent } from 'maplibre-gl';
import styles from './SplitView.module.css';

interface Point {
    lat: number;
    lng: number;
}

interface SplitCursorProps {
    /** The map this cursor is drawn on. */
    target: MapLibreMap | null;
    /** Maps whose pointer it follows: a crosshair marks a pointer on another map. */
    sources: ReadonlyArray<MapLibreMap | null>;
    /** This side's value at a point, as text, or null where it has none. */
    sample: (point: Point) => string | null;
}

interface CursorState {
    x: number;
    y: number;
    mirrored: boolean;
    text: string | null;
}

/** The linked cursor on one side of the split: the same spot as the pointer, and this side's value there. */
export function SplitCursor({ target, sources, sample }: SplitCursorProps) {
    const [cursor, setCursor] = useState<CursorState | null>(null);
    const sampleRef = useRef(sample);
    useEffect(() => { sampleRef.current = sample; }, [sample]);
    const [first = null, second = null] = sources;

    useEffect(() => {
        if (!target) return;
        const maps = [first, second].filter((map): map is MapLibreMap => map !== null);
        let frame = 0;
        let pending: { point: Point; mirrored: boolean } | null = null;
        const flush = () => {
            frame = 0;
            if (!pending) return;
            const { point, mirrored } = pending;
            try {
                const { x, y } = target.project([point.lng, point.lat]);
                setCursor({ x, y, mirrored, text: sampleRef.current(point) });
            } catch {
                setCursor(null);
            }
        };
        const handlers = maps.map((map) => {
            const move = (event: MapMouseEvent) => {
                pending = { point: { lat: event.lngLat.lat, lng: event.lngLat.lng }, mirrored: map !== target };
                if (!frame) frame = window.requestAnimationFrame(flush);
            };
            const out = () => {
                pending = null;
                if (frame) window.cancelAnimationFrame(frame);
                frame = 0;
                setCursor(null);
            };
            map.on('mousemove', move);
            map.on('mouseout', out);
            return { map, move, out };
        });
        return () => {
            if (frame) window.cancelAnimationFrame(frame);
            for (const { map, move, out } of handlers) {
                map.off('mousemove', move);
                map.off('mouseout', out);
            }
            setCursor(null);
        };
    }, [target, first, second]);

    if (!cursor || (!cursor.mirrored && !cursor.text)) return null;
    return (
        <div
            className={styles.cursor}
            aria-hidden="true"
            style={{ '--split-cursor-x': `${cursor.x}px`, '--split-cursor-y': `${cursor.y}px` } as CSSProperties}
        >
            {cursor.mirrored && <span className={styles.crosshair} />}
            {cursor.text && <span className={`${styles.reading} ${cursor.mirrored ? styles.readingMirrored : ''}`}>{cursor.text}</span>}
        </div>
    );
}
