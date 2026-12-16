import { canvasRatio, context2d, type Scene } from './lifecycle';
import { afterFonts, scrollSteps, stackSteps } from './scroll';
import {
    ASSET, KM_PER_DEG_LAT, KM_PER_DEG_LON, clockLabel, coverBox, drawNwsPolygon, drawStormProbField, drawStormProbLegend, frameEase, loadStormProb, pointInRing,
    radarFrameCanvas, smoothstep, span, stormPack, toRad, traceRing, type PackWarning, type StormPackMeta, type StormProbRun,
} from './shared';
import { createDepthVolume } from './depthVolume';

/**
 * 1 Depth dial: one real storm (Rolling Fork to Silver City, Mississippi, March 24 2023) at four levels of detail, from
 * "tell me what to do" to a 3D radar volume. The dial and its four buttons pick the level; on a wide, tall screen the
 * section pins to the viewport and the scroll walks the levels, after an intro where the title rises in and lifts away.
 */

const LEVELS: ReadonlyArray<[title: string, text: string]> = [
    ['A warning, in plain words.', 'Tornado Warning for Rolling Fork. Take shelter now. This is the real National Weather Service warning from that evening, issued minutes before the first tornado reports came in. For most people that is the whole job, so it is the first thing EdgeWARN shows.'],
    ['Then see why.', 'Radar shows an isolated supercell racing northeast across the Mississippi Delta, headed for town. Colors run from light rain to the strongest cores.'],
    ['Follow the storm itself.', 'The cell is outlined and followed frame by frame. StormProb shades where it is likely to pass in the next hour: the share of 20 simulated storms that cover each spot. Tornado reports appear as they came in.'],
    ['Or go deeper.', 'Lift the radar off the map into the dashboard\'s own 3D viewer. This is the real MRMS 3D scan from that minute, 33 heights from half a kilometer to 19 km, so the storm stands as tall as radar measured it. Drag to turn it, hide the weak echoes, or stretch it upward.'],
];
/** The layer list beside the scene: name, first level it shows at, colour, audience. */
const LAYERS: ReadonlyArray<[name: string, level: number, colour: string, audience: string]> = [
    ['NWS warnings', 0, 'var(--warn)', 'Everyone'],
    ['Live radar', 1, '#34d399', 'Everyone'],
    ['Storm outline and StormProb field', 2, 'var(--cyan)', 'Everyone'],
    ['Tornado reports', 2, '#f472b6', 'Everyone'],
    ['Radar in 3D', 3, 'var(--pro)', 'Enthusiasts'],
];
/** Share of the pinned track spent on the intro: 80svh of a 320svh track (landing.css #depth.pinned). */
const INTRO_SHARE = 0.25;
/** Narrowest scene worth pinning (px); below it the section scrolls normally. */
const PIN_MIN_WIDTH = 560;
/** The storm box's own aspect: the scene's on wide screens. A phone's taller scene crops the box (sceneView) instead of stretching it. */
const SCENE_ASPECT = 1.472;

/** The storm box on a `width` x `height` scene, cropped around the home town when the scene is taller than the box. */
const sceneView = (m: StormPackMeta, width: number, height: number) => coverBox(m.box, SCENE_ASPECT, width, height, [m.towns[0][1], m.towns[0][2]]);
/** The dial glide's spring: angular frequency for a .35 s response, and where (in ωt) it counts as settled. */
const DIAL_OMEGA = (2 * Math.PI) / 0.35;
const DIAL_SETTLE = 9;

