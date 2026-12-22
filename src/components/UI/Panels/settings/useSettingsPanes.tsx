'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Check, ChevronLeft, ChevronRight, RotateCcw, Search, X } from 'lucide-react';
import { resetSettings, useSettings } from '@/hooks/useSettings';
import { useColorTableSettings } from '@/components/Map/hooks/useColorTables';
import { project, rubber, spring, type SpringHandle } from './springs';
import { changedCount, groupHits, searchSettings, searchTerms, sectionKeys } from './settingsModel';
import type { SettingsCatalog, SummaryContext } from './settingsCatalog';
import { SettingRowView, type PageEnv, type RowContext } from './SettingsRows';
import styles from './settings.module.css';

/** Pane push and pop, in seconds. */
const PANE_RESPONSE = 0.34;
/** The edge a back swipe starts from, in CSS px. */
const EDGE_PX = 24;
/** Movement before a drag commits to a direction. */
const SLOP_PX = 10;
/** How far the pane below slides left while one is on top of it, in percent. */
const UNDER_SHIFT = 30;
const SAVED_MS = 1600;

/** `root` is the section list; every other pane is a section's or a page's id. */
type PaneKey = string;

interface Options<E extends PageEnv> {
    catalog: SettingsCatalog<E>;
    env: E;
    phone: boolean;
    /** False once the window has gone, so a change made elsewhere does not say "Saved" here. */
    live?: boolean;
    /** Shows the `/` hint: only where the key works wherever the focus is. */
    slashHint?: boolean;
    queueTour?: () => void;
    /** Escape with nothing left to step back from. */
    onEscape: () => void;
}

/**
 * The inside of every Settings surface: the search, the section list, the pages that push in from the right and the
 * footer. The surface around it (the map's modal, the phone sheet, the panel docked at the /models rail) renders
 * `body`, passes `onKeyDown` to its own element and calls `reset` when it closes.
 */
export function useSettingsPanes<E extends PageEnv>({ catalog, env, phone, live = true, slashHint = true, queueTour = () => {}, onEscape }: Options<E>): {
    body: ReactNode;
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
    reset: () => void;
} {
    const { settings } = useSettings();
    const colorTables = useColorTableSettings();
    const searchRef = useRef<HTMLInputElement>(null);
    const [stack, setStack] = useState<PaneKey[]>(['root']);
    const [query, setQuery] = useState('');
    const [savedFlash, setSavedFlash] = useState(false);
    const [cacheMb, setCacheMb] = useState<number | null>(null);
    const terms = useMemo(() => searchTerms(query), [query]);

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
        // The store changed, here or in another tab: the footer says so for a moment.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (live) saved();
    }, [settings, colorTables, live, saved]);
    useEffect(() => () => { if (savedTimer.current !== null) window.clearTimeout(savedTimer.current); }, []);

    /* ─── panes ─── */
    const paneEls = useRef(new Map<PaneKey, HTMLDivElement>());
    const progress = useRef(new Map<PaneKey, number>());
    const springs = useRef(new Map<PaneKey, SpringHandle>());
    const openers = useRef(new Map<PaneKey, HTMLElement>());
    const entering = useRef<PaneKey | null>(null);
    const stackRef = useRef(stack);
    // Before the entrance effect below, which places the pane under the new one.
    useLayoutEffect(() => { stackRef.current = stack; }, [stack]);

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
        // The pane below is inert until the pop has finished, and an inert element takes no focus.
        const below = paneEls.current.get(keys[keys.length - 2]);
        if (below) below.inert = false;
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

    /* ─── keys: / searches, ↓ moves into the results, Esc clears, steps back, then closes ─── */
    const onSearch = (value: string) => {
        setQuery(value);
        if (stackRef.current.length > 1) popAll();
    };
    const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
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
            onEscape();
            return;
        }
        if (event.target === input && (event.key === 'ArrowDown' || (event.key === 'Enter' && query))) {
            const first = paneEls.current.get('root')?.querySelector<HTMLElement>('button:not(:disabled), input');
            if (first) { event.preventDefault(); first.focus(); }
        }
    };

    /* ─── what the rows share ─── */
    const facts: SummaryContext<E> = {
        settings, env, cacheMb, customTables: Object.values(colorTables).filter((s) => s.table).length,
    };
    const ctx: RowContext<E> = {
        settings, env, phone, terms, saved, cacheMb, setCacheMb, queueTour,
        openPage: (page, opener) => push(page, opener),
        pageSummary: (page) => catalog.pageSummary?.(page, facts) ?? '',
    };
    const rowCtx: RowContext<E> = { ...ctx, terms: [] };

    const hits = useMemo(() => groupHits(searchSettings(terms, phone, catalog.index)), [terms, phone, catalog]);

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
                                {group.hits.map(({ item }) => <SettingRowView key={item.id} item={item} ctx={ctx} />)}
                            </div>
                        )) : <p className={styles.empty}>Nothing matches <b>{query.trim()}</b>. {catalog.searchHint}</p>}
                    </div>
                );
            }
            return (
                <div className={styles.scroll}>
                    <ul className={styles.nav}>
                        {catalog.sections.map((section) => {
                            const Icon = catalog.icons[section.id];
                            const changed = changedCount(section, settings);
                            return (
                                <li key={section.id}>
                                    <button type="button" className={styles.navRow} onClick={(event) => push(section.id, event.currentTarget)}>
                                        <span className={styles.navIcon}><Icon className={styles.icon} aria-hidden="true" /></span>
                                        <span>
                                            <span className={styles.navName}>{section.name}</span>
                                            <span className={styles.navSummary}>{catalog.summary(section.id, facts)}</span>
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
        const page = catalog.pages[key];
        if (page) {
            return (
                <>
                    {backBar(page.name)}
                    <div className={styles.scroll}>
                        {page.items.map((item) => <SettingRowView key={item.id} item={item} ctx={rowCtx} />)}
                    </div>
                </>
            );
        }
        const section = catalog.sections.find((candidate) => candidate.id === key)!;
        const changed = changedCount(section, settings);
        return (
            <>
                {backBar(section.name)}
                <div className={styles.scroll}>
                    {catalog.intro?.(section.id, settings)}
                    {section.items.map((item) => <SettingRowView key={item.id} item={item} ctx={rowCtx} />)}
                    {section.note && <p className={styles.note}>{section.note}</p>}
                    <div className={styles.reset}>
                        <button type="button" className={styles.button} disabled={!changed} onClick={() => resetSettings(sectionKeys(section))}>
                            <RotateCcw aria-hidden="true" />Reset {section.name.toLowerCase()}
                        </button>
                    </div>
                </div>
            </>
        );
    };

    const body = (
        <>
            <div className={styles.search}>
                <label className={styles.searchField}>
                    <Search className={styles.icon} aria-hidden="true" />
                    <input ref={searchRef} className={styles.searchInput} type="search" placeholder="Search settings" aria-label="Search settings" autoComplete="off"
                        value={query} onChange={(event) => onSearch(event.target.value)} />
                    {query
                        ? <button type="button" className={styles.clear} aria-label="Clear search" onClick={() => { onSearch(''); searchRef.current?.focus(); }}><X aria-hidden="true" /></button>
                        : slashHint && !phone && <kbd className={styles.kbd}>/</kbd>}
                </label>
            </div>
            <div className={styles.panes} onPointerDown={onPanesDown} onPointerMove={onPanesMove} onPointerUp={onPanesUp} onPointerCancel={onPanesUp}>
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
        </>
    );

    const reset = () => { setStack(['root']); setQuery(''); };
    return { body, onKeyDown, reset };
}
