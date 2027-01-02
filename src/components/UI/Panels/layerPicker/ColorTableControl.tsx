'use client';

import { RotateCcw } from 'lucide-react';
import { useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { colorTableUnits, saveColorTableSetting, useColorTableSettings } from '@/components/Map/hooks/useColorTables';
import { MAX_PAL_BYTES, colorTableKey, parseValueRange, readColorTable, type ColorTableSetting, type ColorTableSource } from '@/utils/colormaps/colorTables';
import styles from './colorTable.module.css';

interface ColorTableControlProps {
    source: ColorTableSource;
    product: string;
    /** The product's name, for labels. */
    label: string;
    /** Offer a min and max: only where the layer draws its colormap over `range`. */
    withRange?: boolean;
}

const NOT_STORED = 'This browser would not keep it, so it lasts until the page reloads.';

/**
 * A GRLevelX colour table (`.pal`) for the product on screen, kept in this browser, with a way back to the
 * default, and optionally the value range the layer draws.
 */
export function ColorTableControl({ source, product, label, withRange = false }: ColorTableControlProps) {
    const key = colorTableKey(source, product);
    const setting = useColorTableSettings()[key];
    const units = colorTableUnits(source, product);
    const fileRef = useRef<HTMLInputElement>(null);
    const [message, setMessage] = useState<{ key: string; error: string | null; note: string | null } | null>(null);
    const shown = message?.key === key ? message : null;
    const [draft, setDraft] = useState<{ key: string; min: string; max: string } | null>(null);
    const min = draft?.key === key ? draft.min : setting?.range ? String(setting.range[0]) : '';
    const max = draft?.key === key ? draft.max : setting?.range ? String(setting.range[1]) : '';
    const minId = useId();
    const maxId = useId();

    const save = (change: Partial<ColorTableSetting>, note: string | null = null) => {
        const stored = saveColorTableSetting(key, change);
        setMessage({ key, error: null, note: [note, stored ? null : NOT_STORED].filter(Boolean).join(' ') || null });
    };

    const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        if (file.size > MAX_PAL_BYTES) {
            setMessage({ key, error: `${file.name} is larger than a colour table (over ${MAX_PAL_BYTES / 1024} KB).`, note: null });
            return;
        }
        let text: string;
        try {
            text = await file.text();
        } catch {
            setMessage({ key, error: `${file.name} could not be read.`, note: null });
            return;
        }
        const table = { fileName: file.name, text };
        const read = readColorTable(table, source, product, units);
        if (!read.ok) {
            setMessage({ key, error: read.message, note: null });
            return;
        }
        save({ table }, read.warning);
    };

    const onRange = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        // Both fields emptied read "auto", so that is what applying them does.
        if (!min.trim() && !max.trim()) {
            resetRange();
            return;
        }
        const parsed = parseValueRange(min, max);
        if (!parsed.ok) {
            setMessage({ key, error: parsed.message, note: null });
            return;
        }
        setDraft(null);
        save({ range: parsed.range });
    };

    const resetRange = () => {
        setDraft(null);
        save({ range: null });
    };

    return (
        <div className={styles.root}>
            <div className={styles.row}>
                <span className={styles.label}>Color table</span>
                <span className={styles.value} title={setting?.table?.fileName}>{setting?.table ? setting.table.fileName : 'Default'}</span>
                <span className={styles.actions}>
                    <button type="button" className={styles.button} aria-label={`Import a .pal color table for ${label}`} onClick={() => fileRef.current?.click()}>
                        {/* The name needs the room once there is one. */}
                        {setting?.table ? 'Import' : 'Import .pal'}
                    </button>
                    {setting?.table && (
                        <button type="button" className={styles.iconButton} title="Reset to the default color table" aria-label={`Reset ${label} to the default color table`} onClick={() => save({ table: null })}>
                            <RotateCcw aria-hidden="true" />
                        </button>
                    )}
                </span>
                <input ref={fileRef} className={styles.file} type="file" accept=".pal,.txt,text/plain" tabIndex={-1} aria-hidden="true" onChange={(event) => void onFile(event)} />
            </div>
            {withRange && (
                <form className={styles.range} onSubmit={onRange} aria-label={`${label} value range`}>
                    <div className={styles.row}>
                        <span className={styles.label}>Range</span>
                        <span className={styles.units}>{units}</span>
                        {setting?.range && <button type="button" className={styles.button} onClick={resetRange}>Auto</button>}
                        <button type="submit" className={styles.button}>Apply</button>
                    </div>
                    <div className={styles.fields}>
                        <label htmlFor={minId} className={styles.label}>Min</label>
                        <input id={minId} className={styles.number} type="number" inputMode="decimal" step="any" value={min} placeholder="auto" onChange={(event) => setDraft({ key, min: event.target.value, max })} />
                        <label htmlFor={maxId} className={styles.label}>Max</label>
                        <input id={maxId} className={styles.number} type="number" inputMode="decimal" step="any" value={max} placeholder="auto" onChange={(event) => setDraft({ key, min, max: event.target.value })} />
                    </div>
                </form>
            )}
            {shown?.error && <p className={styles.error} role="alert">{shown.error}</p>}
            {shown?.note && <p className={styles.note} role="status">{shown.note}</p>}
        </div>
    );
}