export function mountDepth(scene: Scene): void {
    scene.one('#layers').innerHTML = LAYERS.map(([name, level, colour, audience]) => `<li style="--c:${colour}" data-min="${level}"><i></i>${name}<em>${audience}</em></li>`).join('');
    // phones: every level's words as a step under the sticky scene (stackSteps below); hidden elsewhere
    scene.one('#dsteps').innerHTML = LEVELS.map(([title, text]) => `<li><div><h3>${title}</h3><p>${text}</p></div></li>`).join('');
    const stepEls = scene.all('#dsteps li');
    const dial = scene.one<HTMLInputElement>('#dial');
    const sceneEl = scene.one('#scene');
    const stopRow = scene.one('#stops');
    const stops = scene.all<HTMLButtonElement>('#stops button');
    const copy = scene.one('#dcopy');
    let level = -1;

    /** The scroll's continuous level while pinned, which the map's layers follow; null otherwise. */
    let position: number | null = null;
    const map = createDepthMap(scene, () => level, () => position);
    const volume = createDepthVolume(scene, { sceneEl, mapCanvas: map.canvas, level: () => level, view: sceneView });

    /* The dial's thumb moves continuously: it follows the pointer while dragged and the scroll while pinned, and glides
       to a level it was sent to (button, key, release) on Apple's critically damped spring (response .35 s). A new glide
       starts from wherever the thumb is, so it can be redirected mid-flight. */
    let dragging = false, glideFrame = 0;
    const showDial = (value: number) => { dial.value = value.toFixed(3); };
    const glideTo = (target: number) => {
        window.cancelAnimationFrame(glideFrame);
        glideFrame = 0;
        const from = Number(dial.value);
        if (scene.reduce || from === target) { showDial(target); return; }
        const start = performance.now();
        const tick = (now: number) => {
            const wt = DIAL_OMEGA * (now - start) / 1000, settled = wt >= DIAL_SETTLE;
            showDial(settled ? target : target + (from - target) * (1 + wt) * Math.exp(-wt));
            glideFrame = settled ? 0 : scene.frame(tick);
        };
        glideFrame = scene.frame(tick);
    };

    const setLevel = (next: number, animate: boolean) => {
        if (next === level) return;
        level = next;
        dial.setAttribute('aria-valuetext', stops[next].textContent ?? '');
        sceneEl.dataset.l = String(next);
        map.redraw();
        volume.levelChanged();
        scene.all('#layers li').forEach(li => li.classList.toggle('on', Number(li.dataset.min) <= next));
        stops.forEach((b, i) => b.setAttribute('aria-pressed', String(i === next)));
        stopRow.style.setProperty('--i', String(next));   // the phone pill's thumb (landing.css .stops-thumb)
        stepEls.forEach((li, i) => li.classList.toggle('on', i === next));
        scene.one('#dh').textContent = LEVELS[next][0];
        scene.one('#dp').textContent = LEVELS[next][1];
        if (animate && !scene.reduce) {
            // the landing's spring (--spring in landing.css), so the copy settles like the thumbs and toggles
            const spring = getComputedStyle(copy).getPropertyValue('--spring').trim() || 'cubic-bezier(.22,1,.36,1)';
            copy.animate([{ opacity: 0.3, transform: 'translateY(0.375rem)' }, { opacity: 1, transform: 'none' }], { duration: 500, easing: spring });
        }
    };

    /* Pinning. The intro: the title and lede rise in, centred and full size, as the section arrives, then lift away while
       the scene, dial and copy rise in for the levels. Tied 1:1 to the scroll, so it reverses with it. */
    const section = scene.one('#depth');
    const inner = scene.one('#depth > .in');
    const head = scene.one('#depth .dhead');
    const body = scene.one('#depth .depth');
    const sceneColumn = scene.one('#depth .depth > div');
    const steps = scrollSteps(scene, section, LEVELS.length, INTRO_SHARE);
    let pinned = false;

    const intro = () => {
        if (!pinned) {
            for (const el of [head, body]) el.style.opacity = el.style.transform = '';
            body.inert = false;
            return;
        }
        const { top, range } = steps.track();
        const scrolled = window.scrollY - top, viewport = window.innerHeight, introLength = range * INTRO_SHARE;
        const headIn = smoothstep(span(-0.75 * viewport, -0.15 * viewport, scrolled));
        const headOut = smoothstep(span(0.3 * introLength, 0.75 * introLength, scrolled));
        const bodyIn = smoothstep(span(0.5 * introLength, introLength, scrolled));
        head.style.opacity = (headIn * (1 - headOut)).toFixed(3);
        head.style.transform = `translate3d(0,${((1 - headIn) * 2 - headOut * 2).toFixed(3)}rem,0)`;
        body.style.opacity = bodyIn.toFixed(3);
        body.style.transform = `translate3d(0,${((1 - bodyIn) * 1.5).toFixed(3)}rem,0)`;
        body.inert = bodyIn < 0.05;
    };
    const fromScroll = () => {
        intro();
        const next = pinned ? steps.position() : null;
        if (next !== position) {
            if (next === null && !dragging) glideTo(level);   // unpinned: no scroll to follow, so settle on the level
            position = next;
            map.redraw();
            // pinned, the scroll walks the 3D flight (a pinned drag scrolls too); unpinned, the spring or the drag has it
            if (position !== null || !dragging) volume.scrub(position);
        }
        if (position !== null && !dragging) showDial(position);
        if (pinned) setLevel(steps.at(), true);
    };
    /* Pin only when the scene can be at least PIN_MIN_WIDTH wide with the dial and the copy column inside one viewport
       (the title is out of the flow while pinned). */
    const updatePin = () => {
        const want = scene.pinQuery.matches && !scene.reduce;
        pinned = false;
        intro();
        sceneEl.style.removeProperty('--sw');
        section.classList.toggle('pinned', want);
        if (want) {
            const padBottom = parseFloat(getComputedStyle(inner).paddingBottom);
            const headSpace = body.getBoundingClientRect().top - inner.getBoundingClientRect().top;
            const dialHeight = sceneColumn.getBoundingClientRect().bottom - sceneEl.getBoundingClientRect().bottom;
            const room = window.innerHeight - headSpace - padBottom;
            const sceneWidth = Math.floor(Math.min(sceneColumn.clientWidth, (room - dialHeight) * SCENE_ASPECT));
            if (sceneWidth >= PIN_MIN_WIDTH && copy.offsetHeight <= room) {
                sceneEl.style.setProperty('--sw', `${sceneWidth}px`);
                pinned = true;
            } else {
                section.classList.remove('pinned');
            }
        }
        fromScroll();
    };
    let pinFrame = 0;
    const updatePinSoon = () => { if (!pinFrame) pinFrame = scene.frame(() => { pinFrame = 0; updatePin(); }); };

    const settle = (next: number) => { setLevel(next, true); glideTo(next); };
    /** Sends the dial to level i: pinned, the scroll glides there and the thumb follows it; on phones the scroll brings that
        level's words up under the scene; otherwise the thumb glides. */
    const pick = (i: number) => {
        const next = Math.min(LEVELS.length - 1, Math.max(0, i));
        if (pinned) { steps.go(next); return; }
        if (stack.active()) { stack.go(next); return; }
        settle(next);
    };
    const { signal } = scene;
    dial.addEventListener('pointerdown', () => { dragging = true; window.cancelAnimationFrame(glideFrame); glideFrame = 0; }, { signal });
    const release = () => {
        if (!dragging) return;
        dragging = false;
        // the snap: pinned, the smooth scroll carries the flight on; unpinned, the spring takes it from where the hand left it
        if (!pinned) volume.scrub(null);
        pick(Math.round(Number(dial.value)));
    };
    scene.onWindow('pointerup', release);
    scene.onWindow('pointercancel', release);
    /* While dragged the thumb stays under the pointer, the level changes as it crosses each half-way point, and between
       "Follow the storm" and "Go deeper" the 3D flight stands where the thumb is. Pinned, the page scrolls with the thumb
       1:1, so the scroll and the dial never disagree. */
    dial.addEventListener('input', () => {
        const value = Number(dial.value);
        if (pinned) { steps.follow(value); return; }
        setLevel(Math.round(value), true);
        volume.scrub(value);
    }, { signal });
    dial.addEventListener('change', () => { if (!dragging) pick(Math.round(Number(dial.value))); }, { signal });
    // A continuous range would step by hundredths: keys move one level instead.
    const KEY_STEPS: Record<string, number> = { ArrowRight: 1, ArrowUp: 1, PageUp: 1, ArrowLeft: -1, ArrowDown: -1, PageDown: -1 };
    dial.addEventListener('keydown', e => {
        const to = e.key === 'Home' ? 0 : e.key === 'End' ? LEVELS.length - 1 : e.key in KEY_STEPS ? level + KEY_STEPS[e.key] : null;
        if (to === null) return;
        e.preventDefault();
        pick(to);
    }, { signal });
    stops.forEach((button, i) => button.addEventListener('click', () => pick(i), { signal }));
    scene.onDispose(() => window.cancelAnimationFrame(glideFrame));
    setLevel(0, false);
    showDial(0);
    const stack = stackSteps(scene, scene.one('#depth .dstick'), stepEls, settle, { dwell: true });
    scene.pinQuery.addEventListener('change', updatePin, { signal: scene.signal });
    scene.onWindow('scroll', fromScroll, { passive: true });
    scene.onWindow('resize', updatePinSoon);
    updatePin();
    afterFonts(scene, updatePin);

    void (async () => {
        try {
            const { meta, bytes } = await stormPack('storm-2023-03-25');
            if (!scene.alive()) return;
            const [w, h] = meta.radar;
            // the still shows the scan nearest tf; scans are not blended, since the storm moves between them and would show twice
            const still = Math.min(meta.frames - 1, Math.max(0, Math.round(meta.tf)));
            const radar = radarFrameCanvas(bytes, still * w * h, w, h);
            const stormProb = await loadStormProb(`${ASSET}stormprob-2023-03-25.json`);
            if (!scene.alive()) return;
            for (const warning of meta.warnings) warning.place = townsIn(meta, warning);
            map.setData(meta, radar, stormProb);
            volume.init(meta);
        } catch {
            scene.one('#sfail').hidden = false;
        }
    })();
}

