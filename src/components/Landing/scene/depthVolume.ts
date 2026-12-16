import type { OrbitCamera } from '@/components/Map/ui/radarVolume/volumeCamera';
import { DEFAULT_CAMERA, LandingVolumeView, clampCamera, colorBar, loadLandingVolume } from '../landingVolume';
import type { Scene } from './lifecycle';
import { ASSET, clockLabel, smoothstep, span, type StormPackMeta } from './shared';

/**
 * Level 4 of the depth dial: the dashboard's radar volume window (Profile and 3D tabs, orbit box, height axis, colour bar,
 * two sliders) around the dashboard's own WebGL volume renderer (landingVolume.ts), drawing the real MRMS 3D scan of the
 * storm at 8:00 PM.
 *
 * Going from level 3 to 4 is one continuous flight, in overlapping phases of a single motion:
 *   1. the flat map dollies in onto the 3D box (uniform, log-space zoom, the box centre gliding straight);
 *   2. the same box appears seen straight down, on the map's own ground colour;
 *   3. the camera tilts and turns into the orbit view;
 *   4. the window's chrome (panel, frame, tabs, sliders) materialises around it.
 * Progress is a critically damped spring (no overshoot), so a level change mid-flight re-targets from the current position
 * and velocity instead of restarting: scroll back halfway and it turns around smoothly. While a hand drives the dial (a drag,
 * or the scroll while pinned) the spring steps aside and the flight follows the dial's position 1:1 (scrub). Each phase is smoothstepped inside
 * its window so no phase edge kinks the motion. Reduced motion: a short cross-fade straight to the orbit view.
 * Orbit with the pointer, zoom with the wheel, double-click to reset.
 */

/** The volume's frame index in the pack (8:00 PM). */
const VOLUME_FRAME = 11;
/** The spring's response in seconds (Apple's damping-ratio/response pair, damping 1); the flight settles in about 1.1x this. */
const FLY_RESPONSE = 1.15;
const FADE_RESPONSE = 0.3;
/** The bird's-eye view shows echoes down to this (dBZ), close to the flat map's 8 dBZ floor, so the cross-fade matches. */
const FLY_HIDE_DBZ = 10;
/** The dial level the flight leaves from ("Follow the storm"); it lands one level later ("Go deeper"). */
const SCRUB_FROM = 2;
const ORBIT_SPEED = 0.01;
const WHEEL_STEP = 1.1;

