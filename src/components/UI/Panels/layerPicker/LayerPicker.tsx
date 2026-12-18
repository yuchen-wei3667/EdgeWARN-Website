'use client';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { Search, X } from 'lucide-react';
import type { LayerState } from '@/types';
import type { LayerStateManager } from '@/types/layers';
import { LAYER_SEARCH_ID } from '@/components/Map/ui/floating';
import { goesLoadStore } from '@/components/Map/layers/goes/goesLoadStore';
import { GOES_PRODUCTS, isGoesCompositeId } from '@edgewarn/web-utils/goes';
import { isMrmsProduct } from '@/components/Map/layers/mrms/mrmsSource';
import { buildLayerFamilies, type LayerFamily, type LayerItem, type LayerProduct } from './buildLayerFamilies';
import { buildLayerSearchIndex, searchLayerSections, unsearchedSections } from './layerSearch';
import { countActiveLayers, familyBinding, toggleBinding, type LayerBindingInput } from './layerBindings';
import type { FamilyMemory } from './useFamilyMemory';
import { FamilyExtras, TOGGLE_EXTRAS, ToggleExtras } from './LayerExtras';
import { LayerFamilyRow } from './LayerFamilyRow';
import { LayerToggleRow } from './LayerToggleRow';
import styles from './layerPicker.module.css';
import { prefersReducedMotion } from '@/utils/helpers/dom';

export const isGoesLayerId = (product: string): boolean => (GOES_PRODUCTS as readonly string[]).includes(product) || isGoesCompositeId(product);

interface LayerPickerProps {
    layerState: LayerStateManager;
    products: string[];
    activeLayers: Record<string, LayerState>;
    onLayerToggle: (product: string) => void;
    onOpacityChange: (product: string, opacity: number) => void;
    nwsAlertsLoading?: boolean;
    memory: FamilyMemory;
    /** Opens the Models window, where model fields now live. */
    onOpenModels?: () => void;
    /** 'raster' lists only the MRMS and GOES families (the split view's right map). Defaults to every layer. */
    scope?: 'all' | 'raster';
    /** Products this picker may not choose, and why (they show on the other side of the split). */
    unavailable?: { ids: ReadonlySet<string>; reason: string };
    /** The search box id; only the Map layers window uses the one `/` focuses. */
    searchId?: string;
    /** Archive mode: live-only rows are disabled and say why. */
    archive?: boolean;
    /** The map runs without EdgeWARN Core: the rows that need it are disabled and say why. */
    coreOff?: boolean;
}

const RASTER_SOURCES = new Set(['mrms', 'goes']);

/** Pixels the pointer must travel before a press on a tab counts as a drag, not a click. */
const DRAG_THRESHOLD = 4;

