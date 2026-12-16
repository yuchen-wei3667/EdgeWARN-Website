import type { SoundingRequest, SoundingResponse } from '@/utils/sounding/protocol';

/** The part of a Worker the client uses, so a test can stand in for it. */
interface SoundingWorkerLike {
    postMessage(message: SoundingRequest): void;
    terminate(): void;
    onmessage: ((event: { data: SoundingResponse }) => void) | null;
}

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;

/**
 * Talks to the sounding worker: numbers each request, routes each answer to the caller that asked, and forgets the caller
 * once the request is answered (a column, a series analysis or an error). The worker is created on the first request.
 */
export class SoundingClient {
    private worker: SoundingWorkerLike | null = null;
    private nextId = 1;
    private readonly listeners = new Map<number, (response: SoundingResponse) => void>();
    private readonly create: () => SoundingWorkerLike;

    constructor(create: () => SoundingWorkerLike) { this.create = create; }

    /** Sends a request and returns its id. `listener` hears progress and then exactly one final answer. */
    send(request: WithoutId<Exclude<SoundingRequest, { type: 'cancel' }>>, listener: (response: SoundingResponse) => void): number {
        const worker = this.worker ?? this.start();
        const id = this.nextId++;
        this.listeners.set(id, listener);
        worker.postMessage({ ...request, id } as SoundingRequest);
        return id;
    }

    /** Stops a request: the worker posts nothing more for it and the listener is dropped. */
    cancel(id: number): void {
        if (!this.listeners.delete(id)) return;
        this.worker?.postMessage({ type: 'cancel', id });
    }

    dispose(): void {
        this.worker?.terminate();
        this.worker = null;
        this.listeners.clear();
    }

    private start(): SoundingWorkerLike {
        const worker = this.create();
        worker.onmessage = ({ data }) => {
            const listener = this.listeners.get(data.id);
            if (!listener) return;
            if (data.type !== 'progress') this.listeners.delete(data.id);
            listener(data);
        };
        this.worker = worker;
        return worker;
    }
}
