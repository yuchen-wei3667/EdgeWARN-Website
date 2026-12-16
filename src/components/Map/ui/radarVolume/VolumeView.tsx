'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { VOLUME_DUALPOL_MASK_DBZ } from '@/config/mrmsVolume';
import { fieldInfo, volumeLevels } from '@edgewarn/web-utils/mrms';
import type { RadarVolumeApi } from '../../hooks/useRadarVolume';
import {
    DEFAULT_CAMERA, cameraMatrices, clampCamera, projectPoint, type CameraMatrices, type OrbitCamera, type SceneBox,
} from './volumeCamera';
import type { FieldScale } from './volumeColor';
import { levelModel, prepareVolume, type PreparedVolume } from './volumeData';
import { VolumeRenderer } from './volumeRenderer';
import { PolarVolumeRenderer, type PreparedPolar } from './polarRenderer';
import { polarStatus, volumeStatus } from './volumeStatus';
import { LiveAnnouncer } from '../../a11y/LiveAnnouncer';
import { useElementSize } from './useElementSize';
import styles from './radarVolume.module.css';

interface VolumeViewProps {
    volume: RadarVolumeApi;
    fieldScale: FieldScale;
    reflScale: FieldScale;
    /** Hidden tabs keep their camera and GPU data but draw nothing. */
    visible: boolean;
}

const AXIS_TICKS_KM = [5, 10, 15] as const;
/** Pixels per drag pixel, as radians. */
const ORBIT_SPEED = 0.01;
const WHEEL_STEP = 1.1;
/** Resolution while the camera is moving, and the largest device pixel ratio when still. */
const DRAG_SCALE = 0.5;
const REST_MAX_DPR = 1.5;
/** Most pixels the polar 3D view draws at rest (about 640 x 360); half the resolution while the camera moves. */
const POLAR_MAX_PIXELS = 230_000;
/** The box reaches half a level above the top one. */
const TOP_MARGIN_KM = 0.5;
const NORTH_ARROW_FRACTION = 0.12;
const NORTH_LABEL_FACTOR = 1.35;
const AXIS_TEXT_GAP = 6;

const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_SLOP = 24;

interface PinchState { distance: number; angle: number; y: number }

/** Spread, angle and height of the midpoint of the first two fingers down. */
function readPinch(points: Map<number, { x: number; y: number }>): PinchState {
    const [a, b] = [...points.values()];
    return { distance: Math.hypot(b.x - a.x, b.y - a.y), angle: Math.atan2(b.y - a.y, b.x - a.x), y: (a.y + b.y) / 2 };
}

function parseColor(value: string, fallback: [number, number, number]): [number, number, number] {
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
    if (!hex) return fallback;
    const digits = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join('') : hex[1];
    return [0, 2, 4].map((i) => parseInt(digits.slice(i, i + 2), 16) / 255) as [number, number, number];
}