/** Lets a mouse scroll a horizontal strip: the wheel moves it sideways, and a press-and-drag pans it. */
function useMouseScrollX(ref: { current: HTMLDivElement | null }, active: boolean): void {
    useEffect(() => {
        const strip = ref.current;
        if (!strip || !active) return;

        const onWheel = (event: WheelEvent) => {
            if (strip.scrollWidth <= strip.clientWidth || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
            event.preventDefault();
            strip.scrollLeft += event.deltaY;
        };

        let startX = 0;
        let startLeft = 0;
        let pressed = false;
        let dragged = false;
        const onDown = (event: PointerEvent) => {
            if (event.pointerType !== 'mouse' || event.button !== 0) return;
            pressed = true;
            dragged = false;
            startX = event.clientX;
            startLeft = strip.scrollLeft;
        };
        const onMove = (event: PointerEvent) => {
            if (!pressed) return;
            const dx = event.clientX - startX;
            if (!dragged && Math.abs(dx) < DRAG_THRESHOLD) return;
            dragged = true;
            strip.scrollLeft = startLeft - dx;
        };
        const onUp = () => { pressed = false; };
        // A drag ends over a tab; swallow that click so the drag does not also pick it.
        const onClick = (event: MouseEvent) => {
            if (!dragged) return;
            dragged = false;
            event.preventDefault();
            event.stopPropagation();
        };

        strip.addEventListener('wheel', onWheel, { passive: false });
        strip.addEventListener('pointerdown', onDown);
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        strip.addEventListener('click', onClick, true);
        return () => {
            strip.removeEventListener('wheel', onWheel);
            strip.removeEventListener('pointerdown', onDown);
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            strip.removeEventListener('click', onClick, true);
        };
    }, [ref, active]);
}

/**
 * A row per family of single-choice products (one click swaps the product) and a switch per independent
 * layer. Search and a horizontally scrolling tab per category sit at the top; the selected category's
 * layers fill the space below (a search lists matches from every category). The count and "Clear all"
 * sit at the bottom.
 */
export default function LayerPicker({
    layerState, products, activeLayers, onLayerToggle, onOpacityChange, nwsAlertsLoading, memory, onOpenModels,
    scope = 'all', unavailable, searchId = LAYER_SEARCH_ID, archive = false, coreOff = false,
}: LayerPickerProps) {
    const [query, setQuery] = useState('');
    const [picked, setPicked] = useState<string | null>(null);
    const tabRefs = useRef(new Map<string, HTMLButtonElement>());
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const tabsRef = useRef<HTMLDivElement | null>(null);
    const goesLoad = useSyncExternalStore(goesLoadStore.subscribe, goesLoadStore.getSnapshot, goesLoadStore.getSnapshot);
    const goesBusy = goesLoad.phase !== 'idle' && goesLoad.phase !== 'ready' && goesLoad.phase !== 'error' ? goesLoad.product : null;

    const sections = useMemo(() => {
        const all = buildLayerFamilies({ products, isMrmsProduct, isGoesProduct: isGoesLayerId });
        if (scope === 'all') return all;
        return all
            .map((section) => ({ ...section, families: section.families.filter((family) => RASTER_SOURCES.has(family.source)), singles: [] }))
            .filter((section) => section.families.length > 0);
    }, [products, scope]);
    const input: LayerBindingInput = { layerState, activeLayers, onLayerToggle, onOpacityChange, radarSource: layerState.radarSource, archive, coreOff };

    const searchIndex = useMemo(() => buildLayerSearchIndex(sections), [sections]);
    const shown = useMemo(
        () => searchLayerSections(sections, searchIndex, query) ?? unsearchedSections(sections),
        [sections, searchIndex, query],
    );

    // Keep each family's last product, whoever changed it (this list, a URL, Clear all).
    const { remember } = memory;
    const activeKey = JSON.stringify(
        sections.flatMap((section) => section.families.map((family) => [family.id, familyBinding(family, input).activeId])),
    );
    useEffect(() => {
        for (const [familyId, productId] of JSON.parse(activeKey) as Array<[string, string | null]>) {
            if (productId) remember(familyId, productId);
        }
    }, [activeKey, remember]);

    const total = countActiveLayers(input, isGoesLayerId);

    const clearAll = () => {
        layerState.clearAll();
        for (const [id, layer] of Object.entries(activeLayers)) if (layer.visible && !isGoesLayerId(id)) onLayerToggle(id);
    };

    const renderFamily = ({ family, chips }: { family: LayerFamily; chips: LayerProduct[] }) => {
        const binding = familyBinding(family, input);
        return (
            <LayerFamilyRow
                key={family.id}
                family={family}
                products={chips}
                activeId={binding.activeId}
                lastId={memory.last[family.id] ?? null}
                loading={binding.activeId !== null && binding.activeId === goesBusy}
                onSelect={binding.select}
                onClear={binding.clear}
                opacity={binding.opacity}
                disabledReason={binding.disabledReason}
                unavailable={unavailable}
                searching={searching}
                extras={binding.activeId ? <FamilyExtras source={family.source} activeId={binding.activeId} layerState={layerState} /> : undefined}
            />
        );
    };

    const renderSingle = (item: LayerItem) => {
        const binding = toggleBinding(item, input);
        return (
            <LayerToggleRow
                key={item.id}
                label={item.label}
                on={binding.on}
                loading={item.id === 'nws_alerts' && !!nwsAlertsLoading}
                onToggle={binding.toggle}
                opacity={binding.opacity}
                disabledReason={binding.disabledReason}
                extras={TOGGLE_EXTRAS.has(item.id) ? <ToggleExtras id={item.id} layerState={layerState} /> : undefined}
            />
        );
    };

    type Section = (typeof shown)[number];
    const renderRows = (section: Section) => section.ranked ? (
        <>{section.ranked.map((entry) => ('family' in entry ? renderFamily(entry) : renderSingle(entry)))}</>
    ) : (
        <>
            {section.rows.map(renderFamily)}
            {section.singles.map(renderSingle)}
        </>
    );

    const onCountOf = (section: (typeof sections)[number]) => section.families.filter((family) => familyBinding(family, input).activeId !== null).length
        + section.singles.filter((item) => toggleBinding(item, input).on).length;

    const searching = query.trim().length > 0;
    useMouseScrollX(tabsRef, !searching);
    const current = sections.find((section) => section.category === picked) ?? sections[0];
    const currentShown = shown.find((section) => section.category === current?.category);

    const pick = (category: string) => {
        setPicked(category);
        scrollRef.current?.scrollTo({ top: 0 });
        tabRefs.current.get(category)?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    };

    /** Arrow keys, Home and End move between the tabs, as a tab list does. */
    const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const index = sections.findIndex((section) => section.category === current?.category);
        const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? sections.length - 1 : index + step;
        if (next === index || next < 0 || next >= sections.length || (!step && event.key !== 'Home' && event.key !== 'End')) return;
        event.preventDefault();
        pick(sections[next].category);
        tabRefs.current.get(sections[next].category)?.focus();
    };

    return (
        <div className={styles.picker}>
            <div className={styles.top}>
                <label className={styles.search} data-tour="layers-search">
                    <Search size={14} aria-hidden="true" />
                    <input
                        id={searchId}
                        type="text"
                        value={query}
                        placeholder="Search layers"
                        aria-label="Search layers"
                        autoComplete="off"
                        spellCheck={false}
                        onChange={(event) => setQuery(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === 'Escape' && query) {
                                event.preventDefault();
                                event.stopPropagation();
                                setQuery('');
                            }
                        }}
                    />
                    {query ? (
                        <button type="button" className={styles.clearSearch} aria-label="Clear search" onClick={() => setQuery('')}>
                            <X size={14} aria-hidden="true" />
                        </button>
                    ) : (
                        <kbd aria-hidden="true">/</kbd>
                    )}
                </label>
                {!searching && (
                    <div ref={tabsRef} className={styles.tabs} role="tablist" aria-label="Layer categories" data-tour="layers-category" onKeyDown={onTabKeyDown}>
                        {sections.map((section) => {
                            const selected = section.category === current?.category;
                            const onCount = onCountOf(section);
                            return (
                                <button
                                    key={section.category}
                                    ref={(node) => { if (node) tabRefs.current.set(section.category, node); else tabRefs.current.delete(section.category); }}
                                    type="button"
                                    role="tab"
                                    id={`ew-layer-tab-${section.category}`}
                                    className={styles.tab}
                                    aria-selected={selected}
                                    aria-controls="ew-layer-panel"
                                    tabIndex={selected ? 0 : -1}
                                    onClick={() => pick(section.category)}
                                >
                                    {section.label}
                                    {onCount > 0 && <span className={styles.tabCount} aria-label={`${onCount} on`}>{onCount}</span>}
                                </button>
                            );
                        })}
                    </div>
                )}
            </div>

            <div ref={scrollRef} className={styles.scroll}>
                {shown.length === 0 ? (
                    <p className={styles.empty} role="status">No layer matches &ldquo;{query.trim()}&rdquo;. Try a product code like MESH or C13, or var: and a variable, like var:hail.</p>
                ) : searching ? shown.map((section) => (
                    <section key={section.category} aria-labelledby={`ew-layer-cat-${section.category}`}>
                        <h3 id={`ew-layer-cat-${section.category}`} className={styles.category}>{section.label}</h3>
                        {renderRows(section)}
                    </section>
                )) : current && (
                    <div key={current.category} id="ew-layer-panel" role="tabpanel" aria-labelledby={`ew-layer-tab-${current.category}`} className={styles.panel}>
                        {currentShown && renderRows(currentShown)}
                    </div>
                )}
                {onOpenModels && !searching && (
                    <p className={styles.modelsNote}>
                        {archive ? 'Model fields are live only. Press LIVE to use them.' : (
                            <>Model fields have their own window.{' '}
                                <button type="button" className={styles.linkButton} onClick={onOpenModels}>Open Models (H)</button></>
                        )}
                    </p>
                )}
            </div>

            {scope === 'all' && (
                <div className={styles.footer}>
                    <span role="status">{total} {total === 1 ? 'layer' : 'layers'} on</span>
                    <button type="button" className={styles.linkButton} onClick={clearAll} disabled={total === 0}>Clear all</button>
                </div>
            )}
        </div>
    );
}
