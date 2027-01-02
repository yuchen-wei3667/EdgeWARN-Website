/**
 * What the active GOES layer is doing right now, for the status line under the active product.
 * Written by the timeline listing and the layer; read by the settings panel.
 */
type GoesLoadPhase = 'idle' | 'listing' | 'metadata' | 'decoding' | 'compositing' | 'ready' | 'error';

interface GoesLoadState {
    product: string | null;
    phase: GoesLoadPhase;
    /** Visible tiles finished (decoded, and fused for composites) out of those wanted. */
    done: number;
    total: number;
    /** Component bands still downloading for a composite, e.g. `C08, C12`. */
    pendingBands: string[];
    /** Scan start (`YYYYMMDD-HHMMSS`) of the drawn frame. */
    timestamp: string | null;
    message: string | null;
}

type Listener = () => void;

const IDLE: GoesLoadState = { product: null, phase: 'idle', done: 0, total: 0, pendingBands: [], timestamp: null, message: null };

class GoesLoadStore {
    private state: GoesLoadState = IDLE;
    private listeners = new Set<Listener>();

    subscribe = (listener: Listener): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };

    getSnapshot = (): GoesLoadState => this.state;

    /** Patch the status of `product`; a patch for a product other than the shown one replaces it. */
    set(product: string, patch: Partial<Omit<GoesLoadState, 'product'>>): void {
        const base = this.state.product === product ? this.state : { ...IDLE, product };
        const next = { ...base, ...patch };
        if (sameState(this.state, next)) return;
        this.state = next;
        for (const l of this.listeners) l();
    }

    /** The product was turned off. */
    clear(product?: string): void {
        if (product && this.state.product !== product) return;
        if (this.state === IDLE) return;
        this.state = IDLE;
        for (const l of this.listeners) l();
    }
}

function sameState(a: GoesLoadState, b: GoesLoadState): boolean {
    return a.product === b.product && a.phase === b.phase && a.done === b.done && a.total === b.total
        && a.timestamp === b.timestamp && a.message === b.message
        && a.pendingBands.length === b.pendingBands.length && a.pendingBands.every((x, i) => x === b.pendingBands[i]);
}

export const goesLoadStore = new GoesLoadStore();

const scanTime = (ts: string | null) => (ts && /^\d{8}-\d{6}$/.test(ts) ? `${ts.slice(9, 11)}:${ts.slice(11, 13)} UTC` : null);

/** How many tiles are in, for the phases that count them. */
export function goesTilesText(state: GoesLoadState): string | null {
    const counts = state.phase === 'decoding' || state.phase === 'compositing';
    return counts && state.total ? `${state.done} / ${state.total} tiles` : null;
}

/** One line of plain language for each phase. */
export function goesStatusText(state: GoesLoadState, composite: boolean): string {
    switch (state.phase) {
        case 'listing': return composite ? 'Finding scans every band has…' : 'Finding scans near the selected time…';
        case 'metadata': return 'Reading file headers…';
        case 'decoding': return state.pendingBands.length ? `Downloading ${state.pendingBands.join(', ')}` : 'Decoding';
        case 'compositing': return 'Building composite';
        case 'ready': { const t = scanTime(state.timestamp); return t ? `Loaded · scan ${t}` : 'Loaded'; }
        case 'error': return state.message ? `Problem loading: ${state.message}` : 'Problem loading satellite data';
        default: return '';
    }
}
