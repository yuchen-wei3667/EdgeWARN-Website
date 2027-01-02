'use client';

import React from 'react';
import { createPortal } from 'react-dom';
import { MapToolbox, ToolboxContext } from './MapToolbox';
import { ariaKeyshortcuts, shortcutKeyLabel } from '@/components/Map/keyboard/shortcutOverlayModel';
import type { ShortcutId } from '@/components/Map/keyboard/shortcutRegistry';

type ToolLayout = 'rail' | 'chips';

/** Class names the phone chrome hands to the tools, so the tools stay free of its stylesheet. */
export interface ToolChipClasses {
    chips: string;
    chip: string;
    panel: string;
    field: string;
    fieldInput: string;
    error: string;
}

interface ToolLayoutValue {
    layout: ToolLayout;
    classes: ToolChipClasses | null;
    /** In chips layout, popups portal here (between the chips and the dock) so the scrolling row can't clip them. */
    panelSlot: HTMLElement | null;
    /** Shows a short instruction in the phone status line. */
    announceHint: (text: string) => void;
}

const noop = () => {};

export const ToolLayoutContext = React.createContext<ToolLayoutValue>({
    layout: 'rail',
    classes: null,
    panelSlot: null,
    announceHint: noop,
});

export function useToolLayout() {
    return React.useContext(ToolLayoutContext);
}

interface ToolButtonProps {
    icon: React.ReactNode;
    label: string;
    /** Visible name in chips layout. */
    shortLabel?: string;
    /** Instruction shown in the phone status line when the tool is switched on. */
    hint?: string;
    active?: boolean;
    /** Whether the button switches a mode on and off (exposed as aria-pressed). */
    toggle?: boolean;
    /** For buttons that open a panel instead of toggling. */
    expanded?: boolean;
    onClick: () => void;
    disabled?: boolean;
    /** The registry binding that runs this tool; its key cap shows in the strip's tooltip. */
    shortcut?: ShortcutId;
    /** Why the tool is unavailable. Shown in the tooltip, and read out with the name, while disabled. */
    disabledReason?: string;
    /** An amber dot on the button's corner: the tool is using a setting made by hand. Not drawn in chips layout. */
    badge?: boolean;
}

export function ToolButton({ icon, label, shortLabel, hint, active = false, toggle = true, expanded, onClick, disabled, shortcut, disabledReason, badge = false }: ToolButtonProps) {
    const { layout, classes, announceHint } = useToolLayout();
    const toolbox = React.useContext(ToolboxContext);
    const id = React.useId();
    const { upsert, remove } = toolbox ?? {};
    const panelOpen = expanded === true;
    const reason = disabled && disabledReason ? disabledReason : null;

    // On the desktop map the button is drawn into the toolbox's strip; the toolbox only needs to know it exists.
    React.useEffect(() => {
        upsert?.({ id, label, active: active || panelOpen, disabled: disabled === true, reason, key: shortcut ? shortcutKeyLabel(shortcut) : null });
    }, [upsert, id, label, active, panelOpen, disabled, reason, shortcut]);
    React.useEffect(() => () => remove?.(id), [remove, id]);

    const handleClick = () => {
        // The desktop strip keeps disabled buttons focusable, so their reason is reachable. A press does nothing.
        if (disabled) return;
        if (hint && toggle && !active) announceHint(hint);
        onClick();
    };

    const keyshortcuts = shortcut ? ariaKeyshortcuts(shortcut).join(' ') : undefined;
    const a11y = {
        'aria-label': reason ? `${label}, ${reason}` : label,
        'aria-pressed': toggle ? active : undefined,
        'aria-expanded': expanded,
        'aria-keyshortcuts': keyshortcuts,
        'aria-disabled': disabled || undefined,
        title: reason ? `${label} — ${reason}` : label,
    };

    if (layout === 'chips' && classes) {
        // Phones have no keyboard route to a disabled chip, so the native attribute stays there.
        return (
            <button type="button" onClick={handleClick} disabled={disabled} className={classes.chip} data-active={active} {...a11y}>
                {icon}
                <span aria-hidden="true">{shortLabel ?? label}</span>
            </button>
        );
    }

    const button = (
        <button
            type="button"
            onClick={handleClick}
            {...a11y}
            className={`
                ew-map-tool-button
                ${active ? 'ew-map-tool-button--active' : ''}
                ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
            `}
        >
            <span className="ew-map-tool-button__icon" aria-hidden="true">
                {icon}
            </span>
            {badge && <span className="ew-map-tool-button__badge" aria-hidden="true" />}
        </button>
    );

    if (toolbox) {
        const slot = toolbox.slots[id];
        return slot ? createPortal(button, slot) : null;
    }
    return button;
}

interface MapToolbarProps {
    children: React.ReactNode;
    layout?: ToolLayout;
}

export function MapToolbar({ children, layout = 'rail' }: MapToolbarProps) {
    const toolbarRef = React.useRef<HTMLDivElement>(null);
    const outer = useToolLayout();
    const value = React.useMemo(() => ({ ...outer, layout }), [outer, layout]);

    React.useEffect(() => {
        const element = toolbarRef.current;
        if (!element) return;
        // Prevent presses, drags, and scrolls from reaching the map canvas.
        // Note: 'click' is deliberately NOT stopped here so React onClick
        // handlers keep working; map-level click handlers ignore events
        // originating inside the toolbar via `.closest('.ew-map-toolbar')`.
        const stop = (event: Event) => event.stopPropagation();
        element.addEventListener('pointerdown', stop);
        element.addEventListener('mousedown', stop);
        element.addEventListener('dblclick', stop);
        element.addEventListener('wheel', stop, { passive: true });
        element.addEventListener('touchstart', stop, { passive: true });
        element.addEventListener('contextmenu', stop);
        return () => {
            element.removeEventListener('pointerdown', stop);
            element.removeEventListener('mousedown', stop);
            element.removeEventListener('dblclick', stop);
            element.removeEventListener('wheel', stop);
            element.removeEventListener('touchstart', stop);
            element.removeEventListener('contextmenu', stop);
        };
    }, []);

    if (layout === 'chips' && outer.classes) {
        return (
            <ToolLayoutContext.Provider value={value}>
                <div ref={toolbarRef} role="toolbar" aria-label="Map tools" className={outer.classes.chips}>
                    {children}
                </div>
            </ToolLayoutContext.Provider>
        );
    }

    return (
        <ToolLayoutContext.Provider value={value}>
            <div ref={toolbarRef} className="absolute right-4 bottom-4 z-[500] ew-map-toolbar">
                <MapToolbox>{children}</MapToolbox>
            </div>
        </ToolLayoutContext.Provider>
    );
}

