'use client';

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { getDataset, type ModelId } from '@edgewarn/web-utils/models';
import { runCycle, type ModelRunInfo } from '@edgewarn/web-utils/models';
import { formatRunDisplay, formatRunStamp, parseRunStamp } from '@/utils/models/viewerParams';
import type { ModelRunsState } from '../../hooks/useModelRuns';
import styles from './ModelMenu.module.css';

/**
 * "2026-11-02/13 · 9 of 18 hours", or "2026-11-02/12 · 48h" once complete. A model whose steps thin out (NBM:
 * hourly, then 3-hourly, then 6-hourly) has file indices no step uses, so counting them would be
 * wrong; it reads how far the forecast reaches instead: "… · out to +51 h of 264 h".
 */
function runLabel(run: ModelRunInfo, model: ModelId): string {
    const stamp = formatRunDisplay(run.initMs);
    if (run.published === 0) return `${stamp} · not published yet`;
    const last = run.published - 1;
    const dataset = getDataset(model);
    const indices = dataset.fileIndices(runCycle(run.initMs));
    if (indices.length > 0 && indices[indices.length - 1] - indices[0] + 1 !== indices.length) {
        return last >= run.maxSteps ? `${stamp} · ${run.maxSteps}h` : `${stamp} · out to +${last} h of ${run.maxSteps} h`;
    }
    const minutes = dataset.forecastUnit === 'minute';
    const unit = minutes ? '15-min steps' : 'hours';
    return last >= run.maxSteps
        ? `${stamp} · ${minutes ? `all ${last + 1} ${unit}` : `${run.maxSteps}h`}`
        : `${stamp} · ${last} of ${run.maxSteps} ${unit}`;
}

interface Props {
    runs: ModelRunsState;
    run: 'latest' | number;
    model: ModelId;
    onChange: (run: 'latest' | number) => void;
}

/**
 * Latest (follows new runs) first, then each listed cycle; cycles not out yet are listed but disabled. Typing in the
 * search box filters the list, and a full run stamp that is not listed offers a lookup of that older run.
 */
export function ModelRunPicker({ runs, run, model, onChange }: Props) {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [note, setNote] = useState<string | null>(null);
    const [searching, setSearching] = useState(false);
    const root = useRef<HTMLDivElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const search = useRef<HTMLInputElement>(null);
    const listId = useId();
    const dataset = getDataset(model);
    const newest = runs.newest;

    const close = (returnFocus: boolean) => {
        setOpen(false);
        setQuery('');
        setNote(null);
        if (returnFocus) trigger.current?.focus();
    };

    // A search belongs to the model it was typed for.
    useEffect(() => { setOpen(false); setQuery(''); setNote(null); }, [model]);
    useEffect(() => {
        if (!open) return;
        search.current?.focus();
        const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) close(false); };
        document.addEventListener('pointerdown', away);
        return () => document.removeEventListener('pointerdown', away);
    }, [open]);

    const typed = query.trim().toLowerCase();
    const shown = useMemo(
        () => runs.runs.filter((r) => !typed || runLabel(r, model).toLowerCase().includes(typed) || formatRunStamp(r.initMs).includes(typed)),
        [runs.runs, typed, model],
    );
    const showLatest = !typed || 'latest'.includes(typed);
    // A stamp that parses but is not in the list may be an older run: offer to look it up.
    const stampMs = typed ? parseRunStamp(typed) : null;
    const lookupMs = stampMs !== null && !runs.runs.some((r) => r.initMs === stampMs) ? stampMs : null;

    const pick = (value: 'latest' | number) => { onChange(value); close(true); };
    const find = async (initMs: number) => {
        setSearching(true);
        setNote(null);
        try {
            const info = await runs.lookup(initMs);
            if (info.published > 0) pick(initMs);
            else setNote(`${formatRunStamp(initMs)} is not in ${dataset.label}'s archive`);
        } catch (error) {
            setNote((error as Error).message);
        } finally {
            setSearching(false);
        }
    };

    const options = () => Array.from(root.current?.querySelectorAll<HTMLElement>('[role="option"]:not(:disabled)') ?? []);
    const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') { event.stopPropagation(); close(true); return; }
        if (event.key === 'Enter' && event.target === search.current) {
            event.preventDefault();
            if (lookupMs !== null) void find(lookupMs);
            else options()[0]?.click();
            return;
        }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        const list = options();
        const at = list.indexOf(document.activeElement as HTMLElement);
        const next = event.key === 'ArrowDown' ? at + 1 : at - 1;
        if (next < 0) search.current?.focus(); else list[Math.min(next, list.length - 1)]?.focus();
    };

    const latestLabel = newest ? `Latest (${formatRunDisplay(newest.initMs)})` : runs.loading ? 'Latest (finding runs…)' : 'Latest';
    const triggerLabel = run === 'latest' ? latestLabel : formatRunDisplay(run);
    return (
        <div className={styles.root} data-run="true" ref={root} onKeyDown={open ? onKeyDown : undefined}>
            <button
                ref={trigger}
                type="button"
                className={styles.trigger}
                data-tour="models-run"
                aria-label={`${dataset.label} run`}
                aria-haspopup="listbox"
                aria-expanded={open}
                aria-controls={open ? listId : undefined}
                onClick={() => (open ? close(false) : setOpen(true))}
            >
                <span className={styles.name} title={triggerLabel}>{triggerLabel}</span>
                <ChevronDown className={styles.chevron} aria-hidden="true" />
            </button>
            {open && (
                <div className={styles.menu}>
                    <label className={styles.search}>
                        <Search aria-hidden="true" />
                        <input
                            ref={search}
                            type="search"
                            inputMode="numeric"
                            value={query}
                            placeholder="Find run: yyyy-mm-dd/hh"
                            aria-label={`Search ${dataset.label} runs`}
                            disabled={searching}
                            onChange={(event) => { setQuery(event.target.value); setNote(null); }}
                        />
                    </label>
                    <div className={styles.list} id={listId} role="listbox" aria-label="Runs">
                        {showLatest && (
                            <button type="button" role="option" className={styles.item} aria-selected={run === 'latest'} onClick={() => pick('latest')}>
                                <span className={styles.itemName}>{latestLabel}</span>
                            </button>
                        )}
                        {shown.map((r) => (
                            <button
                                key={r.initMs}
                                type="button"
                                role="option"
                                className={styles.item}
                                aria-selected={r.initMs === run}
                                disabled={r.published === 0}
                                onClick={() => pick(r.initMs)}
                            >
                                <span className={styles.itemName}>{runLabel(r, model)}</span>
                            </button>
                        ))}
                        {lookupMs !== null && (
                            <button type="button" role="option" aria-selected={false} className={styles.item} disabled={searching} onClick={() => void find(lookupMs)}>
                                <Search aria-hidden="true" />
                                <span className={styles.itemName}>{searching ? 'Looking for that run…' : `Find ${formatRunStamp(lookupMs)}`}</span>
                            </button>
                        )}
                        {note && <p className={styles.empty} role="status">{note}</p>}
                        {!showLatest && shown.length === 0 && lookupMs === null && !note && (
                            <p className={styles.empty} role="status">No listed run matches. Type a full run as yyyy-mm-dd/hh to look for an older one.</p>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
