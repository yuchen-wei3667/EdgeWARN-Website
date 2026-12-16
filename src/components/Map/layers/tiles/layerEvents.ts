/**
 * The map events every raster custom layer (MRMS, GOES, model, NEXRAD) listens to: camera moves,
 * which re-request tiles once the camera settles, and WebGL context loss and restore.
 *
 * Neutral on purpose: it imports nothing (see tests/shared-neutral-modules.test.mjs), so the map is
 * described only by what is used of it.
 */

interface LayerEventMap {
    on(type: 'move', listener: () => void): unknown;
    off(type: 'move', listener: () => void): unknown;
    getCanvas(): HTMLCanvasElement;
}

interface MapLayerEventsOptions {
    /** Runs once the camera has been still for `settleMs()`. Without it the layer does not follow moves. */
    onSettled?: () => void;
    /** Milliseconds of stillness that count as settled. */
    settleMs?: () => number;
    /** Runs on every move, after the settle timer is reset. */
    onMove?: () => void;
    /** The context is back. Every GPU object died with it; the handler clears `contextLost` itself. */
    onContextRestored: () => void;
}

export class MapLayerEvents {
    /** The WebGL context is gone: draw nothing and delete nothing until it is restored. */
    contextLost = false;
    private settleTimer: ReturnType<typeof setTimeout> | null = null;
    private readonly opts: MapLayerEventsOptions;

    constructor(options: MapLayerEventsOptions) {
        this.opts = options;
    }

    /** Start listening: map moves (when the layer follows them), then context loss and restore. */
    attach(map: LayerEventMap): void {
        if (this.opts.onSettled) map.on('move', this.handleMove);
        const canvas = map.getCanvas();
        canvas.addEventListener('webglcontextlost', this.handleContextLost);
        canvas.addEventListener('webglcontextrestored', this.handleContextRestored);
    }

    detach(map: LayerEventMap): void {
        if (this.opts.onSettled) map.off('move', this.handleMove);
        const canvas = map.getCanvas();
        canvas.removeEventListener('webglcontextlost', this.handleContextLost);
        canvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
    }

    /** Drop a pending settle. */
    cancelSettle(): void {
        if (this.settleTimer) { clearTimeout(this.settleTimer); this.settleTimer = null; }
    }

    /** Keep drawing resident tiles through a gesture; run `onSettled` once the camera settles. */
    readonly handleMove = (): void => {
        if (this.settleTimer) clearTimeout(this.settleTimer);
        this.settleTimer = setTimeout(() => { this.settleTimer = null; this.opts.onSettled?.(); }, this.opts.settleMs?.() ?? 150);
        this.opts.onMove?.();
    };

    private readonly handleContextLost = (event: Event): void => {
        event.preventDefault();
        this.contextLost = true;
    };

    private readonly handleContextRestored = (): void => {
        this.opts.onContextRestored();
    };
}
