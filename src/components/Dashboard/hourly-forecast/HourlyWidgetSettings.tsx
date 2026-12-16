'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical, Plus, SlidersHorizontal, X } from 'lucide-react';
import { addWidget, DEFAULT_WIDGETS, MAX_WIDGETS, moveWidget, removeWidget } from './preferences';
import { HOURLY_WIDGETS } from './widgets';
import { HOURLY_WIDGET_IDS, type HourlyWidgetId } from './types';
import { useBackToClose } from '../hooks/useBackToClose';
import home from '../home/home.module.css';

/** How many chosen columns a phone row shows (the rest show on wider screens). */
const PHONE_SHOWN = 2;

type Props = { widgets: HourlyWidgetId[]; available: Set<HourlyWidgetId>; loaded: boolean; storageFailed: boolean; commit: (widgets: HourlyWidgetId[]) => void; phone: boolean };

/**
 * "Columns": a bottom sheet on phones (rises from the bottom, leaves the same way), a centred dialog on desktop.
 * The title and close button stay put while the list scrolls; Back, Escape, X and the backdrop all close it.
 */
export function HourlyWidgetSettings({ widgets, available, loaded, storageFailed, commit, phone }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const displayedHeading = useRef<HTMLHeadingElement>(null);
  const [open, setOpen] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [preview, setPreview] = useState<HourlyWidgetId[] | null>(null);
  const dragged = useRef<HourlyWidgetId | null>(null);
  const backdropStart = useRef(false);
  const shown = preview ?? widgets;

  const close = useCallback(() => {
    dragged.current = null;
    setPreview(null);
    setOpen(false);
    trigger.current?.focus();
  }, []);
  useBackToClose(open, close);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
    if (!open) return;
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = 'hidden';
    return () => { root.style.overflow = previous; };
  }, [open]);

  function outsideDialog(clientX: number, clientY: number) {
    const bounds = dialog.current!.getBoundingClientRect();
    return clientX < bounds.left || clientX > bounds.right || clientY < bounds.top || clientY > bounds.bottom;
  }
  function cancelDrag() { dragged.current = null; setPreview(null); }
  function announce(message: string) { setAnnouncement(message); }
  function move(id: HourlyWidgetId, index: number) {
    commit(moveWidget(widgets, id, index));
    announce(`${HOURLY_WIDGETS[id].label} moved to position ${index}.`);
    // A boundary move can disable the button that had focus. Focus its still-enabled counterpart.
    requestAnimationFrame(() => dialog.current?.querySelector<HTMLButtonElement>(`[data-item="${id}"] button[data-move]:not(:disabled)`)?.focus());
  }
  function remove(id: HourlyWidgetId) {
    const index = widgets.indexOf(id);
    const next = removeWidget(widgets, id);
    commit(next);
    announce(`${HOURLY_WIDGETS[id].label} removed.`);
    const optional = next.slice(1);
    const adjacent = optional[Math.min(index - 1, optional.length - 1)];
    requestAnimationFrame(() => {
      if (adjacent) dialog.current?.querySelector<HTMLButtonElement>(`[data-item="${adjacent}"] [data-remove]`)?.focus();
      else displayedHeading.current?.focus();
    });
  }
  function add(id: HourlyWidgetId) {
    commit(addWidget(widgets, id));
    announce(`${HOURLY_WIDGETS[id].label} added.`);
    requestAnimationFrame(() => dialog.current?.querySelector<HTMLButtonElement>(`[data-item="${id}"] [data-remove]`)?.focus());
  }
  const icon = `${home.iconButton} ${home.press}`;
  const optional = shown.slice(1);

  return <>
    <button ref={trigger} type="button" className={`${home.btn} ${home.btnSecondary} ${home.btnSmall} ${home.press}`} disabled={!loaded} onClick={() => setOpen(true)} aria-haspopup="dialog">
      <SlidersHorizontal aria-hidden="true" />Customize
    </button>
    <dialog ref={dialog} className={home.sheet} aria-labelledby="hourly-widget-title" aria-describedby="hourly-widget-help"
      onCancel={event => { event.preventDefault(); close(); }}
      onKeyDown={event => { if (event.key === 'Escape') cancelDrag(); }}
      onPointerCancel={cancelDrag}
      onPointerDown={event => { backdropStart.current = event.target === event.currentTarget && outsideDialog(event.clientX, event.clientY); }}
      onClick={event => { if (backdropStart.current && event.target === event.currentTarget && outsideDialog(event.clientX, event.clientY)) close(); backdropStart.current = false; }}>
      <div className={home.sheetFrame}>
        <header className={home.sheetHead}>
          <h2 id="hourly-widget-title">Columns</h2>
          <button type="button" className={icon} aria-label="Close columns" onClick={close}><X aria-hidden="true" /></button>
        </header>
        <div className={home.sheetBody} tabIndex={-1}>
          <p id="hourly-widget-help">Temperature is always shown. Choose up to {MAX_WIDGETS - 1} more. {phone ? `${PHONE_SHOWN} shown on phones: the first ${PHONE_SHOWN} in your order.` : 'Narrow screens show the first ones in your order.'}</p>
          <h3 ref={displayedHeading} tabIndex={-1}>Shown <span>{widgets.length - 1} of {MAX_WIDGETS - 1}</span></h3>
          <ol className={home.colList}>
            {optional.map((id, index) => <li key={id} data-item={id}
              onDragOver={event => {
                if (!dragged.current) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                setPreview(current => moveWidget(current ?? widgets, dragged.current!, index + 1));
              }}
              onDrop={event => {
                event.preventDefault();
                const moving = dragged.current;
                if (!moving) return;
                const next = moveWidget(shown, moving, index + 1);
                commit(next);
                announce(`${HOURLY_WIDGETS[moving].label} moved to position ${next.indexOf(moving)}.`);
                cancelDrag();
              }}>
              <span className={home.dragHandle} draggable aria-hidden="true" title="Drag to reorder, or use the move buttons"
                onDragStart={event => { dragged.current = id; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', id); }}
                onDragEnd={cancelDrag}><GripVertical /></span>
              <span className={home.colPosition} aria-hidden="true">{index + 1}</span>
              <div className={home.colName}>
                {HOURLY_WIDGETS[id].label}
                {!available.has(id) ? <small>Unavailable for this forecast</small> : phone && index >= PHONE_SHOWN ? <small>Shown on larger screens</small> : null}
              </div>
              <div className={home.colActions}>
                <button type="button" className={icon} data-move disabled={index === 0} aria-label={`Move ${HOURLY_WIDGETS[id].label} up`} onClick={() => move(id, index)}><ArrowUp aria-hidden="true" /></button>
                <button type="button" className={icon} data-move disabled={index === optional.length - 1} aria-label={`Move ${HOURLY_WIDGETS[id].label} down`} onClick={() => move(id, index + 2)}><ArrowDown aria-hidden="true" /></button>
                <button type="button" className={icon} data-remove aria-label={`Remove ${HOURLY_WIDGETS[id].label}`} onClick={() => remove(id)}><X aria-hidden="true" /></button>
              </div>
            </li>)}
          </ol>
          <h3>Available</h3>
          {widgets.length >= MAX_WIDGETS && <p>Remove a column to add another.</p>}
          <ul className={home.colList}>{HOURLY_WIDGET_IDS.filter(id => id !== 'temperature' && available.has(id) && !widgets.includes(id)).map(id => <li key={id}>
            <span className={home.colName}>{HOURLY_WIDGETS[id].label}</span>
            <button type="button" className={`${home.btn} ${home.btnQuiet} ${home.press}`} disabled={widgets.length >= MAX_WIDGETS} aria-label={`Add ${HOURLY_WIDGETS[id].label}`} onClick={() => add(id)}><Plus aria-hidden="true" />Add</button>
          </li>)}</ul>
          {!HOURLY_WIDGET_IDS.some(id => id !== 'temperature' && available.has(id) && !widgets.includes(id)) && <p>No more columns available for this forecast.</p>}
          <button type="button" className={`${home.btn} ${home.btnQuiet} ${home.press}`} onClick={() => { cancelDrag(); commit([...DEFAULT_WIDGETS]); announce('Default columns restored.'); }}>Reset to default</button>
          {storageFailed && <p role="status">Changes work here but cannot be saved on this device.</p>}
          <p className={home.srOnly} aria-live="polite" aria-atomic="true">{announcement}</p>
        </div>
      </div>
    </dialog>
  </>;
}