/** Up to three towns inside a warning: "A", "A and B", "A, B and C". */
function townsIn(meta: StormPackMeta, warning: PackWarning): string {
    const names = meta.towns.filter(([, lon, lat]) => pointInRing(lon, lat, warning.ring)).map(([name]) => name).slice(0, 3);
    return names.reduce((text, name, i) => text + (i ? (i === names.length - 1 ? ' and ' : ', ') : '') + name, '');
}

/** The latitude the storm-motion message measures distances at (the artifact's value). */
const MOTION_REF_LAT = 36.6;
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const FADE = 0.14;
type Layers = { radar: number; town: number; cells: number; reports: number };

/**
 * The flat map of the depth scene: one still minute (8:02 PM) of radar, the NWS warning, the storm outline, its StormProb
 * field and tornado reports, each layer easing in or out with the level. Also writes the clock and the plain-words
 * warning card. Draws only while on screen and only when something changed.
 */
function createDepthMap(scene: Scene, level: () => number, position: () => number | null) {
    const canvas = scene.one<HTMLCanvasElement>('#sc');
    const ctx = context2d(canvas);
    const plain = scene.one('#plain');
    const clock = scene.one('#sclock');
    let meta: StormPackMeta | null = null;
    let radar: HTMLCanvasElement | null = null;
    let stormProb: StormProbRun | null = null;
    let width = 0, height = 0, ratio = 1, visible = false, dirty = true, plainKey = '', lastDraw = 0;
    const shown: Layers = { radar: 0, town: 0, cells: 0, reports: 0 };
    /* the radar stays on at level 3: the flight to the 3D view zooms the flat map before the window fades in over it */
    const target = (): Layers => {
        const x = position();
        if (x !== null) {
            const radar = span(0, 1, x), tracking = span(0, 1, 1 - Math.abs(x - 2));
            return { radar, town: Math.min(radar, span(0, 1, 3 - x)), cells: tracking, reports: tracking };
        }
        const l = level();
        return { radar: +(l >= 1), town: +(l >= 1 && l < 3), cells: +(l === 2), reports: +(l === 2) };
    };
    const settled = () => {
        const t = target();
        return (Object.keys(shown) as Array<keyof Layers>).every(k => shown[k] === t[k]);
    };

    const draw = (m: StormPackMeta, now: number) => {
        dirty = false;
        const t = target();
        // under the scroll the layers track it 1:1; a dial or button change eases
        const ease = scene.reduce || position() !== null ? 1 : frameEase(FADE, now, lastDraw);
        for (const k of Object.keys(shown) as Array<keyof Layers>) {
            shown[k] += (t[k] - shown[k]) * ease;
            if (Math.abs(t[k] - shown[k]) < 0.01) shown[k] = t[k];
        }
        const [W, S, E, N] = m.box;
        const { X, Y } = sceneView(m, width, height);
        const seconds = 300 + m.tf * 300;
        // the scan nearest tf: the radar still (built in setData's caller) and the StormProb cycle both use it
        const frame = Math.min(15, Math.max(0, Math.round(m.tf)));
        const fontSize = Math.max(11, Math.min(13, width / 52));
        const [townName, townLon, townLat] = m.towns[0];
        const font = scene.font;

        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#0a1224';
        ctx.fillRect(0, 0, width, height);
        ctx.strokeStyle = '#1a2a4c';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (const ring of m.counties) ring.forEach(([lon, lat], k) => (k ? ctx.lineTo(X(lon), Y(lat)) : ctx.moveTo(X(lon), Y(lat))));
        ctx.stroke();

        if (radar && shown.radar > 0) {
            ctx.imageSmoothingEnabled = true;
            ctx.globalAlpha = shown.radar * 0.92;
            ctx.drawImage(radar, X(W), Y(N), X(E) - X(W), Y(S) - Y(N));
            ctx.globalAlpha = 1;
        }

        // tornado warnings in force, and the one the plain card describes: covering the town if any, else the newest
        let active: PackWarning | null = null;
        const tornadoLast = m.warnings.slice().sort((a, b) => Number(a.ph === 'TO') - Number(b.ph === 'TO'));
        for (const warning of tornadoLast) {
            if (seconds < warning.issue || seconds > warning.expire || warning.ph !== 'TO') continue;
            const better = !active || (Number(pointInRing(townLon, townLat, warning.ring)) - Number(pointInRing(townLon, townLat, active.ring)) || warning.issue - active.issue) > 0;
            if (better) active = warning;
            traceRing(ctx, warning.ring, X, Y);
            ctx.closePath();
            drawNwsPolygon(ctx, 'TO', 3);
        }

        const cell = m.cells[frame];
        const cycle = stormProb?.cycles.find(c => c.frame === frame) ?? null;
        if (shown.cells > 0) {
            ctx.globalAlpha = shown.cells;
            ctx.strokeStyle = 'rgba(255,255,255,.75)';
            ctx.lineWidth = 2;
            ctx.setLineDash([1, 7]);
            ctx.lineCap = 'round';
            ctx.beginPath();
            m.cells.slice(0, frame + 1).forEach((c, k) => (k ? ctx.lineTo(X(c.lon), Y(c.lat)) : ctx.moveTo(X(c.lon), Y(c.lat))));
            ctx.stroke();
            ctx.setLineDash([]);
            if (cycle) drawStormProbField(ctx, cycle, cell.lat, X, Y);
            traceRing(ctx, cell.ring, X, Y);
            ctx.closePath();
            ctx.fillStyle = 'rgba(255,255,255,.05)';
            ctx.fill();
            ctx.strokeStyle = '#fff';
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.globalAlpha = 1;
        }
        if (shown.reports > 0) {
            for (const report of m.reports) {
                if (report.t > seconds || report.type !== 'T') continue;
                ctx.globalAlpha = shown.reports;
                ctx.fillStyle = '#f472b6';
                ctx.strokeStyle = '#fff';
                ctx.lineWidth = 2.5;
                ctx.beginPath();
                ctx.arc(X(report.lon), Y(report.lat), fontSize * 0.55, 0, 7);
                ctx.fill();
                ctx.stroke();
                ctx.globalAlpha = 1;
            }
        }

        ctx.textBaseline = 'alphabetic';
        ctx.lineJoin = 'round';
        m.towns.forEach(([name, lon, lat], k) => {
            const home = k === 0, alpha = home ? 1 : shown.town * 0.8;
            if (alpha <= 0) return;
            ctx.globalAlpha = alpha;
            ctx.fillStyle = home ? '#fff' : '#c3cfde';
            ctx.strokeStyle = '#060c1a';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.arc(X(lon), Y(lat), home ? fontSize * 0.5 : 2.5, 0, 7);
            ctx.fill();
            ctx.stroke();
            ctx.font = `${home ? 700 : 600} ${fontSize}px ${font}`;
            const text = home ? `Your town: ${name}` : name;
            // a name that would run off the right edge (a phone's cropped scene) goes left of its dot
            const flip = X(lon) + fontSize + ctx.measureText(text).width > width - 4;
            const tx = flip ? X(lon) - fontSize : X(lon) + fontSize;
            ctx.textAlign = flip ? 'right' : 'left';
            ctx.strokeText(text, tx, Y(lat) + fontSize * 0.4);
            ctx.fillText(text, tx, Y(lat) + fontSize * 0.4);
            ctx.textAlign = 'left';
        });
        ctx.globalAlpha = 1;

        if (shown.cells > 0) {
            const message = cycle ? `StormProb: ${cycle.leads[0].ps}% over ${townName} in 15 min` : motionMessage(m, cell, townName, townLon, townLat);
            drawChip(ctx, { text: message, x: width * 0.03, y: height * 0.04 + fontSize * 2.7, dot: '#22d3ee', alpha: shown.cells, fontSize, font, width, height });
            if (cycle) {
                ctx.save();
                ctx.globalAlpha = shown.cells;
                const legendWidth = Math.min(120, Math.max(96, width * 0.2)), legendX = width - legendWidth - width * 0.03;
                // on a phone the plain card spans the scene's foot, so the legend sits just above it
                const card = plain.getBoundingClientRect(), sceneBox = canvas.parentElement!.getBoundingClientRect();
                const overCard = plain.childElementCount > 0 && card.right - sceneBox.left > legendX - 8;
                const legendY = overCard ? Math.min(height * 0.93, card.top - sceneBox.top - 10) : height * 0.93;
                drawStormProbLegend(ctx, { x: legendX, y: legendY, width: legendWidth, height: 7, caption: 'chance storm passes', font: `600 ${fontSize * 0.85}px ${font}`, captionAlign: 'right', captionGap: 14 });
                ctx.restore();
            }
        }
        ctx.globalAlpha = 1;

        const time = (s: number) => `${clockLabel(m.base, m.tz, s)} ${m.tzn}`;
        clock.textContent = time(seconds);
        const key = active ? active.id : 'none';
        if (key !== plainKey) {
            plainKey = key;
            plain.innerHTML = active
                ? `<b>Tornado Warning for ${active.place || 'your area'}</b><span>${active.tag === 'OBSERVED' ? 'A tornado has been seen.' : 'Radar shows rotation.'} Take shelter now. In effect until ${time(active.expire)}. Issued by the National Weather Service.${active.dmg === 'CONSIDERABLE' ? ' <em>Considerable damage threat.</em>' : ''}</span>`
                : '<b>No tornado warning in effect</b><span>The warning for this storm has ended.</span>';
        }
    };

    const resize = () => {
        ratio = canvasRatio();
        width = canvas.clientWidth;
        height = canvas.clientHeight;
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
        dirty = true;
    };
    scene.onResize(canvas, resize);
    resize();
    // the legend follows the plain card's top, which settles after the card's CSS transition
    plain.addEventListener('transitionend', () => { dirty = true; }, { signal: scene.signal });
    scene.onIntersect(canvas, entry => { visible = entry.isIntersecting; dirty = true; });
    const loop = (time: number) => {
        scene.frame(loop);
        if (visible && meta && width && (dirty || !settled())) {
            draw(meta, time);
            lastDraw = time;
        } else {
            lastDraw = 0;
        }
    };
    scene.frame(loop);

    return {
        canvas,
        redraw: () => { dirty = true; },
        setData(m: StormPackMeta, still: HTMLCanvasElement, run: StormProbRun | null) {
            meta = m;
            radar = still;
            stormProb = run;
            dirty = true;
        },
    };
}

