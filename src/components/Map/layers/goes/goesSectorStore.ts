import type { GoesSectorId, LonLat } from '@edgewarn/web-utils/goes';
import type { LonLatBounds } from '@edgewarn/web-utils/goes/feed';

/** What the panel knows about a mesoscale sector's newest scan. */
export interface GoesSectorStatus {
    /** Newest scan start (`YYYYMMDD-HHMMSS`), or null before the first listing. */
    newest: string | null;
    paused: boolean;
    /** Short region name for the box centre, or null when no region fits. */
    region: string | null;
}

interface GoesSectorState {
    /** The drawn frame's outline, for the off-screen notice and the map outline. */
    footprint: { sector: GoesSectorId; ring: LonLat[] } | null;
    /** The map's current view. */
    view: LonLatBounds | null;
    status: Partial<Record<GoesSectorId, GoesSectorStatus>>;
}

type Listener = () => void;

/**
 * Tiny external store shared by the GOES layer (writes the footprint), the map hook (writes the view
 * and fits the camera) and the settings panel (reads both). Lives with the GOES modules; MRMS has none.
 */
class GoesSectorStore {
    private state: GoesSectorState = { footprint: null, view: null, status: {} };
    private listeners = new Set<Listener>();
    private fitter: ((bounds: LonLatBounds) => void) | null = null;

    subscribe = (listener: Listener): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };

    getSnapshot = (): GoesSectorState => this.state;

    private set(patch: Partial<GoesSectorState>): void {
        this.state = { ...this.state, ...patch };
        for (const l of this.listeners) l();
    }

    setFootprint(footprint: GoesSectorState['footprint']): void {
        const prev = this.state.footprint;
        if (prev === footprint || (prev && footprint && prev.sector === footprint.sector && sameRing(prev.ring, footprint.ring))) return;
        this.set({ footprint });
    }

    setView(view: LonLatBounds | null): void {
        this.set({ view });
    }

    setStatus(sector: GoesSectorId, status: GoesSectorStatus): void {
        const prev = this.state.status[sector];
        if (prev && prev.newest === status.newest && prev.paused === status.paused && prev.region === status.region) return;
        this.set({ status: { ...this.state.status, [sector]: status } });
    }

    /** The map hook registers how to move the camera; the panel's "Show on map" calls `fitTo`. */
    registerFitter(fitter: ((bounds: LonLatBounds) => void) | null): void {
        this.fitter = fitter;
    }

    fitTo(bounds: LonLatBounds): void {
        this.fitter?.(bounds);
    }

    /** For tests. */
    reset(): void {
        this.state = { footprint: null, view: null, status: {} };
        this.fitter = null;
    }
}

function sameRing(a: readonly LonLat[], b: readonly LonLat[]): boolean {
    return a.length === b.length && a.every((p, i) => p.lon === b[i].lon && p.lat === b[i].lat);
}

export const goesSectorStore = new GoesSectorStore();
