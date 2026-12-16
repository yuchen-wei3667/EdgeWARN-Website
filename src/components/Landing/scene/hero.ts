import { canvasRatio, context2d, type Scene } from './lifecycle';
import { ASSET, drawNwsPolygon, isPhenomenon } from './shared';

/**
 * Hero replay: the Mayfield (Quad-State) supercell, Dec 10 2021, around touchdown. Baked, nothing live: a radar video
 * (VP9, H.264 fallback) that starts loading after the page has loaded, plus one JSON of NWS warning polygons drawn on a
 * canvas so they stay sharp at any pixel density. The video loops with a pause at the end, and only plays while visible.
 */

/** public/landing/mayfield-replay.json. Times are minutes; shapes are SVG paths in video pixels. */
interface Replay {
    fps?: number;
    frames: number[];
    touchdown: number;
    /** Video size, and the focus point kept in view. */
    w: number;
    h: number;
    fx: number;
    fy: number;
    warnings: Array<[string, number, number, string]>;
}

const HOLD_MS = 2500;
/** How much wider than the stage the radar is drawn, so the storm can sit right of the headline. */
const OVERSCAN = 1.25;
/** Below this viewport width (px) the hero copy sits at the bottom (landing.css, max-width:760px). */
const PHONE_BELOW = 761;
interface NetworkInformation { saveData?: boolean }

export function mountHero(scene: Scene): void {
    const map = scene.one('.map');
    const video = scene.one<HTMLVideoElement>('#radar');
    const canvas = scene.one<HTMLCanvasElement>('#overlay');
    const ctx = context2d(canvas);
    let fps = 12;
    let replay: Replay | null = null;
    let warnings: Array<{ ph: string; begins: number; ends: number; path: Path2D }> = [];
    let width = 0, height = 0, ratio = 1, frame = 0, visible = true, holding = 0;
    /** scale (CSS px per video px), offset x, offset y */
    let view: [number, number, number] = [1, 0, 0];

    const draw = () => {
        if (!replay) return;
        const [s, ox, oy] = view, minute = replay.frames[frame], px = 1 / s;
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        ctx.clearRect(0, 0, width, height);
        ctx.setTransform(ratio * s, 0, 0, ratio * s, ratio * ox, ratio * oy);
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        for (const w of warnings) {
            if (minute < w.begins || minute >= w.ends || !isPhenomenon(w.ph)) continue;
            drawNwsPolygon(ctx, w.ph, 2 * px, w.path, px);
        }
    };
    const layout = () => {
        ratio = canvasRatio();
        width = map.clientWidth;
        height = map.clientHeight;
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
        if (!replay) return;
        const s = Math.max(width / replay.w, height / replay.h) * OVERSCAN;
        /* Phones: the copy runs full width under a dimmed map (landing.css), so the storm sits in the middle of the screen. */
        const phone = window.innerWidth < PHONE_BELOW;
        const oy = Math.min(0, Math.max(height - replay.h * s, height * 0.5 - replay.fy * s));
        const ox = Math.min(0, Math.max(width - replay.w * s, width * (phone ? 0.5 : 0.64) - replay.fx * s));
        view = [s, ox, oy];
        video.style.cssText = `opacity:1;left:${ox}px;top:${oy}px;width:${replay.w * s}px;height:${replay.h * s}px`;
        draw();
    };
    const show = (next: number) => {
        if (!replay) return;
        next = Math.max(0, Math.min(replay.frames.length - 1, next));
        if (next !== frame) { frame = next; draw(); }
    };
    const onVideoFrame: VideoFrameRequestCallback = (_now, metadata) => {
        if (!scene.alive()) return;
        show(Math.floor(metadata.mediaTime * fps + 0.01));
        video.requestVideoFrameCallback(onVideoFrame);
    };
    const tick = () => {
        if (!video.paused) show(Math.floor(video.currentTime * fps + 0.01));
        scene.frame(tick);
    };
    const play = () => { if (visible && !holding && video.dataset.ready) video.play().catch(() => {}); };

    video.addEventListener('ended', () => {
        holding = scene.after(HOLD_MS, () => {
            holding = 0;
            video.currentTime = 0;
            show(0);
            play();
        });
    }, { signal: scene.signal });
    scene.onIntersect(map, entry => {
        visible = entry.isIntersecting;
        if (visible) play(); else video.pause();
    });

    void (async () => {
        try { replay = await (await fetch(`${ASSET}mayfield-replay.json`)).json() as Replay; } catch { return; }
        if (!scene.alive()) return;
        fps = replay.fps || 12;
        warnings = replay.warnings.map(([ph, begins, ends, path]) => ({ ph, begins, ends, path: new Path2D(path) }));
        frame = Math.max(0, replay.frames.findIndex(m => m >= replay!.touchdown));   // the poster is the touchdown scan
        scene.onResize(map, layout);
        layout();
        const connection = (navigator as Navigator & { connection?: NetworkInformation }).connection;
        if (scene.reduce || connection?.saveData) return;
        const start = () => {
            video.innerHTML = `<source src="${ASSET}mayfield-radar.webm" type='video/webm; codecs="vp09.00.40.08"'><source src="${ASSET}mayfield-radar.mp4" type="video/mp4">`;
            video.preload = 'auto';
            video.load();
            video.addEventListener('canplaythrough', () => { video.dataset.ready = '1'; play(); }, { once: true, signal: scene.signal });
            if ('requestVideoFrameCallback' in video) video.requestVideoFrameCallback(onVideoFrame);
            else scene.frame(tick);
        };
        if (document.readyState === 'complete') start();
        else scene.onWindow('load', start, { once: true });
    })();

    mountHeroScroll(scene);
}

/**
 * The hero hands over to the page as it scrolls away: the headline lifts and fades, the radar zooms slightly, a veil rises
 * over it, and the nav takes its solid background once the hero is gone.
 */
function mountHeroScroll(scene: Scene): void {
    const nav = scene.one('nav.top');
    const track = scene.one('.seq');
    const hero = scene.one('.hero');
    const veil = scene.one('.veil');
    const zoom = scene.one('.map .zoom');
    let ticking = false;
    const update = () => {
        ticking = false;
        const range = Math.max(1, track.offsetHeight - window.innerHeight);
        const p = Math.min(1, Math.max(0, window.scrollY / range));
        nav.classList.toggle('scrolled', window.scrollY > range - 40);
        if (scene.reduce) return;
        hero.style.opacity = String(Math.max(0, 1 - p * 1.8));
        hero.style.transform = `translate3d(0,${(-p * 6).toFixed(2)}rem,0)`;
        veil.style.transform = `translate3d(0,${((1 - p) * 100).toFixed(2)}%,0)`;
        zoom.style.transform = `scale(${(1.02 + p * 0.08).toFixed(4)})`;
        hero.inert = p > 0.55;
    };
    scene.onWindow('scroll', () => {
        if (!ticking) { ticking = true; scene.frame(update); }
    }, { passive: true });
    scene.onWindow('resize', update);
    update();
}
