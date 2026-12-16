import { Zap } from 'lucide-react';
import type { Cell } from '@/types';
import type { CellHistoryState } from '../../hooks/useCellHistory';
import type { FloatingWindowDefinition } from '../floating';
import { CellWindow } from './CellWindow';

export interface CellWindowInput {
    cell: Cell;
    history: CellHistoryState;
    frameMs: number | null;
    severityLabel: string;
    trackId: string | number;
}

/** The floating window definition for Storm cell; selecting a cell on the map opens it, so it has no side-rail button. */
export function stormCellWindow({ cell, history, frameMs, severityLabel, trackId }: CellWindowInput): FloatingWindowDefinition {
    return {
        id: 'cell',
        label: 'Storm cell details',
        title: `Storm cell ${trackId}`,
        subtitle: severityLabel,
        icon: <Zap aria-hidden="true" />,
        children: <CellWindow cell={cell} history={history} frameMs={frameMs} />,
    };
}

