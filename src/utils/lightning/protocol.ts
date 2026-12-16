import type { Flash, GlmSlot } from './flashes.ts';

/** One file to read: a 20-second GLM file, or a one-minute NLDN grid. */
export type LightningJob =
    | { kind: 'glm'; url: string; slot: GlmSlot }
    | { kind: 'nldn'; url: string; timeMs: number };

export type LightningRequest = LightningJob & { jobId: number };

export type LightningResponse =
    | { jobId: number; flashes: Flash[] }
    | { jobId: number; error: string };
