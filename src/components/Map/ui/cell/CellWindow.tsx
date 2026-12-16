'use client';

import { useCallback, useId, useMemo, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { Cell } from '@/types';
import type { CellHistoryState } from '../../hooks/useCellHistory';
import { CELL_SECTIONS, historyEndMs, localizeMetric, readCellMetric } from '../../utils/cellMetrics';
import { useSettings } from '@/hooks/useSettings';
import { CellSubgraph } from './CellSubgraph';
import styles from './cellWindow.module.css';

interface CellWindowProps {
    cell: Cell;
    history: CellHistoryState;
    /** Timeline frame on screen, epoch ms; the graphs end here. */
    frameMs: number | null;
}

const SUMMARY = CELL_SECTIONS[0].metrics;

/** The Storm cell window body: ProbSevere numbers pinned on top, section chips, and the subgraphs of the section in front. */
export function CellWindow({ cell, history, frameMs }: CellWindowProps) {
    const [sectionId, setSectionId] = useState(CELL_SECTIONS[0].id);
    const [hoverMs, setHoverMs] = useState<number | null>(null);
    const baseId = useId();
    // Winds, hail and heights in the units chosen in Settings.
    const { settings } = useSettings();
    const { windSpeedUnit, hailUnit, heightUnit } = settings;
    const sections = useMemo(
        () => CELL_SECTIONS.map((s) => ({ ...s, metrics: s.metrics.map((m) => localizeMetric(m, { windSpeedUnit, hailUnit, heightUnit })) })),
        [windSpeedUnit, hailUnit, heightUnit],
    );
    const section = sections.find((candidate) => candidate.id === sectionId) ?? sections[0];
    const endMs = useMemo(() => historyEndMs(history.history, frameMs) ?? frameMs ?? 0, [history.history, frameMs]);

    const onTabKey = useCallback((event: ReactKeyboardEvent<HTMLButtonElement>) => {
        const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
        if (!step) return;
        event.preventDefault();
        const index = CELL_SECTIONS.findIndex((candidate) => candidate.id === sectionId);
        const next = CELL_SECTIONS[(index + step + CELL_SECTIONS.length) % CELL_SECTIONS.length];
        setSectionId(next.id);
        document.getElementById(`${baseId}-tab-${next.id}`)?.focus();
    }, [baseId, sectionId]);

    return (
        <div className={styles.root}>
            <div className={styles.keys}>
                {SUMMARY.map((metric) => {
                    const value = readCellMetric(cell, metric);
                    return (
                        <div key={metric.id} className={styles.key} data-tone={metric.tone}>
                            <b>{value === null ? '—' : `${Math.round(value)}%`}</b>
                            <span>{metric.label}</span>
                        </div>
                    );
                })}
            </div>
            <div className={styles.chips} role="tablist" aria-label="Storm cell properties">
                {CELL_SECTIONS.map((candidate) => (
                    <button
                        key={candidate.id}
                        id={`${baseId}-tab-${candidate.id}`}
                        type="button"
                        role="tab"
                        className={styles.chip}
                        aria-selected={candidate.id === section.id}
                        aria-controls={`${baseId}-panel`}
                        tabIndex={candidate.id === section.id ? 0 : -1}
                        onClick={() => setSectionId(candidate.id)}
                        onKeyDown={onTabKey}
                    >
                        {candidate.label}
                    </button>
                ))}
            </div>
            <div id={`${baseId}-panel`} role="tabpanel" aria-labelledby={`${baseId}-tab-${section.id}`} className={styles.scroll}>
                <div className={styles.pane}>
                    <div>
                        <h3 className={styles.heading}>{section.label}</h3>
                        <p className={styles.hint}>{section.hint}</p>
                    </div>
                    {history.status === 'error' && <p className={styles.notice}>Couldn’t load this cell’s history. The values shown are from the current frame.</p>}
                    <div className={styles.subs}>
                        {section.metrics.map((metric, index) => (
                            <CellSubgraph
                                key={metric.id}
                                metric={metric}
                                history={history.history}
                                cell={cell}
                                endMs={endMs}
                                hoverMs={hoverMs}
                                onHover={setHoverMs}
                                showTimeAxis={index === section.metrics.length - 1}
                            />
                        ))}
                    </div>
                </div>
            </div>
            <div className={styles.footer}>
                <span>{history.status === 'loading' ? 'Loading history' : 'Last 60 min'}</span>
                <span>Hover a graph to compare</span>
            </div>
        </div>
    );
}
