import type { Map as MapLibreMap } from 'maplibre-gl';

/** How often a slow GPU is asked whether it has finished, ms. */
const POLL_MS = 4;

/**
 * Lets the export map draw only as fast as the GPU finishes. While an hour loads, each tile, contour and barb that lands
 * asks for a redraw of the full output size. A GPU slower than the screen's refresh rate queues them all, and the capture
 * then waits for the whole queue. Here the requests made while a draw is still running become one draw after it.
 *
 * Returns whether the canvas already shows the map as it stands: it went idle and nothing asked for a redraw since.
 */
export function paceRepaints(map: MapLibreMap): () => boolean {
    const gl = map.getCanvas().getContext('webgl2');
    const repaint = map.triggerRepaint.bind(map);
    let running: WebGLSync | null = null;
    let asked = false;
    let current = false;
    const poll = () => {
        if (!gl || !running) return;
        if (!gl.isContextLost() && gl.clientWaitSync(running, 0, 0) === gl.TIMEOUT_EXPIRED) { setTimeout(poll, POLL_MS); return; }
        gl.deleteSync(running);
        running = null;
        if (asked) { asked = false; repaint(); }
    };
    map.triggerRepaint = () => {
        current = false;
        if (running) asked = true; else repaint();
    };
    map.on('render', () => {
        if (!gl || running) return;
        running = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        setTimeout(poll, 0);
    });
    map.on('idle', () => { current = true; });
    return () => current;
}
