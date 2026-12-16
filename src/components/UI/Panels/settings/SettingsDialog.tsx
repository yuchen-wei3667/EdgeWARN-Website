'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Bell, Check, ChevronLeft, ChevronRight, Database, Map as MapIcon, Palette, RotateCcw, Ruler, Search, X } from 'lucide-react';
import { resetSettings, updateSettings, useSettings, type AppSettings } from '@/hooks/useSettings';
import { useColorTableSettings } from '@/components/Map/hooks/useColorTables';
import { setModalOpen } from '@/components/Map/keyboard/modalState';
import { prefersReducedMotion } from '@/utils/helpers/dom';
import {
    formatClock, formatDistanceMeters, formatHailMm, formatHeightFeet, formatPrecipInches, formatPressureMb, formatTempC, formatWindKnots,
} from '@/utils/units/displayUnits';
import {
    PAGES, SECTIONS, UNIT_PRESETS, changedCount, groupHits, presetOf, searchSettings, searchTerms, sectionKeys, sectionOf, sectionSummary,
    type PageId, type SectionId, type UnitPreset,
} from './settingsModel';
import { SettingRowView, serverNameFor, type RowContext, type SettingsEnv } from './SettingsRows';
import styles from './settings.module.css';

export type { SettingsEnv } from './SettingsRows';

interface SettingsDialogProps {
    open: boolean;
    onClose: () => void;
    /** Phones: a sheet from the bottom with touch-sized rows; desktop: a modal over the dimmed map. */
    phone: boolean;
    env: SettingsEnv;
}

const SECTION_ICON: Record<SectionId, typeof MapIcon> = { map: MapIcon, alerts: Bell, units: Ruler, view: Palette, data: Database };

/* ─── springs: critically damped, started from the value on screen and the finger's velocity ─── */

/** Pane push and pop, in seconds. */
const PANE_RESPONSE = 0.34;
/** The phone sheet. */
const SHEET_RESPONSE = 0.38;
/** The edge a back swipe starts from, in CSS px. */
const EDGE_PX = 24;
/** Movement before a drag commits to a direction. */
const SLOP_PX = 10;
/** How far the pane below slides left while one is on top of it, in percent. */
const UNDER_SHIFT = 30;
const SAVED_MS = 1600;
const MODAL_IN: Keyframe[] = [
    { opacity: 0, transform: 'scale(0.96) translateY(0.5rem)', filter: 'blur(0.375rem)' },
    { opacity: 1, transform: 'none', filter: 'blur(0)' },
];
const MODAL_EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';

/** Scroll-like projection of where a flick would stop (Apple's deceleration of 0.998). */
const project = (velocity: number) => (velocity / 1000) * 0.998 / (1 - 0.998);
const rubber = (x: number, d: number, c = 0.55) => (x * d * c) / (d + c * Math.abs(x));

interface SpringHandle { raf: number }

/**
 * Runs `apply` from `from` to `to` on a critically damped spring of `response` seconds, starting at velocity `v0`
 * (units per second). Returns a handle to cancel. Under reduced motion it lands at once.
 */
