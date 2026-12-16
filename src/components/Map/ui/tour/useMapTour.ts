'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FloatingWindowsApi } from '../floating';
import { TOUR_STEPS, type TourStep, type TourTool } from './tourSteps';

const SEEN_KEY = 'ew-map-tour-done';
/** Let the map settle before the dimmer comes up. */
const START_DELAY_MS = 1200;
/** Opening a tool on its rail stop shows the window for a beat before the card moves on. */
const ADVANCE_DELAY_MS = 450;

const readSeen = (): boolean => {
    try { return window.localStorage.getItem(SEEN_KEY) === '1'; } catch { return true; }
};
const writeSeen = () => {
    try { window.localStorage.setItem(SEEN_KEY, '1'); } catch { /* storage unavailable */ }
};
/** A shared link (layers, a model, a station in the URL) opens as sent, with no tour over it. */
const hasDeepLink = (): boolean => window.location.search !== '';

interface Props {
    /** Desktop only, once the map is up. */
    enabled: boolean;
    windows: FloatingWindowsApi;
    splitOpen: boolean;
    toggleSplit: () => void;
}

export interface MapTour {
    step: TourStep | null;
    index: number;
    steps: readonly TourStep[];
    next: () => void;
    skip: () => void;
    /** Start again from the first stop, whether or not it has been seen (Settings, Help). */
    replay: () => void;
}

/**
 * The first-visit tour. It runs once per browser and walks the rail tools: on each tool's rail stop
 * the person opens the real window (click or shortcut), then the stops inside explain its selectors
 * and only need Next. Windows are closed on each rail stop and when the tour ends.
 */
export function useMapTour({ enabled, windows, splitOpen, toggleSplit }: Props): MapTour {
    const [phase, setPhase] = useState<'idle' | 'running' | 'done'>('idle');
    const [index, setIndex] = useState(0);
    const steps = TOUR_STEPS;
    const step = phase === 'running' ? steps[index] : null;

    const live = useRef({ windows, splitOpen, toggleSplit });
    useEffect(() => {
        live.current = { windows, splitOpen, toggleSplit };
    });
    const isToolOpen = (tool: TourTool): boolean => (tool === 'split' ? splitOpen : windows.isOpen(tool));
    const toolOpen = step ? isToolOpen(step.tool) : false;

    const closeAll = useCallback(() => {
        const { windows: api, splitOpen: split, toggleSplit: toggle } = live.current;
        api.close('layers');
        api.close('models');
        api.close('alerts');
        if (split) toggle();
    }, []);

    useEffect(() => {
        if (!enabled || phase !== 'idle') return;
        if (readSeen() || hasDeepLink()) {
            const done = window.setTimeout(() => setPhase('done'), 0);
            return () => window.clearTimeout(done);
        }
        const timer = window.setTimeout(() => setPhase('running'), START_DELAY_MS);
        return () => window.clearTimeout(timer);
    }, [enabled, phase]);

    const stepId = step?.id ?? null;
    const stepTool = step?.tool ?? null;
    const isRail = step ? step.part === null : false;

    // A rail stop starts from a clean map, so opening the tool is the person's own action.
    useEffect(() => {
        if (stepId && isRail) closeAll();
    }, [stepId, isRail, closeAll]);

    // The tool opened on its rail stop: show it for a beat, then explain what is inside.
    useEffect(() => {
        if (!stepId || !isRail || !toolOpen) return;
        const timer = window.setTimeout(() => setIndex((current) => current + 1), ADVANCE_DELAY_MS);
        return () => window.clearTimeout(timer);
    }, [stepId, isRail, toolOpen]);

    // Stops inside a window need it open; closing it by hand brings it back.
    useEffect(() => {
        if (!stepId || isRail || toolOpen || !stepTool) return;
        if (stepTool === 'split') live.current.toggleSplit();
        else live.current.windows.open(stepTool);
    }, [stepId, isRail, toolOpen, stepTool]);

    const finish = useCallback(() => {
        writeSeen();
        closeAll();
        setPhase('done');
        setIndex(0);
    }, [closeAll]);

    const next = useCallback(() => {
        if (index + 1 >= steps.length) finish();
        else setIndex(index + 1);
    }, [index, steps.length, finish]);

    // Esc ends the tour before the floating windows see it.
    useEffect(() => {
        if (phase !== 'running') return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            finish();
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [phase, finish]);

    const replay = useCallback(() => {
        if (!enabled) return;
        setIndex(0);
        setPhase('running');
    }, [enabled]);

    return { step, index, steps, next, skip: finish, replay };
}
