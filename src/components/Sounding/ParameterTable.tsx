'use client';

import { useId, type KeyboardEvent } from 'react';
import type { ParcelKey, SoundingAnalysis } from '@/utils/sounding/types';
import { PARCEL_NAMES, TABLE_TABS, tableRows, type SoundingUnits, type TableTab } from './soundingModel';
import styles from './Sounding.module.css';

/** One column of the table: a model at the valid time on the playhead. */
export interface TableColumn {
    model: string;
    label: string;
    analysis: SoundingAnalysis | null;
    /** Why the column is empty ("No step at 12Z"), or null. */
    note: string | null;
    /** True while the column's data is on its way. */
    loading: boolean;
}

interface Props {
    columns: readonly TableColumn[];
    units: SoundingUnits;
    tab: TableTab;
    onTab: (tab: TableTab) => void;
    /** The parcel on the chart; its rows are marked in the Parcels tab. */
    parcel: ParcelKey;
    /** Stacked cards, one per parameter, for a phone. */
    stacked?: boolean;
}

/** The parameters of the sounding in four tabs; a value the sounding cannot give is a dash, and a model with no step says so under its name. */
export function ParameterTable({ columns, units, tab, onTab, parcel, stacked = false }: Props) {
    const id = useId();
    const rows = tableRows(tab, columns.map((c) => c.analysis), units);
    const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
        const at = TABLE_TABS.findIndex((t) => t.id === tab);
        const move = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
        if (!move) return;
        event.preventDefault();
        event.stopPropagation();
        onTab(TABLE_TABS[(at + move + TABLE_TABS.length) % TABLE_TABS.length].id);
    };

    return (
        <section className={styles.parameters} data-stacked={stacked} aria-label="Sounding parameters">
            <div className={styles.tabList} role="tablist" aria-label="Parameter groups" onKeyDown={onKey}>
                {TABLE_TABS.map((t) => (
                    <button
                        key={t.id}
                        id={`${id}-${t.id}`}
                        type="button"
                        role="tab"
                        className={styles.tab}
                        aria-selected={tab === t.id}
                        aria-controls={`${id}-panel`}
                        tabIndex={tab === t.id ? 0 : -1}
                        onClick={() => onTab(t.id)}
                    >
                        {t.label}
                    </button>
                ))}
            </div>
            <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${tab}`} className={styles.tableScroll}>
                <table className={styles.table}>
                    <thead>
                        <tr>
                            <th scope="col" className={styles.parameterHead}>Parameter</th>
                            {columns.map((c, k) => (
                                <th key={c.model} scope="col" className={styles.valueHead} data-series={columns.length > 1 ? k + 1 : undefined}>
                                    <span>{c.label}</span>
                                    {c.note && <span className={styles.columnNote}>{c.note}</span>}
                                    {!c.note && c.loading && !c.analysis && <span className={styles.columnNote}>Reading…</span>}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row) => (
                            <FragmentRow key={row.id} row={row} marked={tab === 'parcels' && row.group === PARCEL_NAMES[parcel]} />
                        ))}
                    </tbody>
                </table>
            </div>
        </section>
    );
}

function FragmentRow({ row, marked }: { row: ReturnType<typeof tableRows>[number]; marked: boolean }) {
    return (
        <>
            {row.group && (
                <tr className={styles.groupRow} data-marked={marked}>
                    <th scope="colgroup" colSpan={row.cells.length + 1}>{row.group}{marked ? ' (on chart)' : ''}</th>
                </tr>
            )}
            <tr>
                <th scope="row" className={styles.parameterName}>{row.label}</th>
                {row.cells.map((cell, k) => <td key={k} className={styles.value}>{cell}</td>)}
            </tr>
        </>
    );
}
