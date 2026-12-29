import type { StormMotion } from '@/utils/nexrad/velocity';

/**
 * The radar's moments, plus what the browser computes from velocity: storm-relative velocity and azimuthal shear. `DBZHL`
 * is the long-range reflectivity of a TDWR, a sweep of its own beside the detailed one.
 */
export type NexradProduct = 'DBZH' | 'DBZHL' | 'VRADH' | 'SRV' | 'AZSHR' | 'WRADH' | 'PHIDP' | 'RHOHV' | 'ZDR';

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

export interface NexradStormMotionState {
    /** The motion taken off the velocity now. Calm while there is none. */
    value: StormMotion;
    /**
     * `manual`: set by the user. The rest follow the NWS storm track of the station: `tracked` has one, `none` means the
     * radar tracks no storms, `loading` and `unavailable` mean it has not been read.
     */
    source: 'manual' | 'tracked' | 'none' | 'loading' | 'unavailable';
    /** Clock time of the volume the NWS track comes from. */
    trackTime: string | null;
    /** Draw with this motion now, while it is being dragged. */
    onPreview: (motion: StormMotion) => void;
    /** Keep this motion; null goes back to the NWS track. */
    onChange: (motion: StormMotion | null) => void;
}

/** The controls of the velocity products; null while another moment is on. */
export interface NexradVelocityState {
    product: NexradProduct;
    dealias: boolean;
    onDealiasChange: (on: boolean) => void;
    motion: NexradStormMotionState;
}

export interface NexradCardState {
    site: NexradSite;
    selection: NexradSelection;
    /** One entry per moment: the velocity products share the velocity entry, `productGroup`. */
    productOptions: Array<{ value: NexradProduct; label: string }>;
    productGroup: NexradProduct;
    velocity: NexradVelocityState | null;
    /** Unified elevation scans of the volume on screen; empty until its VCP has been read. */
    elevationOptions: NexradElevationOption[];
    /**
     * Acquisition time of the displayed scan, `HH:MM:SSZ`, whether its Doppler cut is still to come, which scan of the
     * tilt in the volume it is (`SAILS 2/3`, `Sweep 2/5` at a TDWR, null when the tilt is scanned once), and whether it is
     * still being received. `folds` says how velocity is shown with dealiasing off: as measured, or already dealiased by
     * the NWS when no raw file exists.
     */
    acquisition: { time: string; provisional: boolean; repeat: string | null; arriving: boolean; folds: 'raw' | 'nws' | null } | null;
    onProductChange: (product: NexradProduct) => void;
    onElevationChange: (elevation: string) => void;
    onClose: () => void;
}
