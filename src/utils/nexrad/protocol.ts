import type { CutField, CutKind } from '@edgewarn/web-utils/nexrad';
import type { ChunkObject } from '@edgewarn/web-utils/nexrad/feed';
import type { VelocityDerivation } from './velocity.ts';

export type NexradJobSource =
    | { kind: 'archive'; key: string }
    /**
     * The volume's Level III products (one file per moment and tilt), found from the job's site and volume id. `scan` is
     * the key time (`YYYYMMDD-HHMMSS`) of an extra lowest-tilt scan of the volume (SAILS), which has products of its own.
     */
    | { kind: 'level3'; scan?: string }
    /** One Level III file whose product and key time are already known (a TDWR sweep). */
    | { kind: 'level3-product'; product: string; scan: string; elevationId: number }
    | { kind: 'chunks'; site: string; id: number; chunks: ChunkObject[]; complete: boolean };

export interface NexradJob {
    jobId: number;
    site: string;
    /** Volume start, `YYYYMMDD-HHMMSS`. */
    volumeId: string;
    source: NexradJobSource;
    /** Read only the VCP (4 KB). */
    vcpOnly?: boolean;
    /**
     * Follow a live volume to its end, reporting only progress: which elevation is being received and how far
     * its cut has swept. Produces no frames, so it never occupies a worker slot.
     */
    follow?: boolean;
    /**
     * Read every elevation that carries the wanted moments (the vertical profile and 3D tools). `elevation` is ignored.
     * Revisions arrive per elevation as they are received.
     */
    allElevations?: boolean;
    /** Also send what has arrived of the cut being received after every chunk (the partial-sweep overlay). */
    partial?: boolean;
    /** Moment codes wanted (REF, VEL, SW, ZDR, PHI, RHO). */
    moments: string[];
    /** Velocity jobs: dealias the cut, or turn it into azimuthal shear, before it is posted. */
    derive?: VelocityDerivation;
    /**
     * Target by nominal angle (resolved against this volume's VCP) or by unified elevation id. `occurrence` picks the
     * k-th scan at that angle in the volume (0-based; SAILS scans the lowest tilt several times).
     */
    elevation: { angle: number; occurrence?: number } | { id: number };
}

export interface ElevationSummary {
    /** Position in the volume (Level II: the unified elevation; Level III: the product's elevation number - 1, the same). */
    id: number;
    nominalAngle: number;
    moments: string[];
    paired: boolean;
    cuts: number[];
    /** Level II: estimated start (ms after the volume start) and length of the scan, from the VCP's waveforms. */
    offsetMs?: number;
    durationMs?: number;
    /** Level III: scan start (ms since epoch) read from the product header. */
    startMs?: number;
}

export type NexradWorkerRequest =
    | { type: 'job'; job: NexradJob }
    | { type: 'cancel'; jobId: number };

export type NexradWorkerMessage =
    | { type: 'vcp'; jobId: number; volumeId: string; vcp: number; elevations: ElevationSummary[]; selected: number | null }
    | {
        type: 'revision'; jobId: number; volumeId: string; elevationId: number; moment: string; component: CutKind;
        revision: number; provisional: boolean; field: CutField;
    }
    | {
        type: 'partial'; jobId: number; volumeId: string; elevationId: number; moment: string; component: CutKind; field: CutField;
    }
    | { type: 'incomplete'; jobId: number; volumeId: string; elevationId: number; moment: string }
    | { type: 'progress'; jobId: number; volumeId: string; elevationId: number; cut: number; component: CutKind; angle: number; fraction: number }
    | { type: 'done'; jobId: number; bytesRead: number; chunksRead: number }
    | { type: 'error'; jobId: number; message: string; unreadable: boolean };

/** Buffers of a message that can move to the main thread without a copy. */
export function transferListOf(message: NexradWorkerMessage): ArrayBuffer[] {
    if (message.type !== 'revision' && message.type !== 'partial') return [];
    const f = message.field;
    return [f.data.buffer, f.azimuths.buffer, f.azimuthLut.buffer] as ArrayBuffer[];
}

/** A revision older than the one already accepted is stale (S arriving after D, an archive reload). */
export const isStaleRevision = (accepted: number | undefined, incoming: number): boolean => accepted !== undefined && incoming < accepted;
