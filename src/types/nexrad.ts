/** `DBZHL` is the long-range reflectivity of a TDWR, a sweep of its own beside the detailed one. */
export type NexradProduct = 'DBZH' | 'DBZHL' | 'VRADH' | 'WRADH' | 'PHIDP' | 'RHOHV' | 'ZDR';

export interface NexradSite {
    id: string;
    name: string;
    lat: number;
    lon: number;
    elevationMeters?: number;
    stationType?: string;
    network?: string;
}

export interface NexradSelection {
    siteId: string;
    timestamp: string | null;
    elevation: string | null;
    product: NexradProduct;
}

export type NexradLayerStatusLevel = 'idle' | 'loading-sites' | 'loading-sweeps' | 'ready' | 'error';

export interface NexradLayerStatus {
    level: NexradLayerStatusLevel;
    message: string | null;
}

export interface NexradSample {
    productName: string;
    value: number;
    units: string;
    color: string;
    siteId: string;
    elevation: string | null;
    timestamp: string | null;
    beamHeightMeters?: number;
}

export interface NexradElevationOption {
    /** Nominal angle as a string key, for example `0.48`. */
    value: string;
    label: string;
    /** The volume on screen has no data for the chosen product at this elevation. */
    disabled: boolean;
    /** 0..1 of this cut that has arrived from the radar; null when the product is not in it. */
    received: number | null;
}

export interface NexradCardState {
    site: NexradSite;
    selection: NexradSelection;
    productOptions: Array<{ value: NexradProduct; label: string }>;
    /** Unified elevation scans of the volume on screen; empty until its VCP has been read. */
    elevationOptions: NexradElevationOption[];
    /**
     * Acquisition time of the displayed scan, `HH:MM:SSZ`, whether its Doppler cut is still to come, which scan of the
     * tilt in the volume it is (`SAILS 2/3`, `Sweep 2/5` at a TDWR, null when the tilt is scanned once), and whether it is
     * still being received.
     */
    acquisition: { time: string; provisional: boolean; repeat: string | null; arriving: boolean } | null;
    onProductChange: (product: NexradProduct) => void;
    onElevationChange: (elevation: string) => void;
    onClose: () => void;
}