const phase = (a: number, b: number, p: number) => smoothstep(span(a, b, p));
/** Shortest signed angle. */
const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** `view` is the flat map's projection (depth.ts), so the dolly lands on the same box the map drew. */
export function createDepthVolume(scene: Scene, opts: { sceneEl: HTMLElement; mapCanvas: HTMLCanvasElement; level: () => number; view: (m: StormPackMeta, width: number, height: number) => { X(lon: number): number; Y(lat: number): number } }) {
    const { sceneEl, mapCanvas } = opts;
    const glCanvas = scene.one<HTMLCanvasElement>('#vc');
    const overlay = scene.one<HTMLCanvasElement>('#vov');
    const stage = scene.one('#vs');
    const windowEl = scene.one('#vw');
    const chip = scene.one('#vchip');
    const response = scene.reduce ? FADE_RESPONSE : FLY_RESPONSE;

    let meta: StormPackMeta | null = null;
    let data: Awaited<ReturnType<typeof loadLandingVolume>> | null = null;
    let view: LandingVolumeView | null = null;
    let failed = false;
    let camera: OrbitCamera = { ...DEFAULT_CAMERA };
    let hideBelow = 30, stretch = 1.25;
    let drag: [number, number] | null = null;
    /** The spring: progress 0 (flat map) .. 1 (orbit view), its velocity, its goal, and the last step's time. */
    let progress = 0, velocity = 0, goal = 0, lastTime = 0;
    /** True while the dial's position, not the spring, sets the flight (see scrub). */
    let scrubbing = false;
    let frame = 0;

    const fail = (text: string) => { failed = true; chip.textContent = text; };
    const ensureView = () => {
        if (view || failed || !data) return view;
        try { view = new LandingVolumeView(glCanvas, overlay, data); } catch { fail('The 3D view needs WebGL 2.'); }
        return view;
    };

    /** Advances the critically damped spring toward the goal; true while it is still moving. */
    const step = (now: number) => {
        const dt = lastTime ? Math.min(1 / 30, (now - lastTime) / 1000) : 1 / 60;
        lastTime = now;
        const omega = (2 * Math.PI) / response, substeps = 4, h = dt / substeps;
        for (let i = 0; i < substeps; i++) {
            velocity += (omega * omega * (goal - progress) - 2 * omega * velocity) * h;
            progress += velocity * h;
        }
        if (Math.abs(goal - progress) < 1e-4 && Math.abs(velocity) < 1e-3) {
            progress = goal;
            velocity = 0;
            lastTime = 0;
            return false;
        }
        return true;
    };

    /** The flat map's transform that lands its 3D box where the bird's-eye view draws the floor: uniform scale, so it never stretches. */
    const dollyMap = (v: LandingVolumeView, top: OrbitCamera, amount: number, stageW: number, stageH: number) => {
        if (!meta || amount <= 0) { mapCanvas.style.transform = ''; return; }
        const floor = v.floorRect(top, stretch, stageW, stageH);
        const stageBox = stage.getBoundingClientRect(), sceneBox = sceneEl.getBoundingClientRect();
        const [west, east, south, north] = meta.vbox;
        const { X, Y } = opts.view(meta, sceneEl.clientWidth, sceneEl.clientHeight);
        const x0 = X(west), x1 = X(east), y0 = Y(north), y1 = Y(south);
        const scale = Math.pow(floor.w / (x1 - x0), amount);
        const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
        const gx = cx + (stageBox.left - sceneBox.left + floor.x + floor.w / 2 - cx) * amount;
        const gy = cy + (stageBox.top - sceneBox.top + floor.y + floor.h / 2 - cy) * amount;
        mapCanvas.style.transform = `translate(${(gx - cx * scale).toFixed(2)}px,${(gy - cy * scale).toFixed(2)}px) scale(${scale.toFixed(4)})`;
    };

    const render = (now?: number) => {
        frame = 0;
        const moving = progress !== goal || velocity !== 0 ? step(now ?? performance.now()) : false;
        const v = ensureView();
        const stageW = stage.clientWidth, stageH = stage.clientHeight;
        // the flight needs the view; without it (loading, no WebGL, reduced motion) the window just fades
        const top = v && stageW && stageH && !scene.reduce ? v.topCamera(stretch, stageW, stageH) : null;
        const p = progress;
        const dolly = top ? phase(0, 0.55, p) : 0;
        const content = top ? phase(0.3, 0.55, p) : phase(0, 1, p);
        const tilt = top ? phase(0.4, 1, p) : 1;
        const chrome = top ? phase(0.6, 1, p) : 1;

        windowEl.style.opacity = top ? (p > 0.001 ? '1' : '0') : String(content);
        windowEl.style.setProperty('--vw-chrome', chrome.toFixed(3));
        glCanvas.style.opacity = overlay.style.opacity = top ? content.toFixed(3) : '';
        if (v && top) dollyMap(v, top, dolly, stageW, stageH);
        else mapCanvas.style.transform = '';
        if (v && content > 0 && stageW && stageH) {
            // the user's zoom is relative to the view that fits this stage
            const orbit = { ...camera, zoom: camera.zoom * v.fitZoom(stretch, stageW, stageH) };
            const from = top ?? orbit;
            const cam: OrbitCamera = {
                yaw: from.yaw + wrapAngle(orbit.yaw - from.yaw) * tilt,
                pitch: from.pitch + (orbit.pitch - from.pitch) * tilt,
                zoom: from.zoom * Math.pow(orbit.zoom / from.zoom, tilt),
            };
            v.draw({ camera: cam, hideBelow: FLY_HIDE_DBZ + (hideBelow - FLY_HIDE_DBZ) * tilt, stretch, chrome: tilt, plot: chrome }, stageW, stageH);
        }
        if (moving) frame = scene.frame(render);
    };
    const requestRender = () => { if (!frame) frame = scene.frame(render); };

    const wire = () => {
        const { signal } = scene;
        scene.onResize(stage, requestRender);
        glCanvas.addEventListener('pointerdown', e => {
            glCanvas.setPointerCapture(e.pointerId);
            drag = [e.clientX, e.clientY];
            glCanvas.classList.add('drag');
        }, { signal });
        glCanvas.addEventListener('pointermove', e => {
            if (!drag) return;
            camera = clampCamera({ ...camera, yaw: camera.yaw + (e.clientX - drag[0]) * ORBIT_SPEED, pitch: camera.pitch + (e.clientY - drag[1]) * ORBIT_SPEED });
            drag = [e.clientX, e.clientY];
            requestRender();
        }, { signal });
        const release = () => { drag = null; glCanvas.classList.remove('drag'); };
        glCanvas.addEventListener('pointerup', release, { signal });
        glCanvas.addEventListener('pointercancel', release, { signal });
        glCanvas.addEventListener('wheel', e => {
            e.preventDefault();
            camera = clampCamera({ ...camera, zoom: camera.zoom * (e.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP) });
            requestRender();
        }, { passive: false, signal });
        glCanvas.addEventListener('dblclick', () => { camera = { ...DEFAULT_CAMERA }; requestRender(); }, { signal });
        scene.one<HTMLInputElement>('#vr1').addEventListener('input', e => {
            hideBelow = Number((e.target as HTMLInputElement).value);
            scene.one('#vo1').textContent = `${hideBelow} dBZ`;
            requestRender();
        }, { signal });
        scene.one<HTMLInputElement>('#vr2').addEventListener('input', e => {
            stretch = Number((e.target as HTMLInputElement).value);
            scene.one('#vo2').textContent = `${stretch}×`;
            requestRender();
        }, { signal });
    };

    scene.onDispose(() => view?.dispose());

    return {
        /** The dial's level changed: fly toward the 3D view at level 4, back to the map otherwise (not while scrubbed). */
        levelChanged() {
            if (scrubbing) return;
            goal = opts.level() === 3 ? 1 : 0;
            requestRender();
        },
        /**
         * The dial's continuous position while a hand drives it (a drag, or the scroll while pinned): between "Follow the
         * storm" (2) and "Go deeper" (3) the flight stands at that share of the way, frame for frame. null hands the
         * flight back to the spring, which carries on from where the hand left it. Reduced motion keeps its cross-fade.
         */
        scrub(position: number | null) {
            if (position === null || scene.reduce) {
                scrubbing = false;
                this.levelChanged();
                return;
            }
            scrubbing = true;
            progress = goal = span(SCRUB_FROM, SCRUB_FROM + 1, position);
            velocity = 0;
            lastTime = 0;
            requestRender();
        },
        /** The storm pack is in: label the view, start loading the volume, wire the controls. */
        init(m: StormPackMeta) {
            meta = m;
            chip.textContent = `MRMS 3D reflectivity ${clockLabel(m.base, m.tz, 300 + VOLUME_FRAME * 300)} ${m.tzn}, 33 heights`;
            const [west, east, south, north] = m.vbox;
            loadLandingVolume(`${ASSET}volume-2023-03-25`, { west, east, south, north }).then(volume => {
                if (!scene.alive()) return;
                data = volume;
                scene.one('#vcb').style.background = colorBar(volume, 20, 70);
                requestRender();
            }, () => fail('The 3D scan did not load.'));
            wire();
            requestRender();
        },
    };
}
