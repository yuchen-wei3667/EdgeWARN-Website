'use client';

import { useEffect, useMemo, useState, type CSSProperties, type MouseEvent } from 'react';
import { initialPick, type MapClickItem, type MapClickCategory } from '../utils/mapClickContent';
import type { ClickPopupAnchor } from '../utils/alertPopup';
import { getFeatureAlertCacheKey } from '@edgewarn/web-utils/alerts';
import { MapAlertClickPopup } from './MapAlertClickPopup';
import type { EdgeWARNAPI } from '@edgewarn/web-utils/net';
import { PopupFrame, PopupIcon } from '../popups/PopupFrame';
import { alertColor, alertUntil } from '../utils/alertFacts';
import { outlookDetailHtml, outlookSummary } from '../utils/outlookPopup';
import { getNumberProperty } from '../utils/stormCells';
import { getCellSeverityStyle } from '@/utils/helpers/styling';

const GROUPS: ReadonlyArray<{ category: MapClickCategory; label: string }> = [
    { category: 'alert', label: 'Alerts' },
    { category: 'cell', label: 'Storm cells' },
    { category: 'outlook', label: 'Outlooks' },
];

/** What a row of the list says about one thing under the tap. */
function row(item: MapClickItem): { title: string; subtitle: string | null; color: string; round?: boolean } {
    if (item.alert) return { title: item.title, subtitle: alertUntil(item.alert), color: alertColor(item.alert) };
    if (item.cell) {
        const probability = getNumberProperty(item.cell, 'ProbSevere', 'prob_severe');
        return {
            title: item.title,
            subtitle: probability === undefined ? item.subtitle ?? null : `${probability}% chance of severe`,
            color: getCellSeverityStyle(probability).color,
            round: true,
        };
    }
    const summary = outlookSummary(item);
    return { title: summary.title, subtitle: summary.source, color: summary.color };
}

export function MapClickContentPicker({ items, anchor, onClose, onSelectCell, apiRef, onSelectedAlertChange, onAlertHover, docked = false }: {
    onSelectedAlertChange?: (id: string | null) => void;
    onAlertHover?: (id: string | null) => void;
    items: MapClickItem[]; anchor: ClickPopupAnchor; onClose: () => void; onSelectCell: (item: MapClickItem) => void;
    apiRef: React.MutableRefObject<EdgeWARNAPI | null>;
    /** Phones: the popup sits along the bottom of the map instead of at the tapped point. */
    docked?: boolean;
}) {
    const first = useMemo(() => initialPick(items), [items]);
    // Cells use their established detail card rather than the generic
    // outlook-style details view below.
    const [selected, setSelected] = useState<MapClickItem | null>(first.selected);
    useEffect(() => {
        onSelectedAlertChange?.(selected?.alert ? getFeatureAlertCacheKey(selected.alert) : null);
        return () => onSelectedAlertChange?.(null);
    }, [selected, onSelectedAlertChange]);
    const alertItems = useMemo(() => items.filter(i => i.category === 'alert'), [items]);
    useEffect(() => { const listener = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', listener); return () => window.removeEventListener('keydown', listener); }, [onClose]);
    // A single MCD/MPD skips the list, so run its own detail action here
    // instead of rendering the generic outlook details card.
    useEffect(() => {
        if (!selected?.onSelect) return;
        selected.onSelect();
        onClose();
    }, [onClose, selected]);
    if (selected?.category === 'alert') {
        const alerts = alertItems.map(item => ({ feature: item.alert!, isCritical: false }));
        return <MapAlertClickPopup docked={docked} alerts={alerts} selectedIndex={Math.max(0, alertItems.indexOf(selected))} onSelectIndex={i => setSelected(alertItems[(i + alertItems.length) % alertItems.length])} onClose={onClose} anchor={anchor} apiRef={apiRef} onAlertHover={onAlertHover} />;
    }

    const pick = (item: MapClickItem) => {
        if (item.category === 'cell') { onSelectCell(item); onClose(); }
        else if (item.onSelect) { item.onSelect(); onClose(); }
        else setSelected(item);
    };

    if (selected) {
        // The details card is built as a string so its blocks match every other popup.
        const act = (event: MouseEvent) => {
            const target = (event.target as Element).closest<HTMLElement>('[data-pop-close], [data-pop-action]');
            if (target?.dataset.popAction === 'back') setSelected(null);
            else if (target) onClose();
        };
        const canGoBack = !(first.selected === selected && items.length === 1);
        return (
            <PopupFrame docked={docked} anchor={anchor} onDismiss={onClose} role="dialog" aria-label="Map content details">
                <div onClickCapture={act} dangerouslySetInnerHTML={{ __html: outlookDetailHtml(selected, canGoBack) }} />
            </PopupFrame>
        );
    }

    return (
        <PopupFrame docked={docked} anchor={anchor} onDismiss={onClose} role="dialog" aria-label="Map content chooser">
            <div className="ew-pop" data-size="mdw">
                <div className="ew-pop__head">
                    <div className="ew-pop__tx"><h2 className="ew-pop__title">{items.length} {items.length === 1 ? 'thing' : 'things'} here</h2></div>
                    <button type="button" className="ew-pop__x" aria-label="Close map content" onClick={onClose}><PopupIcon name="x" /></button>
                </div>
                <div className="ew-pop__scroll">
                    {GROUPS.map(({ category, label }) => {
                        const group = items.filter(item => item.category === category);
                        if (group.length === 0) return null;
                        return (
                            <div key={category}>
                                {!docked && <p className="ew-pop__group">{label}</p>}
                                <ul className="ew-pop__list">
                                    {group.map(item => {
                                        const { title, subtitle, color, round } = row(item);
                                        return (
                                            <li key={item.id}>
                                                <button type="button" onClick={() => pick(item)}>
                                                    <i className="ew-pop__swatch" data-shape={round ? 'round' : 'square'} style={{ '--pp-c': color } as CSSProperties} />
                                                    <span className="ew-pop__tx"><b>{title}</b>{subtitle && <small>{subtitle}</small>}</span>
                                                    <PopupIcon name="right" className="ew-pop__chev" />
                                                </button>
                                            </li>
                                        );
                                    })}
                                </ul>
                            </div>
                        );
                    })}
                </div>
            </div>
        </PopupFrame>
    );
}
