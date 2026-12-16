'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { LocateFixed, Search, X } from 'lucide-react';
import { placeLabel, searchLocation, type NominatimResult } from '@/utils/geo/nominatim';
import { useDashboard } from '../DashboardProvider';
import styles from './home.module.css';

const MIN_QUERY = 3;
const DEBOUNCE_MS = 300;

type Results = { query: string; rows: NominatimResult[] } | null;

/**
 * The dashboard's one location search (ARIA combobox). The field shows the current place; typing searches US
 * places, the arrow keys move through the rows with focus kept in the field, Enter picks, Escape or an outside tap
 * closes the menu and puts the place name back. `variant="dialog"` lays the menu inline for the location dialog.
 */
export function LocationSearch({ placeName, pending = false, phone, variant = 'bar', autoFocus = false, onPicked }: {
  placeName: string | null;
  /** The place is still being named: the field shows a skeleton line instead of text. */
  pending?: boolean;
  /** A pick on a phone blurs the field so the keyboard goes down; on desktop focus stays. */
  phone: boolean;
  variant?: 'bar' | 'dialog';
  autoFocus?: boolean;
  onPicked?: () => void;
}) {
  const { selectManual, locate, locating, locateError, clearLocateError, locationOpen, setLocationOpen } = useDashboard();
  const [query, setQuery] = useState<string | null>(null);
  const [results, setResults] = useState<Results>(null);
  const [searching, setSearching] = useState(false);
  const [open, setOpen] = useState(false);
  const [instant, setInstant] = useState(false);
  const [active, setActive] = useState(-1);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const menuId = `${id}-menu`;
  const errorId = `${id}-error`;

  const editing = query != null;
  const text = editing ? query : placeName ?? '';
  const trimmed = (query ?? '').trim();
  const searchable = editing && trimmed.length >= MIN_QUERY && trimmed !== placeName;
  const rows = searchable && results?.query === trimmed ? results.rows : [];
  const noMatch = searchable && !searching && results?.query === trimmed && rows.length === 0;
  const showMenu = open && searchable && (searching || rows.length > 0 || noMatch);

  // "Choose city or ZIP" elsewhere on the page moves focus here.
  useEffect(() => {
    if (!locationOpen) return;
    inputRef.current?.focus();
    setLocationOpen(false);
  }, [locationOpen, setLocationOpen]);

  useEffect(() => {
    if (!searchable) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setSearching(true);
      void searchLocation(trimmed, controller.signal)
        .then(found => { if (!controller.signal.aborted) { setResults({ query: trimmed, rows: found }); setActive(-1); } })
        .finally(() => { if (!controller.signal.aborted) setSearching(false); });
    }, DEBOUNCE_MS);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [searchable, trimmed]);

  // An outside tap closes the menu and restores the place name.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) {
        setOpen(false);
        setQuery(null);
        setActive(-1);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, []);

  // The menu fades at its max height only when rows run past it. A DOM attribute, not React state.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (menu) menu.dataset.overflow = String(menu.scrollHeight > menu.clientHeight + 1);
  }, [rows.length, showMenu]);

  function close() {
    setOpen(false);
    setQuery(null);
    setActive(-1);
  }

  function choose(result: NominatimResult) {
    selectManual({ lat: Number(result.lat), lon: Number(result.lon), name: placeLabel(result), source: 'manual', accuracy: 10 });
    close();
    if (phone) inputRef.current?.blur();
    onPicked?.();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    // Keyboard actions are instant: no menu motion.
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!rows.length) return;
      event.preventDefault();
      setInstant(true);
      setOpen(true);
      setActive(current => {
        if (event.key === 'ArrowDown') return current >= rows.length - 1 ? 0 : current + 1;
        return current <= 0 ? rows.length - 1 : current - 1;
      });
    } else if (event.key === 'Enter') {
      const pick = rows[active] ?? rows[0];
      if (pick) { event.preventDefault(); choose(pick); }
    } else if (event.key === 'Escape') {
      if (open || editing) { event.preventDefault(); event.stopPropagation(); }
      setInstant(true);
      close();
    }
  }

  const activeId = showMenu && active >= 0 && rows[active] ? `${id}-option-${active}` : undefined;

  return (
    <div className={styles.searchWrap} data-variant={variant}>
      <div className={styles.search} ref={boxRef}>
        <div className={styles.searchField} data-pending={pending && !editing}>
          <Search aria-hidden="true" />
          <input
            ref={inputRef}
            value={text}
            onChange={event => {
              clearLocateError();
              setQuery(event.target.value);
              setInstant(true);
              setOpen(true);
            }}
            onFocus={event => {
              setQuery(current => current ?? placeName ?? '');
              setOpen(true);
              setInstant(false);
              event.currentTarget.select();
            }}
            onKeyDown={onKeyDown}
            placeholder={pending ? '' : 'City or ZIP'}
            role="combobox"
            aria-expanded={showMenu}
            aria-controls={menuId}
            aria-autocomplete="list"
            aria-activedescendant={activeId}
            aria-label={placeName ? `City or ZIP, currently ${placeName}` : 'City or ZIP'}
            aria-describedby={locateError ? errorId : undefined}
            autoComplete="off"
            autoCapitalize="words"
            spellCheck={false}
            enterKeyHint="search"
            inputMode="search"
            autoFocus={autoFocus}
          />
          {pending && !editing && <span className={styles.searchSkeleton} aria-hidden="true" />}
          {editing && text && (
            <button type="button" className={`${styles.iconButton} ${styles.press}`} onPointerDown={event => event.preventDefault()} onClick={() => { setQuery(''); inputRef.current?.focus(); }} aria-label="Clear search">
              <X aria-hidden="true" />
            </button>
          )}
        </div>
        <button type="button" className={`${styles.iconButton} ${styles.press}`} onClick={() => { close(); locate(); }} aria-label="Use my location" aria-busy={locating} disabled={locating}>
          <LocateFixed aria-hidden="true" />
        </button>
        <div
          ref={menuRef}
          id={menuId}
          className={styles.searchMenu}
          role="listbox"
          aria-label="Places"
          data-open={showMenu}
          data-instant={instant}
        >
          {searching && rows.length === 0 && <p className={styles.searchNote}>Searching…</p>}
          {noMatch && <p className={styles.searchNote} role="status">No places found</p>}
          {rows.map((result, index) => (
            <div
              key={`${result.lat}-${result.lon}`}
              id={`${id}-option-${index}`}
              role="option"
              aria-selected={index === active}
              className={styles.searchItem}
              onPointerDown={event => event.preventDefault()}
              onClick={() => choose(result)}
              onPointerEnter={() => setActive(index)}
            >
              <span>{placeLabel(result)}</span>
              {result.detail && <small>{result.detail}</small>}
            </div>
          ))}
        </div>
      </div>
      {locateError && <p id={errorId} className={styles.locateError} role="status">{locateError}</p>}
    </div>
  );
}