/** The 3D view: one WebGL2 ray-march per redraw, orbit with the pointer, zoom with the wheel. */
export function VolumeView({ volume, fieldScale, reflScale, visible }: VolumeViewProps) {
    const { box, boxRegion, maskRegion, look, hideBelow, stretch, field, dataVersion, resetViewToken, polar, boxRange } = volume;
    // In radar mode the box is drawn from the station's sweeps, not from MRMS levels.
    const polarMode = volume.station !== null;
    const stageRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const outlineRef = useRef<SVGPathElement | null>(null);
    const axisRef = useRef<SVGLineElement | null>(null);
    const tickRefs = useRef<Array<SVGTextElement | null>>([]);
    const northLineRef = useRef<SVGLineElement | null>(null);
    const northRef = useRef<SVGTextElement | null>(null);
    const size = useElementSize(stageRef);
    const rendererRef = useRef<VolumeRenderer | PolarVolumeRenderer | null>(null);
    const uploaded = useRef<{ data: PreparedVolume | PreparedPolar; fieldScale: FieldScale; reflScale: FieldScale } | null>(null);
    const camera = useRef<OrbitCamera>(DEFAULT_CAMERA);
    const dragging = useRef<{ x: number; y: number } | null>(null);
    const touches = useRef(new Map<number, { x: number; y: number }>());
    const pinch = useRef<PinchState | null>(null);
    const tapStart = useRef<{ x: number; y: number; time: number } | null>(null);
    const lastTap = useRef<{ x: number; y: number; time: number } | null>(null);
    const frame = useRef(0);
    const [failure, setFailure] = useState<string | null>(null);

    const dual = fieldInfo(field).dualPol;
    const prepared = useMemo(
        () => (!polarMode && box && boxRegion ? prepareVolume({ box, region: boxRegion, mask: maskRegion, fieldScale, reflScale }) : null),
        // dataVersion changes as levels arrive; the regions are mutated in place
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [polarMode, box, boxRegion, maskRegion, fieldScale, reflScale, dataVersion],
    );
    const preparedPolar = useMemo<PreparedPolar | null>(() => {
        if (!polarMode || !box || !polar || boxRange?.verdict === 'outside' || polar.field.length === 0) return null;
        return { site: polar.site, box, sizeKm: { x: box.widthM / 1000, y: box.heightM / 1000 }, field: polar.field, refl: polar.refl };
    }, [polarMode, box, polar, boxRange]);
    // The scene is as tall as the MRMS levels, so both sources share the axis and the slice heights.
    const model = useMemo(
        () => (polarMode ? levelModel(volumeLevels('reflectivity').map((l) => l.levelKm)) : boxRegion ? levelModel(boxRegion.levels.map((l) => l.levelKm)) : null),
        [polarMode, boxRegion],
    );

    const live = useRef({ prepared, preparedPolar, polarMode, model, look, hideBelow, stretch, dual, fieldScale, reflScale, visible, size });
    useEffect(() => {
        live.current = { prepared, preparedPolar, polarMode, model, look, hideBelow, stretch, dual, fieldScale, reflScale, visible, size };
    });

    const updateOverlay = useCallback((mats: CameraMatrices, scene: SceneBox, width: number, height: number, stretch: number) => {
        const at = (x: number, y: number, z: number) => projectPoint(mats.viewProj, [x, y, z], width, height);
        const { halfX: hx, halfY: hy, height: top } = scene;
        const floor: Array<[number, number]> = [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]];
        const projected = floor.map(([x, y]) => at(x, y, 0));
        const loop = projected.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join('') + 'Z';
        const posts = floor.map(([x, y], i) => `M${projected[i][0].toFixed(1)} ${projected[i][1].toFixed(1)}L${at(x, y, top)[0].toFixed(1)} ${at(x, y, top)[1].toFixed(1)}`).join('');
        outlineRef.current?.setAttribute('d', loop + posts);
        // The height axis stands on the corner nearest the left edge.
        let corner = 0;
        projected.forEach(([x], i) => { if (x < projected[corner][0]) corner = i; });
        const [cx, cy] = floor[corner];
        const base = at(cx, cy, 0), tip = at(cx, cy, top);
        const axis = axisRef.current;
        if (axis) {
            axis.setAttribute('x1', base[0].toFixed(1)); axis.setAttribute('y1', base[1].toFixed(1));
            axis.setAttribute('x2', tip[0].toFixed(1)); axis.setAttribute('y2', tip[1].toFixed(1));
        }
        AXIS_TICKS_KM.forEach((km, i) => {
            const label = tickRefs.current[i];
            if (!label) return;
            const [x, y] = at(cx, cy, km * stretch);
            label.setAttribute('x', (x - AXIS_TEXT_GAP).toFixed(1));
            label.setAttribute('y', y.toFixed(1));
            label.setAttribute('text-anchor', 'end');
            label.setAttribute('dominant-baseline', 'middle');
        });
        const arrow = Math.min(hx, hy) * 2 * NORTH_ARROW_FRACTION;
        const nA = at(0, hy, 0), nB = at(0, hy + arrow, 0), nT = at(0, hy + arrow * NORTH_LABEL_FACTOR, 0);
        const line = northLineRef.current;
        if (line) {
            line.setAttribute('x1', nA[0].toFixed(1)); line.setAttribute('y1', nA[1].toFixed(1));
            line.setAttribute('x2', nB[0].toFixed(1)); line.setAttribute('y2', nB[1].toFixed(1));
        }
        const north = northRef.current;
        if (north) { north.setAttribute('x', nT[0].toFixed(1)); north.setAttribute('y', nT[1].toFixed(1)); north.setAttribute('dominant-baseline', 'middle'); }
    }, []);

    const renderNow = useCallback(() => {
        const state = live.current;
        const canvas = canvasRef.current;
        const stage = stageRef.current;
        if (!canvas || !stage || !state.visible || state.size.width === 0 || state.size.height === 0) return;
        let renderer = rendererRef.current;
        if (!renderer) {
            try {
                renderer = state.polarMode ? new PolarVolumeRenderer(canvas) : new VolumeRenderer(canvas);
            } catch (error) {
                setFailure(error instanceof Error && /WebGL/.test(error.message) ? 'The 3D view needs WebGL 2.' : 'The 3D view could not start.');
                return;
            }
            rendererRef.current = renderer;
            uploaded.current = null;
        }
        const resolution = dragging.current ? DRAG_SCALE : Math.min(window.devicePixelRatio || 1, REST_MAX_DPR);
        // Reading polar sweeps costs more per pixel than a texture of cells, so that view draws a fixed pixel budget at most.
        const fit = state.polarMode ? Math.min(1, Math.sqrt(POLAR_MAX_PIXELS / (state.size.width * state.size.height * resolution * resolution))) : 1;
        const w = Math.max(1, Math.round(state.size.width * resolution * fit)), h = Math.max(1, Math.round(state.size.height * resolution * fit));
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        const style = getComputedStyle(stage);
        const bg = parseColor(style.getPropertyValue('--rv-plot-bg'), [0.02, 0.03, 0.07]);
        const land = parseColor(style.getPropertyValue('--rv-land'), [0.04, 0.08, 0.14]);
        const gl = renderer.gl;
        const data = state.polarMode ? state.preparedPolar : state.prepared;
        if (!data || !state.model) {
            gl.viewport(0, 0, w, h);
            gl.clearColor(bg[0], bg[1], bg[2], 1);
            gl.clear(gl.COLOR_BUFFER_BIT);
            return;
        }
        const last = uploaded.current;
        if (!last || last.data !== data || last.fieldScale !== state.fieldScale || last.reflScale !== state.reflScale) {
            if (renderer instanceof PolarVolumeRenderer) renderer.upload(data as PreparedPolar, state.fieldScale, state.reflScale);
            else renderer.upload(data as PreparedVolume, state.fieldScale, state.reflScale);
            uploaded.current = { data, fieldScale: state.fieldScale, reflScale: state.reflScale };
        }
        const scene: SceneBox = { halfX: data.sizeKm.x / 2, halfY: data.sizeKm.y / 2, height: (state.model.km[3] + TOP_MARGIN_KM) * state.stretch };
        const mats = cameraMatrices(camera.current, scene, state.size.width / state.size.height);
        renderer.draw({
            invViewProj: mats.invViewProj, look: state.look, hideBelow: state.hideBelow, stretch: state.stretch, dual: state.dual,
            gate: Math.max(VOLUME_DUALPOL_MASK_DBZ, state.hideBelow), model: state.model, bg, land,
        });
        updateOverlay(mats, scene, state.size.width, state.size.height, state.stretch);
    }, [updateOverlay]);

    const requestRender = useCallback(() => {
        if (frame.current) return;
        frame.current = requestAnimationFrame(() => { frame.current = 0; renderNow(); });
    }, [renderNow]);

    // Anything that changes what is drawn asks for one frame.
    useEffect(() => {
        requestRender();
    }, [requestRender, polarMode, prepared, preparedPolar, model, look, hideBelow, stretch, dual, fieldScale, reflScale, visible, size.width, size.height]);

    const previousReset = useRef(resetViewToken);
    useEffect(() => {
        if (previousReset.current === resetViewToken) return;
        previousReset.current = resetViewToken;
        camera.current = DEFAULT_CAMERA;
        requestRender();
    }, [resetViewToken, requestRender]);

    // Context loss: drop the renderer; the next frame builds a new one from the data we still hold.
    useLayoutEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const lost = (event: Event) => { event.preventDefault(); rendererRef.current = null; uploaded.current = null; };
        const restored = () => requestRender();
        canvas.addEventListener('webglcontextlost', lost);
        canvas.addEventListener('webglcontextrestored', restored);
        return () => {
            canvas.removeEventListener('webglcontextlost', lost);
            canvas.removeEventListener('webglcontextrestored', restored);
        };
    }, [requestRender]);

    // Wheel zoom needs a non-passive listener so the page does not scroll.
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const onWheel = (event: WheelEvent) => {
            event.preventDefault();
            camera.current = clampCamera({ ...camera.current, zoom: camera.current.zoom * (event.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP) });
            requestRender();
        };
        canvas.addEventListener('wheel', onWheel, { passive: false });
        return () => canvas.removeEventListener('wheel', onWheel);
    }, [requestRender]);

    // Another source draws with another program on a new canvas: the old renderer goes with the old canvas.
    useLayoutEffect(() => () => {
        rendererRef.current?.dispose();
        rendererRef.current = null;
        uploaded.current = null;
    }, [polarMode]);

    // Leaving: cancel the frame and give the GPU context back.
    useEffect(() => () => {
        cancelAnimationFrame(frame.current);
        frame.current = 0;
        rendererRef.current?.dispose();
        rendererRef.current = null;
    }, []);

    const releasePointer = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        if (!touches.current.delete(event.pointerId)) return;
        if (touches.current.size === 0) {
            dragging.current = null;
            delete event.currentTarget.dataset.dragging;
        } else {
            // One finger left: carry on orbiting from where it is, with no jump.
            const [rest] = [...touches.current.values()];
            dragging.current = { x: rest.x, y: rest.y };
            pinch.current = null;
        }
        requestRender();
    };
    const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        dragging.current = { x: event.clientX, y: event.clientY };
        event.currentTarget.dataset.dragging = 'true';
        if (touches.current.size === 2) pinch.current = readPinch(touches.current);
        if (event.pointerType === 'touch') {
            // Touch fires no reliable double-click, so a second quick tap in the same spot resets the view.
            const now = event.timeStamp, last = lastTap.current;
            if (touches.current.size === 1 && last && now - last.time < DOUBLE_TAP_MS && Math.hypot(event.clientX - last.x, event.clientY - last.y) < DOUBLE_TAP_SLOP) {
                camera.current = DEFAULT_CAMERA;
                lastTap.current = null;
            } else {
                lastTap.current = null;
                tapStart.current = { x: event.clientX, y: event.clientY, time: now };
            }
        }
        requestRender();
    };
    const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        const known = touches.current.get(event.pointerId);
        if (known) { known.x = event.clientX; known.y = event.clientY; }
        const start = tapStart.current;
        if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > DOUBLE_TAP_SLOP) tapStart.current = null;
        if (touches.current.size >= 2) {
            // Two fingers: spread to zoom, twist to turn, slide together to tilt.
            const now = readPinch(touches.current), before = pinch.current;
            pinch.current = now;
            if (!before) return;
            let twist = now.angle - before.angle;
            if (twist > Math.PI) twist -= 2 * Math.PI;
            else if (twist < -Math.PI) twist += 2 * Math.PI;
            const c = camera.current;
            camera.current = clampCamera({
                yaw: c.yaw + twist,
                pitch: c.pitch + (now.y - before.y) * ORBIT_SPEED,
                zoom: before.distance > 0 ? c.zoom * (now.distance / before.distance) : c.zoom,
            });
            requestRender();
            return;
        }
        const from = dragging.current;
        if (!from) return;
        camera.current = clampCamera({
            ...camera.current,
            yaw: camera.current.yaw + (event.clientX - from.x) * ORBIT_SPEED,
            pitch: camera.current.pitch + (event.clientY - from.y) * ORBIT_SPEED,
        });
        dragging.current = { x: event.clientX, y: event.clientY };
        requestRender();
    };
    const onPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        const start = tapStart.current;
        if (event.type === 'pointerup' && event.pointerType === 'touch' && start && touches.current.size === 1 && event.timeStamp - start.time < DOUBLE_TAP_MS) {
            lastTap.current = start;
        }
        tapStart.current = null;
        releasePointer(event);
    };
    const onDoubleClick = () => {
        camera.current = DEFAULT_CAMERA;
        requestRender();
    };

    let status = volume.station
        ? polarStatus(volume, boxRange, volume.scans[field] !== undefined, 'box')
        : volumeStatus(boxRegion, volume.scans[field] !== undefined, volume.timeNote);
    // Radar mode reads the mask from the same download, so only the MRMS path has a second scan to wait for.
    if (!volume.station && dual && maskRegion && !maskRegion.done && boxRegion?.done) {
        status = { text: `Loading reflectivity ${maskRegion.loaded + maskRegion.failed}/${maskRegion.levels.length} levels`, busy: true, warn: false };
    } else if (dual && boxRegion && !maskRegion && !status.busy && !status.warn) {
        status = { text: 'Finding the reflectivity scan', busy: true, warn: false };
    }

    return (
        <div ref={stageRef} className={styles.stage} hidden={!visible}>
            <canvas
                key={polarMode ? 'polar' : 'grid'}
                ref={canvasRef}
                className={`${styles.canvas} ${styles.orbit}`}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                onDoubleClick={onDoubleClick}
                role="img"
                aria-label="3D view of the radar volume. Drag to orbit, scroll or pinch to zoom, twist with two fingers to turn, double-click or double-tap to reset."
            />
            <svg className={styles.svg} aria-hidden="true">
                <path ref={outlineRef} className={styles.outline} />
                <line ref={axisRef} className={styles.axisLine} />
                {AXIS_TICKS_KM.map((km, i) => (
                    <text key={km} ref={(element) => { tickRefs.current[i] = element; }} className={styles.axisText}>{km} km</text>
                ))}
                <line ref={northLineRef} className={styles.axisLine} />
                <text ref={northRef} className={styles.northText}>N</text>
            </svg>
            {failure ? <div className={styles.message}>{failure}</div> : <span className={styles.chip} data-busy={status.busy} data-warn={status.warn}>{status.text}</span>}
            <LiveAnnouncer text={failure ? '' : status.announce ?? ''} />
            {!failure && <span className={styles.orbitHint}>
                <span className={styles.hintFine}>Drag to orbit · scroll to zoom · double-click to reset</span>
                <span className={styles.hintCoarse}>Drag to orbit · pinch to zoom · twist to turn · double-tap to reset</span>
            </span>}
        </div>
    );
}
