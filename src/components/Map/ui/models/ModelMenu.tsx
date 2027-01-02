'use client';

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { getDataset, type ModelId } from '@edgewarn/web-utils/models';
import { groupModelsByRank } from '@/utils/models/modelGroups';
import { groupModels } from '@edgewarn/web-utils/models';
import { familyModelIds, familyPickerIds, modelFamily } from '@edgewarn/web-utils/models';
import { buildModelSearchIndex, loadPackageModelItems, rankPickerIds, searchModels, type ModelSearchIndex } from '@/utils/models/modelSearch';
import styles from './ModelMenu.module.css';

/** Fields named under a model that a search found by them. */
const MATCHED_FIELDS_SHOWN = 3;

let sharedIndex: ModelSearchIndex | null = null;
let sharedIndexFull = false;

/**
 * The search index over every model, built from the site's registry at once and rebuilt with the
 * package's items (GRIB names, coverage, archive dates) once they load after the menu first opens.
 */
function useModelSearchIndex(open: boolean): ModelSearchIndex {
    const [index, setIndex] = useState<ModelSearchIndex | null>(sharedIndex);
    useEffect(() => {
        if (!open || sharedIndexFull) return;
        let live = true;
        loadPackageModelItems().then((items) => {
            sharedIndex = buildModelSearchIndex(items);
            sharedIndexFull = true;
            if (live) setIndex(sharedIndex);
        }, () => undefined);
        return () => { live = false; };
    }, [open]);
    return useMemo(() => index ?? (sharedIndex ??= buildModelSearchIndex()), [index]);
}

interface Props {
    model: ModelId;
    ids: readonly ModelId[];
    onChange: (model: ModelId) => void;
    /** Reads as text in the sidebar head instead of as a boxed field. */
    inline?: boolean;
    /** Fills its container as a boxed field. */
    fill?: boolean;
    /** Opens toward the right edge of its container, for a menu in a right-hand column. */
    alignEnd?: boolean;
}

/** "31 members" for an ensemble, "AI" for an AI model; the tags beside a name. */
function tagsOf(id: ModelId): { text: string; kind: 'ensemble' | 'ai' }[] {
    const dataset = getDataset(id);
    const tags: { text: string; kind: 'ensemble' | 'ai' }[] = [];
    if (dataset.capabilities.ensemble) tags.push({ text: `${dataset.capabilities.ensemble.members} members`, kind: 'ensemble' });
    if (dataset.about.category === 'ai') tags.push({ text: 'AI', kind: 'ai' });
    return tags;
}

/**
 * The model picker for a long list: models grouped by type, a search box that
 * filters them by name, producer or run length, and a second line under each name. A listbox rather than a
 * native select because a select cannot hold a search field or a second line in every browser.
 */
export function ModelMenu({ model, ids, onChange, inline = false, fill = false, alignEnd = false }: Props) {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const root = useRef<HTMLDivElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const search = useRef<HTMLInputElement>(null);
    const listId = useId();
    const index = useModelSearchIndex(open);
    const { groups, matched } = useMemo(() => {
        const pickerIds = familyPickerIds(ids);
        const hits = searchModels(index, query);
        if (!hits) return { groups: groupModels(pickerIds), matched: new Map<ModelId, string[]>() };
        const ranked = rankPickerIds(pickerIds, hits, familyModelIds);
        return { groups: groupModelsByRank(ranked.map((hit) => hit.id)), matched: new Map(ranked.map((hit) => [hit.id, hit.variables])) };
    }, [ids, index, query]);

    const close = (returnFocus: boolean) => {
        setOpen(false);
        setQuery('');
        if (returnFocus) trigger.current?.focus();
    };

    useEffect(() => {
        if (!open) return;
        search.current?.focus();
        const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) close(false); };
        document.addEventListener('pointerdown', away);
        return () => document.removeEventListener('pointerdown', away);
    }, [open]);

    const options = () => Array.from(root.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? []);
    const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') { event.stopPropagation(); close(true); return; }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        const list = options();
        const at = list.indexOf(document.activeElement as HTMLElement);
        const next = event.key === 'ArrowDown' ? at + 1 : at - 1;
        if (next < 0) search.current?.focus(); else list[Math.min(next, list.length - 1)]?.focus();
    };

    const current = getDataset(modelFamily(model));
    return (
        <div className={styles.root} data-fill={fill || undefined} data-align={alignEnd ? "end" : undefined} ref={root} onKeyDown={open ? onKeyDown : undefined}>
            <button
                ref={trigger}
                type="button"
                className={inline ? `${styles.trigger} ${styles.inline}` : styles.trigger}
                data-tour="models-dataset"
                aria-label="Model dataset"
                aria-haspopup="listbox"
                aria-expanded={open}
                aria-controls={open ? listId : undefined}
                onClick={() => (open ? close(false) : setOpen(true))}
            >
                <span className={styles.name} title={current.label}>{current.label}</span>
                <ChevronDown className={styles.chevron} aria-hidden="true" />
            </button>
            {open && (
                <div className={styles.menu}>
                    <label className={styles.search}>
                        <Search aria-hidden="true" />
                        <input
                            ref={search}
                            type="search"
                            value={query}
                            placeholder="Search models"
                            aria-label="Search models"
                            onChange={(event) => setQuery(event.target.value)}
                        />
                    </label>
                    <div className={styles.list} id={listId} role="listbox" aria-label="Models">
                        {groups.length === 0 && (
                            <p className={styles.empty} role="status">No model matches. Clear the search to see all of them.</p>
                        )}
                        {groups.map((group) => (
                            <div key={group.id} role="group" aria-label={group.label}>
                                <div className={styles.group} aria-hidden="true">{group.label}<i>{group.ids.length}</i></div>
                                {group.ids.map((id) => {
                                    const dataset = getDataset(id);
                                    const fields = matched.get(id) ?? [];
                                    return (
                                        <button
                                            key={id}
                                            type="button"
                                            role="option"
                                            className={styles.item}
                                            aria-selected={id === modelFamily(model)}
                                            onClick={() => { onChange(id); close(true); }}
                                        >
                                            <span className={styles.text}>
                                                <span className={styles.itemName}>{dataset.label}</span>
                                                {fields.length > 0 && (
                                                    <span className={styles.itemFields}>
                                                        {fields.slice(0, MATCHED_FIELDS_SHOWN).join(', ')}{fields.length > MATCHED_FIELDS_SHOWN ? ` +${fields.length - MATCHED_FIELDS_SHOWN}` : ''}
                                                    </span>
                                                )}
                                            </span>
                                            {tagsOf(id).map((tag) => <span key={tag.text} className={styles.tag} data-kind={tag.kind}>{tag.text}</span>)}
                                        </button>
                                    );
                                })}
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}
