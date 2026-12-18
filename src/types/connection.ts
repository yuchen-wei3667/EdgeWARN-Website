import type { ArchiveSpan } from '@/components/Map/archive/archiveModel';
import type { CoreAvailability } from '@/utils/api/coreStatus';
import type { LiveClock } from '@/components/Map/layers/liveClock';

// Colormap types for weather product visualization
export interface ColormapThreshold {
    value: number;
    rgb: [number, number, number];
    alpha?: number;
}

export interface Colormap {
    name: string;
    description: string;
    type: string;
    units: string;
    interpolate: boolean;
    /** Linearly interpolate opacity, including transparent stops, instead of treating them as cutoffs. */
    interpolateAlpha?: boolean;
    range: [number, number];
    thresholds: ColormapThreshold[];
    legendImageUrl?: string; // Optional URL for a pre-rendered legend image (e.g. from WMS)
    uniformBlocks?: boolean; // If true, render thresholds as equal-width blocks regardless of value spacing
    /**
     * Named runs of the value range, each from its `value` to the next one (or the range end), for a
     * scale that packs several ramps into one (precipitation type). The legend labels these instead of numbers.
     */
    segments?: Array<{ label: string; value: number }>;
}

// Map layer state
export interface LayerState {
    visible: boolean;
    opacity: number;
    // Add other layer specific props if needed
}

/**
 * `standalone`: EdgeWARN Core is not configured, unreachable or has no frames yet, and the interactive map runs on
 * the latest MRMS or GOES scans by itself (`coreAvailability` says which).
 */
export type ConnectionStatus = 'idle' | 'connecting' | 'online' | 'degraded' | 'offline' | 'standalone';

export interface UseMapConnectionReturn {
    // URLs
    apiUrl: string;

    // Connection state
    isConnected: boolean;
    connectionStatus: ConnectionStatus;
    degradedReasons: string[];
    isAutoConnecting: boolean;
    loading: boolean;
    error: string | null;
    /** Why the map runs without EdgeWARN Core, while it does (`standalone`); null otherwise. */
    coreAvailability: CoreAvailability | null;
    /**
     * The step of loading the live frames under way: asking Core, then listing the NOAA scans of the product on the
     * map if Core did not answer.
     */
    liveLoading: 'core' | 'noaa' | null;
    /** The newest live frames, from Core or, without it, from the latest scans of the product on the map. */
    fetchLiveFrames: () => Promise<string[]>;
    /** Without Core, whose scans are the frames: the MRMS or GOES product on the map (`liveClockFor`). */
    setLiveClock: (clock: LiveClock) => void;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- importing the API class here would make a circular import.
    apiRef: React.MutableRefObject<any>;

    // Data
    timestamps: string[];
    setTimestamps: React.Dispatch<React.SetStateAction<string[]>>;
    products: string[];
    activeLayers: Record<string, LayerState>;
    setActiveLayers: React.Dispatch<React.SetStateAction<Record<string, LayerState>>>;
    productTimestamps: Record<string, string[]>;
    setProductTimestamps: React.Dispatch<React.SetStateAction<Record<string, string[]>>>;
    colormaps: Colormap[];

    // Current state
    currentIndex: number;
    setCurrentIndex: React.Dispatch<React.SetStateAction<number>>;

    // Flash state for new data indicator
    isFlashing: boolean;
    setIsFlashing: (flashing: boolean) => void;

    // Actions
    handleConnect: (overrideApiUrl?: string) => Promise<void>;
    /** Raise or clear one degraded-banner reason (e.g. a direct NOAA source failing) without reconnecting. */
    setServiceWarning: (reason: string, active: boolean) => void;

    /** Archive mode: the window the timeline shows instead of EdgeWARN's frames, or null when live. */
    archive: ArchiveSpan | null;
    /** Show a past window: the timeline becomes its 2-minute frames and EdgeWARN's polling stops. Works without EdgeWARN Core. */
    enterArchive: (span: ArchiveSpan) => void;
    /** Back to EdgeWARN's frames, on the newest. */
    exitArchive: () => void;
}