function spring(from: number, to: number, v0: number, response: number, apply: (value: number) => void, done?: () => void, epsilon = 0.0015): SpringHandle {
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

type PaneKey = 'root' | SectionId | PageId;

/** The window's rows for each pane, shared with search results. */
function UnitsPreview({ settings }: { settings: AppSettings }) {
    // Sample readings in the units they arrive in, shown the way the map would show them, at the time the page opened.
    const [scannedMs] = useState(() => Date.now());
    return (
        <div className={styles.preview} aria-live="polite">
            <p><b>Cell 4821</b> {formatDistanceMeters(33_800, settings, 0)} away, moving NE at {formatWindKnots(26, settings)}, hail {formatHailMm(31.75, settings)}, tops {formatHeightFeet(42_000, settings)}</p>
            <p>KHPN {formatTempC(7.2, settings)}, {formatPressureMb(1017.3, settings)}, {formatPrecipInches(0.84, settings)} of rain. Scanned {formatClock(scannedMs, settings)}</p>
        </div>
    );
}

export function SettingsDialog({ open, onClose, phone, env }: SettingsDialogProps) {
    const { settings } = useSettings();
    const colorTables = useColorTableSettings();
    const dialogRef = useRef<HTMLDialogElement>(null);
    const windowRef = useRef<HTMLDivElement>(null);
    const panesRef = useRef<HTMLDivElement>(null);
    const searchRef = useRef<HTMLInputElement>(null);
    const [stack, setStack] = useState<PaneKey[]>(['root']);
    const [query, setQuery] = useState('');
    const [mounted, setMounted] = useState(open);
    const [savedFlash, setSavedFlash] = useState(false);
    const [cacheMb, setCacheMb] = useState<number | null>(null);
    const tourQueued = useRef(false);
    const terms = useMemo(() => searchTerms(query), [query]);

    // The window stays mounted through its exit, then unmounts.
    if (open && !mounted) setMounted(true);

    /* ─── "Saved" in the footer whenever a setting changes ─── */
    const savedTimer = useRef<number | null>(null);
    const saved = useCallback(() => {
        setSavedFlash(true);
        if (savedTimer.current !== null) window.clearTimeout(savedTimer.current);
        savedTimer.current = window.setTimeout(() => setSavedFlash(false), SAVED_MS);
    }, []);
    const lastSettings = useRef(settings);
    const lastTables = useRef(colorTables);
    useEffect(() => {
        if (lastSettings.current === settings && lastTables.current === colorTables) return;
        lastSettings.current = settings;
        lastTables.current = colorTables;
        if (mounted) saved();
    }, [settings, colorTables, mounted, saved]);
    useEffect(() => () => { if (savedTimer.current !== null) window.clearTimeout(savedTimer.current); }, []);

    /* ─── panes ─── */
    const paneEls = useRef(new Map<PaneKey, HTMLDivElement>());
    const progress = useRef(new Map<PaneKey, number>());
    const springs = useRef(new Map<PaneKey, SpringHandle>());
    const openers = useRef(new Map<PaneKey, HTMLElement>());
    const entering = useRef<PaneKey | null>(null);
    const stackRef = useRef(stack);
    stackRef.current = stack;

    const place = useCallback((key: PaneKey, p: number) => {
        progress.current.set(key, p);
        const el = paneEls.current.get(key);
        if (el) el.style.transform = p === 0 ? '' : `translateX(${p * 100}%)`;
        const keys = stackRef.current;
        const under = keys[keys.indexOf(key) - 1];
        const underEl = under ? paneEls.current.get(under) : null;
        if (underEl) underEl.style.transform = p >= 1 ? '' : `translateX(${-UNDER_SHIFT * (1 - Math.max(0, p))}%)`;
    }, []);

    const animatePane = useCallback((key: PaneKey, to: number, v0: number, done?: () => void) => {
        const running = springs.current.get(key);
        if (running) cancelAnimationFrame(running.raf);
        springs.current.set(key, spring(progress.current.get(key) ?? 1, to, v0, PANE_RESPONSE, (p) => place(key, p), done));
    }, [place]);

    const push = useCallback((key: PaneKey, opener: HTMLElement) => {
        openers.current.set(key, opener);
        progress.current.set(key, 1);
        entering.current = key;
        setStack((keys) => [...keys, key]);
    }, []);

    useLayoutEffect(() => {
        const key = entering.current;
        if (!key) return;
        entering.current = null;
        place(key, 1);
        animatePane(key, 0, 0);
        paneEls.current.get(key)?.querySelector<HTMLElement>('[data-back]')?.focus({ preventScroll: true });
    }, [stack, place, animatePane]);

    const pop = useCallback((v0 = 0) => {
        const keys = stackRef.current;
        if (keys.length < 2) return;
        const key = keys[keys.length - 1];
        animatePane(key, 1, v0, () => {
            setStack((current) => current.filter((k) => k !== key));
            progress.current.delete(key);
            const under = keys[keys.length - 2];
            const underEl = paneEls.current.get(under);
            if (underEl) underEl.style.transform = '';
        });
        const opener = openers.current.get(key);
        if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
    }, [animatePane]);

    const popAll = useCallback(() => {
        for (const handle of springs.current.values()) cancelAnimationFrame(handle.raf);
        springs.current.clear();
        progress.current.clear();
        const root = paneEls.current.get('root');
        if (root) root.style.transform = '';
        setStack(['root']);
    }, []);

    /* ─── edge swipe back: 1:1, then momentum decides ─── */
    const swipe = useRef<{ key: PaneKey; x0: number; p0: number; width: number; samples: Array<[number, number]>; id: number; live: boolean } | null>(null);
    const onPanesDown = (event: ReactPointerEvent<HTMLDivElement>) => {
        const keys = stackRef.current;
        if (keys.length < 2 || event.button > 0) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (event.clientX - rect.left > EDGE_PX) return;
        const key = keys[keys.length - 1];
        const running = springs.current.get(key);
        if (running) cancelAnimationFrame(running.raf);
        swipe.current = { key, x0: event.clientX, p0: progress.current.get(key) ?? 0, width: rect.width, samples: [[event.clientX, event.timeStamp]], id: event.pointerId, live: false };
    };
    const onPanesMove = (event: ReactPointerEvent<HTMLDivElement>) => {
        const g = swipe.current;
        if (!g || event.pointerId !== g.id) return;
        const dx = event.clientX - g.x0;
        if (!g.live) {
            if (Math.abs(dx) < SLOP_PX) return;
            g.live = true;
            event.currentTarget.setPointerCapture(event.pointerId);
        }
        g.samples.push([event.clientX, event.timeStamp]);
        if (g.samples.length > 5) g.samples.shift();
        let px = g.p0 * g.width + dx;
        if (px < 0) px = -rubber(-px, g.width);
        place(g.key, px / g.width);
    };
    const onPanesUp = () => {
        const g = swipe.current;
        swipe.current = null;
        if (!g || !g.live) return;
        const [a, b] = [g.samples[0], g.samples[g.samples.length - 1]];
        const velocity = ((b[0] - a[0]) / Math.max(1, b[1] - a[1])) * 1000;
        const end = (progress.current.get(g.key) ?? 0) * g.width + project(velocity);
        if (end > g.width * 0.5) pop(velocity / g.width);
        else animatePane(g.key, 0, velocity / g.width);
    };

    /* ─── open and close: materialize on desktop, a sheet on phones ─── */
    const sheetY = useRef(0);
    const sheetSpring = useRef<SpringHandle | null>(null);
    const modalAnimation = useRef<Animation | null>(null);
    const closing = useRef(false);
    /** The scrim fades with this; set on the element so the exit can start it before the parent hears of it. */
    const setShown = (on: boolean) => { if (dialogRef.current) dialogRef.current.dataset.open = String(on); };

    const placeSheet = (y: number) => {
        sheetY.current = y;
        if (windowRef.current) windowRef.current.style.transform = y ? `translateY(${y}px)` : '';
    };
    const runSheet = (to: number, v0: number, done?: () => void) => {
        if (sheetSpring.current) cancelAnimationFrame(sheetSpring.current.raf);
        const height = windowRef.current?.offsetHeight || 1;
        sheetSpring.current = spring(sheetY.current / height, to / height, v0 / height, SHEET_RESPONSE, (v) => placeSheet(v * height), done, 0.0005);
    };

    const finishClose = () => {
        closing.current = false;
        modalAnimation.current?.cancel();
        dialogRef.current?.close();
        setMounted(false);
        setStack(['root']);
        setQuery('');
        setModalOpen(false);
        if (tourQueued.current) {
            tourQueued.current = false;
            env.onReplayTour?.();
        }
    };

    /** The exit: the sheet falls along the bottom edge carrying the finger's velocity, the modal dissolves the way it came. */
    const runExit = (v0: number, after: () => void) => {
        closing.current = true;
        setShown(false);
        const win = windowRef.current;
        if (!win || prefersReducedMotion()) { after(); return; }
        if (phone) {
            const height = win.offsetHeight || 1;
            if (sheetSpring.current) cancelAnimationFrame(sheetSpring.current.raf);
            sheetSpring.current = spring(sheetY.current / height, 1.05, v0 / height, SHEET_RESPONSE, (v) => placeSheet(v * height), after, 0.0005);
            return;
        }
        modalAnimation.current?.cancel();
        const exit = win.animate([...MODAL_IN].reverse(), { duration: 200, easing: MODAL_EASE, fill: 'forwards' });
        modalAnimation.current = exit;
        exit.onfinish = after;
    };

    const requestClose = (v0 = 0) => {
        if (closing.current) return;
        runExit(v0, () => { finishClose(); onClose(); });
    };

    // The parent's `open` drives the dialog; closing from outside (the rail button) runs the same exit.
    useLayoutEffect(() => {
        const dialog = dialogRef.current;
        const win = windowRef.current;
        if (!mounted || !dialog || !win) return;
        if (open && !dialog.open) {
            dialog.showModal();
            setModalOpen(true);
            // The scrim's transition needs a frame at 0 first.
            requestAnimationFrame(() => setShown(true));
            if (!prefersReducedMotion()) {
                if (phone) {
                    placeSheet(win.offsetHeight * 1.05);
                    runSheet(0, 0);
                } else {
                    modalAnimation.current?.cancel();
                    modalAnimation.current = win.animate(MODAL_IN, { duration: 280, easing: MODAL_EASE });
                }
            }
            dialog.querySelector<HTMLElement>('[data-close]')?.focus({ preventScroll: true });
        } else if (!open && dialog.open && !closing.current) {
            runExit(0, finishClose);
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- opens or closes on `open` only; a phone rotation mid-dialog must not replay the entrance.
    }, [open, mounted]);
    useEffect(() => () => setModalOpen(false), []);

    /* ─── phone sheet: drag the grabber or the title bar down to close ─── */
    const drag = useRef<{ y0: number; start: number; samples: Array<[number, number]>; id: number } | null>(null);
    const onSheetDown = (event: ReactPointerEvent<HTMLElement>) => {
        if (!phone || (event.target as Element).closest('button')) return;
        if (sheetSpring.current) cancelAnimationFrame(sheetSpring.current.raf);
        drag.current = { y0: event.clientY, start: sheetY.current, samples: [[event.clientY, event.timeStamp]], id: event.pointerId };
        event.currentTarget.setPointerCapture(event.pointerId);
    };
    const onSheetMove = (event: ReactPointerEvent<HTMLElement>) => {
        const g = drag.current;
        if (!g || event.pointerId !== g.id) return;
        g.samples.push([event.clientY, event.timeStamp]);
        if (g.samples.length > 5) g.samples.shift();
        let y = g.start + event.clientY - g.y0;
        if (y < 0) y = -rubber(-y, windowRef.current?.offsetHeight ?? 1);
        placeSheet(y);
    };
    const onSheetUp = () => {
        const g = drag.current;
        drag.current = null;
        if (!g) return;
        const [a, b] = [g.samples[0], g.samples[g.samples.length - 1]];
        const velocity = ((b[0] - a[0]) / Math.max(1, b[1] - a[1])) * 1000;
        if (sheetY.current + project(velocity) > (windowRef.current?.offsetHeight ?? 0) * 0.35) requestClose(velocity);
        else runSheet(0, velocity);
    };

    /* ─── keys: / searches, ↓ moves into the results, Esc clears, steps back, then closes ─── */
    const onSearch = (value: string) => {
        setQuery(value);
        if (stackRef.current.length > 1) popAll();
    };
    const onKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
        const input = searchRef.current;
        const inField = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement;
        if (event.key === '/' && !inField && !phone) {
            event.preventDefault();
            popAll();
            input?.focus();
            return;
        }
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            if (event.target === input && query) { onSearch(''); return; }
            if (stackRef.current.length > 1) { pop(); return; }
            requestClose();
            return;
        }
        if (event.target === input && (event.key === 'ArrowDown' || (event.key === 'Enter' && query))) {
            const first = paneEls.current.get('root')?.querySelector<HTMLElement>('button:not(:disabled), input');
            if (first) { event.preventDefault(); first.focus(); }
        }
    };

    /* ─── what the rows share ─── */
    const customTables = Object.values(colorTables).filter((s) => s.table).length;
    const facts = {
        placeName: env.location.manual ? env.location.name.split(',')[0] : null,
        customTables,
        serverName: serverNameFor(env.connection.apiUrl),
        cacheMb,
    };
    const tableCount = PAGES.pal.items.filter((i) => i.kind === 'colorTable').length;
    const summaries: Record<string, string> = {
        pal: customTables ? `${customTables} imported, ${Math.max(0, tableCount - customTables)} built in` : 'All built in',
        server: facts.serverName,
    };
    const ctx: RowContext = {
        settings, env, phone, terms, saved, cacheMb, setCacheMb,
        openPage: (page, opener) => push(page as PageId, opener),
        queueTour: () => { tourQueued.current = true; },
    };
    const rowCtx: RowContext = { ...ctx, terms: [] };

    const hits = useMemo(() => groupHits(searchSettings(terms, phone)), [terms, phone]);
    const preset = presetOf(settings);

    const backBar = (title: string) => (
        <div className={styles.bar}>
            <button type="button" className={styles.iconButton} data-back aria-label="Back" onClick={() => pop()}><ChevronLeft aria-hidden="true" /></button>
            <h3 className={styles.title}>{title}</h3>
        </div>
    );

    const paneContent = (key: PaneKey) => {
        if (key === 'root') {
            if (terms.length > 0) {
                return (
                    <div className={styles.scroll}>
                        {hits.length > 0 ? hits.map((group) => (
                            <div key={group.label}>
                                <div className={styles.group}>{group.label}</div>
                                {group.hits.map(({ item }) => <SettingRowView key={item.id} item={item} ctx={ctx} summaries={summaries} />)}
                            </div>
                        )) : <p className={styles.empty}>Nothing matches <b>{query.trim()}</b>. Try a unit, a layer or a sound.</p>}
                    </div>
                );
            }
            return (
                <div className={styles.scroll}>
                    <ul className={styles.nav}>
                        {SECTIONS.map((section) => {
                            const Icon = SECTION_ICON[section.id];
                            const changed = changedCount(section, settings);
                            return (
                                <li key={section.id}>
                                    <button type="button" className={styles.navRow} onClick={(event) => push(section.id, event.currentTarget)}>
                                        <span className={styles.navIcon}><Icon className={styles.icon} aria-hidden="true" /></span>
                                        <span>
                                            <span className={styles.navName}>{section.name}</span>
                                            <span className={styles.navSummary}>{sectionSummary(section.id, settings, facts)}</span>
                                        </span>
                                        <span className={styles.changed}>{changed ? `${changed} changed` : ''}</span>
                                        <ChevronRight className={`${styles.icon} ${styles.chevron}`} aria-hidden="true" />
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                </div>
            );
        }
        if (key === 'pal' || key === 'server') {
            const page = PAGES[key];
            return (
                <>
                    {backBar(page.name)}
                    <div className={styles.scroll}>
                        {page.items.map((item) => <SettingRowView key={item.id} item={item} ctx={rowCtx} summaries={summaries} />)}
                    </div>
                </>
            );
        }
        const section = sectionOf(key);
        const changed = changedCount(section, settings);
        return (
            <>
                {backBar(section.name)}
                <div className={styles.scroll}>
                    {section.id === 'units' && (
                        <>
                            <UnitsPreview settings={settings} />
                            <div className={styles.preset} role="group" aria-label="Unit presets">
                                {(Object.keys(UNIT_PRESETS) as UnitPreset[]).map((name) => (
                                    <button key={name} type="button" className={styles.button} aria-pressed={preset === name} onClick={() => updateSettings(UNIT_PRESETS[name])}>{name}</button>
                                ))}
                            </div>
                        </>
                    )}
                    {section.items.map((item) => <SettingRowView key={item.id} item={item} ctx={rowCtx} summaries={summaries} />)}
                    <div className={styles.reset}>
                        <button type="button" className={styles.button} disabled={!changed} onClick={() => resetSettings(sectionKeys(section))}>
                            <RotateCcw aria-hidden="true" />Reset {section.name.toLowerCase()}
                        </button>
                    </div>
                </div>
            </>
        );
    };

    if (!mounted) return null;

    return (
        <dialog
            ref={dialogRef}
            className={styles.root}
            data-phone={phone}
            aria-label="Settings"
            onKeyDown={onKeyDown}
            onCancel={(event) => { event.preventDefault(); requestClose(); }}
        >
            <div className={styles.scrim} onClick={() => requestClose()} aria-hidden="true" />
            <div ref={windowRef} className={styles.window}>
                {phone && <div className={styles.grabber} onPointerDown={onSheetDown} onPointerMove={onSheetMove} onPointerUp={onSheetUp} onPointerCancel={onSheetUp} aria-hidden="true" />}
                <div className={styles.bar} onPointerDown={onSheetDown} onPointerMove={onSheetMove} onPointerUp={onSheetUp} onPointerCancel={onSheetUp}>
                    <h2 className={styles.title}>Settings</h2>
                    <button type="button" className={styles.iconButton} data-close aria-label="Close settings" onClick={() => requestClose()}><X aria-hidden="true" /></button>
                </div>
                <div className={styles.search}>
                    <label className={styles.searchField}>
                        <Search className={styles.icon} aria-hidden="true" />
                        <input ref={searchRef} className={styles.searchInput} type="search" placeholder="Search settings" aria-label="Search settings" autoComplete="off"
                            value={query} onChange={(event) => onSearch(event.target.value)} />
                        {query
                            ? <button type="button" className={styles.clear} aria-label="Clear search" onClick={() => { onSearch(''); searchRef.current?.focus(); }}><X aria-hidden="true" /></button>
                            : !phone && <kbd className={styles.kbd}>/</kbd>}
                    </label>
                </div>
                <div ref={panesRef} className={styles.panes} onPointerDown={onPanesDown} onPointerMove={onPanesMove} onPointerUp={onPanesUp} onPointerCancel={onPanesUp}>
                    {stack.map((key, depth) => (
                        <div
                            key={key}
                            ref={(el) => { if (el) paneEls.current.set(key, el); else paneEls.current.delete(key); }}
                            className={styles.pane}
                            data-depth={depth}
                            data-top={depth === stack.length - 1}
                            inert={depth !== stack.length - 1}
                        >
                            {paneContent(key)}
                        </div>
                    ))}
                </div>
                <div className={styles.foot} role="status">
                    {savedFlash ? <><Check aria-hidden="true" />Saved</> : 'Saved on this device'}
                </div>
            </div>
        </dialog>
    );
}