/** "Moving NE at 70 km/h, reaches Rolling Fork in about 12 min", from the cell's position and the storm motion. */
function motionMessage(m: StormPackMeta, cell: { lat: number; lon: number }, town: string, townLon: number, townLat: number): string {
    const dx = (townLon - cell.lon) * KM_PER_DEG_LON * Math.cos(toRad(MOTION_REF_LAT)), dy = (townLat - cell.lat) * KM_PER_DEG_LAT;
    const bearing = toRad(m.motion.bearing);
    const along = dx * Math.sin(bearing) + dy * Math.cos(bearing);
    const across = Math.abs(dx * Math.cos(bearing) - dy * Math.sin(bearing));
    const moving = `Moving ${COMPASS[Math.round(m.motion.bearing / 45) % 8]} at ${Math.round(m.motion.kmh)} km/h`;
    if (along > 1 && across < 20) return `${moving}, reaches ${town} in about ${Math.max(1, Math.round((along / m.motion.kmh) * 60))} min`;
    if (along <= 1) return `${moving}, has passed ${town}`;
    return `${moving}, passing ${Math.round(across)} km from ${town}`;
}

/** A rounded label chip with a coloured dot, kept inside the canvas. */
function drawChip(ctx: CanvasRenderingContext2D, o: { text: string; x: number; y: number; dot: string; alpha: number; fontSize: number; font: string; width: number; height: number }): void {
    const { fontSize: fs } = o;
    ctx.font = `650 ${fs}px ${o.font}`;
    const w = ctx.measureText(o.text).width + fs * 2, h = fs * 2;
    const x = Math.min(Math.max(4, o.x), o.width - w - 4), y = Math.min(Math.max(4, o.y), o.height - h - 4);
    ctx.globalAlpha = o.alpha;
    ctx.fillStyle = 'rgba(6,12,26,.92)';
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, h / 2);
    ctx.fill();
    ctx.fillStyle = o.dot;
    ctx.beginPath();
    ctx.arc(x + fs * 0.95, y + h / 2, fs * 0.32, 0, 7);
    ctx.fill();
    ctx.fillStyle = '#edf6ff';
    ctx.textBaseline = 'middle';
    ctx.fillText(o.text, x + fs * 1.65, y + h / 2 + 0.5);
    ctx.globalAlpha = 1;
}
