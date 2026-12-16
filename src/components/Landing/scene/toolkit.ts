import { getEventColors, hazardLine, warningCopy } from '@edgewarn/web-utils/alerts';
import type { NWSAlertFeature } from '@/types';
import { warningAreaPhrase, warningHeadline } from '@/components/Dashboard/home/today';
import { readableInk } from '@/components/Dashboard/utils/eventInk';
import { LIGHTNING_COLORS, LIGHTNING_MIN_OPACITY } from '@/config/obsLayers';
import { drawBolt } from '@/utils/lightning/bolt';
import { canvasRatio, context2d, type Scene } from './lifecycle';
import { pinSteps, stageTrack } from './scroll';
import {
    clockLabel, coverSpan, drawNwsPolygon, frameEase, pixelCanvas, pointInRing, radarFrameCanvas, span, stormPack, toRad, traceRing, type PackWarning, type StormPackMeta,
} from './shared';

/**
 * 3 Toolkit: one panel, three places (Your town, Interactive map, Models), each a window drawn like the site's own page,
 * from the real remnants of Hurricane Ida (Sep 1 2021). The tabs work at once; the windows draw once the storm data has
 * loaded. Pinned like the depth dial, so on a large screen the scroll walks the three tabs, the panels rising and fading
 * through one another with it.
 */

/** The frame the windows show (9 PM EDT). */
const FRAME = 11;
const FRAME_SECONDS = 300 + FRAME * 300;
const EASE = 0.2;
/** A Models window narrower than this (CSS px) shows one pane at a time instead of two side by side. */
const SOLO_BELOW = 520;
/** How far a panel sits from its place when the scroll is one whole tab away. */
const PANEL_TRAVEL_REM = 4;
/** Lightning flashes stay on the map for one five-minute scan, fading to the interactive map's oldest opacity. */
const FLASH_SECONDS = 300;
/** Bolt marker size in CSS pixels, about the interactive map's GLM bolt at a regional zoom. */
const BOLT_PX = 14;

/** The interactive map's GLM bolt, drawn once per pixel ratio and stamped for every flash. */
let boltSprite: { ratio: number; canvas: HTMLCanvasElement } | null = null;
function glmBolt(ratio: number): HTMLCanvasElement {
    if (boltSprite?.ratio !== ratio) {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = Math.ceil(BOLT_PX * ratio);
        drawBolt(context2d(canvas), canvas.width, LIGHTNING_COLORS.glm, LIGHTNING_COLORS.glmStroke);
        boltSprite = { ratio, canvas };
    }
    return boltSprite.canvas;
}
/** Your town's radar card: degrees of longitude across, and the warning fill (ForecastRadarViewer's ALERT_FILL_OPACITY). */
const TOWN_SPAN_DEG = 1.1;
const TOWN_ALERT_FILL = 0.12;
const REPORT_COLOURS: Record<string, string> = { F: '#60a5fa', T: '#f472b6', D: '#34d399', G: '#34d399', H: '#34d399' };
/** RAP_CAPE from public/colormaps.json (J/kg, r, g, b, a), interpolated between its thresholds; the HRRR CAPE grid is coloured with it. */
const RAP_CAPE: ReadonlyArray<readonly [number, number, number, number, number]> = [
    [0, 64, 0, 128, 0], [199.99, 64, 0, 128, 0], [200, 64, 0, 128, 255], [250, 96, 32, 160, 255], [500, 128, 64, 192, 255], [750, 160, 96, 224, 255],
    [999.99, 192, 128, 255, 255], [1000, 0, 0, 128, 255], [1250, 0, 64, 160, 255], [1500, 0, 128, 192, 255], [1750, 64, 160, 224, 255],
    [1999.99, 128, 192, 255, 255], [2000, 128, 255, 128, 255], [2250, 96, 224, 96, 255], [2500, 64, 192, 64, 255], [2750, 32, 160, 32, 255],
    [2999.99, 0, 128, 0, 255], [3000, 255, 255, 128, 255], [3250, 224, 224, 96, 255], [3500, 192, 192, 64, 255], [3750, 160, 160, 32, 255],
    [3999.99, 128, 128, 0, 255], [4000, 128, 0, 0, 255], [4250, 160, 32, 32, 255], [4500, 192, 64, 64, 255], [4750, 224, 96, 96, 255],
    [4999.99, 255, 128, 128, 255], [5000, 128, 0, 64, 255], [5250, 160, 32, 96, 255], [5500, 192, 64, 128, 255], [5750, 224, 96, 160, 255],
    [5999.99, 255, 128, 192, 255], [6000, 192, 192, 192, 255], [6250, 160, 160, 160, 255], [6500, 128, 128, 128, 255], [6750, 96, 96, 96, 255],
    [7000, 64, 64, 64, 255],
];
/** RGBA per 10 J/kg step, 0 to 7000. */
const CAPE_LUT = (() => {
    const lut = new Uint8ClampedArray(701 * 4);
    for (let k = 0, j = 1; k <= 700; k++) {
        const value = k * 10;
        while (j < RAP_CAPE.length - 1 && RAP_CAPE[j][0] < value) j++;
        const a = RAP_CAPE[j - 1], b = RAP_CAPE[j];
        const t = b[0] === a[0] ? 1 : Math.min(1, Math.max(0, (value - a[0]) / (b[0] - a[0])));
        for (let q = 0; q < 4; q++) lut[k * 4 + q] = a[q + 1] + (b[q + 1] - a[q + 1]) * t;
    }
    return lut;
})();

type Projection = { X: (lon: number) => number; Y: (lat: number) => number; lon0: number; lat1: number; span: number; latSpan: number };
/** A crop around (lon, lat), `wideSpan` degrees of longitude wide in a 16:10 window (coverSpan), with equal ground scale. */
function project(width: number, height: number, lon: number, lat: number, wideSpan: number): Projection {
    const span = coverSpan(wideSpan, width, height);
    const latSpan = span * Math.cos(toRad(lat)) * (height / width), lon0 = lon - span / 2, lat1 = lat + latSpan / 2;
    return { X: l => ((l - lon0) / span) * width, Y: l => ((lat1 - l) / latSpan) * height, lon0, lat1, span, latSpan };
}

/** A canvas redrawn by `paint` at its CSS size, again whenever it resizes. */
interface FittedCanvas { redraw(): void }
function fitCanvas(scene: Scene, canvas: HTMLCanvasElement, paint: (ctx: CanvasRenderingContext2D, width: number, height: number) => void): FittedCanvas {
    let redraw = () => {};
    const resize = () => {
        const ratio = canvasRatio(), width = canvas.clientWidth, height = canvas.clientHeight;
        if (!width || !height) return;
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
        const ctx = context2d(canvas);
        redraw = () => { ctx.setTransform(ratio, 0, 0, ratio, 0, 0); paint(ctx, width, height); };
        redraw();
    };
    scene.onResize(canvas, resize);
    resize();
    return { redraw: () => redraw() };
}

export function mountToolkit(scene: Scene): void {
    const segment = scene.one('.tk-seg');
    const tabs = scene.all<HTMLButtonElement>('.tk-seg [role=tab]');
    const panels = scene.all('.tk-panel');
    let current = 0;
    let redrawWindows = () => {};
    const applyInert = () => panels.forEach((panel, i) => { panel.inert = i !== current; });
    applyInert();

    /* Tabs answer on press, and the panels slide the way the thumb moves so the direction is never a surprise. */
    const show = (next: number) => {
        if (next === current) return;
        const direction = next > current ? 1 : -1, leaving = panels[current], entering = panels[next];
        entering.style.setProperty('--from', `${direction * 1.5}rem`);
        void entering.offsetWidth;   // start the entering panel from its side before the class flips
        leaving.style.setProperty('--from', `${-direction * 1.5}rem`);
        leaving.classList.remove('on');
        entering.classList.add('on');
        current = next;
        applyInert();
        segment.style.setProperty('--i', String(next));
        tabs.forEach((tab, i) => {
            tab.setAttribute('aria-selected', String(i === next));
            tab.tabIndex = i === next ? 0 : -1;
        });
        redrawWindows();
    };
    /* Under the scroll: each panel is gone by the half-way point to its neighbour, so two never read over each other. */
    const follow = (position: number | null) => {
        panels.forEach((panel, i) => {
            const away = position === null ? 0 : i - position;
            panel.style.opacity = position === null ? '' : span(0, 1, 1 - 2 * Math.abs(away)).toFixed(3);
            panel.style.transform = position === null ? '' : `translate3d(0,${(away * PANEL_TRAVEL_REM).toFixed(3)}rem,0)`;
        });
        segment.style.setProperty('--i', String(position ?? current));
    };
    /* Phones (nothing pins): #tk is a tall track and .tk-screen (tabs, the current window and a short version of its text)
       sticks under the nav while it scrolls, so the scroll walks the three panels as the pinned desktop section does, and a
       tab scrolls to its panel. With reduced motion the tabs just switch the panels. */
    const section = scene.one('#toolkit');
    const track = stageTrack(scene, scene.one('#tk'), scene.one('#tk .tk-screen'), tabs.length);
    const tracking = () => scene.stackQuery.matches && !scene.reduce;
    const applyTrack = () => {
        section.classList.toggle('track', tracking());
        if (tracking()) show(track.at());
    };
    scene.onWindow('scroll', () => { if (tracking()) show(track.at()); }, { passive: true });
    scene.stackQuery.addEventListener('change', applyTrack, { signal: scene.signal });
    applyTrack();
    const steps = pinSteps(scene, section, tabs.length, show, follow, { active: tracking, go: track.go });
    const { signal } = scene;
    tabs.forEach((tab, i) => {
        tab.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse' && e.button === 0) steps.pick(i); }, { signal });
        tab.addEventListener('click', () => steps.pick(i), { signal });
        tab.addEventListener('keydown', e => {
            const delta = ({ ArrowRight: 1, ArrowLeft: -1 } as Record<string, number>)[e.key];
            if (!delta) return;
            const next = (i + delta + tabs.length) % tabs.length;
            steps.pick(next);
            tabs[next].focus({ preventScroll: true });
            e.preventDefault();
        }, { signal });
    });

    /* Phones: a chip row that scrolls sideways fades at a side only while chips are hidden past it (landing.css .tk-list). */
    scene.all('.tk-list').forEach(list => {
        const edges = () => {
            const more = list.scrollWidth - list.clientWidth;
            list.style.setProperty('--fade-l', list.scrollLeft > 1 ? 'var(--fade)' : '0px');
            list.style.setProperty('--fade-r', list.scrollLeft < more - 1 ? 'var(--fade)' : '0px');
        };
        list.addEventListener('scroll', edges, { passive: true, signal });
        scene.onResize(list, edges);
    });

    void (async () => {
        const { meta, bytes } = await stormPack('storm-2021-09-02');
        if (!scene.alive()) return;
        redrawWindows = drawWindows(scene, meta, bytes);
    })().catch(error => console.error('toolkit tiles', error));
}

/** Draws the three windows and wires their controls; returns a redraw for when a tab changes. */
function drawWindows(scene: Scene, meta: StormPackMeta, bytes: Uint8Array): () => void {
    const font = scene.font;
    const { signal } = scene;
    const [W, S, E, N] = meta.box;
    const [radarW, radarH] = meta.radar;
    const [azW, azH] = meta.az;
    const radarFrames = Array.from({ length: meta.frames }, (_, f) => radarFrameCanvas(bytes, f * radarW * radarH, radarW, radarH));
    const flashes = decodeFlashes(meta, bytes, meta.frames * radarW * radarH + meta.frames * azW * azH);
    const time = (seconds: number) => `${clockLabel(meta.base, meta.tz, seconds)} ${meta.tzn}`;
    const towns = meta.towns.slice(0, 4);
    const [, homeLon, homeLat] = meta.towns[0];
    const capeImage = meta.capeGrid
        ? pixelCanvas(meta.capeGrid.w, meta.capeGrid.h, data => meta.capeGrid!.data.forEach((v, i) => {
            const k = Math.min(700, Math.round(v / 10)) * 4;
            data.set(CAPE_LUT.subarray(k, k + 4), i * 4);
        }))
        : null;

    /** Layer opacities, shown (eased) and target. `frame` is the rewind slider's frame. */
    const mapLayers = { frame: FRAME, shown: { radar: 1, warn: 1, lsr: 0, fl: 0 }, target: { radar: 1, warn: 1, lsr: 0, fl: 0 } };
    const panes = { shown: { l: 1, r: 1 }, target: { l: 1, r: 1 } };

    const counties = (ctx: CanvasRenderingContext2D, p: Projection) => {
        ctx.strokeStyle = '#18264a';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (const ring of meta.counties) ring.forEach(([lon, lat], k) => (k ? ctx.lineTo(p.X(lon), p.Y(lat)) : ctx.moveTo(p.X(lon), p.Y(lat))));
        ctx.stroke();
    };
    const label = (ctx: CanvasRenderingContext2D, text: string, x: number, y: number) => {
        ctx.font = `650 11px ${font}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#060c1a';
        ctx.strokeText(text, x, y);
        ctx.fillStyle = '#fff';
        ctx.fillText(text, x, y);
    };
    /** A label chip with the first of `texts` (longest first) that fits `maxWidth`, so a phone-width pane gets a shorter label. */
    const chip = (ctx: CanvasRenderingContext2D, texts: string[], x: number, y: number, colour: string, maxWidth: number) => {
        ctx.font = `650 11px ${font}`;
        const text = texts.find(t => ctx.measureText(t).width + 26 <= maxWidth) ?? texts[texts.length - 1];
        const w = ctx.measureText(text).width + 26;
        ctx.fillStyle = 'rgba(6,12,26,.92)';
        ctx.beginPath();
        ctx.roundRect(x, y, w, 22, 11);
        ctx.fill();
        ctx.fillStyle = colour;
        ctx.beginPath();
        ctx.arc(x + 11, y + 11, 3.5, 0, 7);
        ctx.fill();
        ctx.fillStyle = '#edf6ff';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, x + 20, y + 11);
    };

    /**
     * The radar crop under `p` at the scan nearest a fractional frame. Scans are not blended: the storm moves between
     * them, so two half-transparent scans drawn together show every echo twice.
     */
    const drawRadar = (ctx: CanvasRenderingContext2D, p: Projection, width: number, height: number, frame: number, alpha: number) => {
        const radar = radarFrames[Math.min(meta.frames - 1, Math.max(0, Math.round(frame)))];
        const sx = ((p.lon0 - W) / (E - W)) * radar.width, sy = ((N - p.lat1) / (N - S)) * radar.height;
        const sw = (p.span / (E - W)) * radar.width, sh = (p.latSpan / (N - S)) * radar.height;
        ctx.imageSmoothingEnabled = true;
        ctx.globalAlpha = alpha;
        ctx.drawImage(radar, sx, sy, sw, sh, 0, 0, width, height);
        ctx.globalAlpha = 1;
    };

    /* Interactive map: the real storm, each row below switching one layer, the slider rewinding the radar */
    const drawMap = (ctx: CanvasRenderingContext2D, width: number, height: number) => {
        const p = project(width, height, -74.2, 40.6, 1.6);
        const seconds = 300 + mapLayers.frame * 300;
        const a = mapLayers.shown;
        ctx.fillStyle = '#040812';
        ctx.fillRect(0, 0, width, height);
        counties(ctx, p);
        if (a.radar > 0.01) drawRadar(ctx, p, width, height, mapLayers.frame, a.radar * 0.95);
        if (a.fl > 0.01) {
            const bolt = glmBolt(canvasRatio()), half = BOLT_PX / 2;
            for (let k = 0; k < flashes.time.length; k++) {
                const age = seconds - flashes.time[k];
                if (age < 0 || age >= FLASH_SECONDS) continue;
                const x = p.X(flashes.lon[k]), y = p.Y(flashes.lat[k]);
                if (x < -half || y < -half || x > width + half || y > height + half) continue;
                ctx.globalAlpha = a.fl * (1 - (1 - LIGHTNING_MIN_OPACITY) * (age / FLASH_SECONDS));
                ctx.drawImage(bolt, x - half, y - half, BOLT_PX, BOLT_PX);
            }
            ctx.globalAlpha = 1;
        }
        if (a.warn > 0.01) {
            ctx.lineJoin = 'round';
            ctx.globalAlpha = a.warn;
            for (const warning of meta.warnings.slice().sort((x, y) => Number(x.ph === 'TO') - Number(y.ph === 'TO'))) {
                if (seconds < warning.issue || seconds > warning.expire) continue;
                traceRing(ctx, warning.ring, p.X, p.Y);
                ctx.closePath();
                drawNwsPolygon(ctx, warning.ph, warning.ph === 'TO' ? 2.6 : 1.5);
            }
            ctx.globalAlpha = 1;
        }
        if (a.lsr > 0.01) {
            ctx.globalAlpha = a.lsr;
            for (const report of meta.reports) {
                const colour = REPORT_COLOURS[report.type];
                if (report.t > seconds || !colour) continue;
                const x = p.X(report.lon), y = p.Y(report.lat);
                if (x < 0 || y < 0 || x > width || y > height) continue;
                ctx.fillStyle = colour;
                ctx.strokeStyle = '#060c1a';
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.arc(x, y, report.type === 'T' ? 5 : 3.6, 0, 7);
                ctx.fill();
                ctx.stroke();
            }
            ctx.globalAlpha = 1;
        }
        for (const [name, lon, lat] of towns) {
            ctx.fillStyle = '#fff';
            ctx.strokeStyle = '#060c1a';
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.arc(p.X(lon), p.Y(lat), 3.5, 0, 7);
            ctx.stroke();
            ctx.fill();
            label(ctx, name, p.X(lon) + 8, p.Y(lat));
        }
        scene.one('#tk-time1').textContent = time(seconds);
    };

    /* Models: the real HRRR instability field beside the real Upton, New York balloon, so a model and a sounding share one
       screen. Labelled a simplified sounding, not a skew-T: the pack does not say whether wind speed is knots or m/s, so
       the wind is drawn as plain direction sticks, not standard barbs. */
    const drawModels = (ctx: CanvasRenderingContext2D, width: number, height: number) => {
        // side by side, or (phone-narrow) one pane at a time over the whole window, picked by the pane chips; both are drawn
        // in place and the pane alphas cross-fade them
        const solo = width < SOLO_BELOW;
        const paneW = solo ? width : (width - 1) / 2, paneH = height;
        ctx.fillStyle = '#040812';
        ctx.fillRect(0, 0, width, height);

        // left pane: CAPE map
        ctx.save();
        ctx.globalAlpha = panes.shown.l;
        ctx.beginPath();
        ctx.rect(0, 0, paneW, paneH);
        ctx.clip();
        const p = project(paneW, paneH, -74.05, 40.55, 2.1);
        ctx.fillStyle = '#0a1224';
        ctx.fillRect(0, 0, paneW, paneH);
        counties(ctx, p);
        ctx.lineJoin = 'round';
        ctx.lineWidth = 1.8;
        const grid = meta.capeGrid;
        if (capeImage && grid) {
            const x0 = p.X(grid.box[0]), y0 = p.Y(grid.box[3]);
            ctx.imageSmoothingEnabled = true;
            ctx.globalAlpha = panes.shown.l * 0.88;
            ctx.drawImage(capeImage, x0, y0, p.X(grid.box[2]) - x0, p.Y(grid.box[1]) - y0);
            ctx.globalAlpha = panes.shown.l;
            counties(ctx, p);
            const barW = Math.min(150, paneW * 0.45), barX = 10, barY = paneH - 24;
            for (let i = 0; i < barW; i++) {
                const k = Math.round(((i / barW) * 4500) / 10);
                ctx.fillStyle = `rgb(${CAPE_LUT[k * 4]},${CAPE_LUT[k * 4 + 1]},${CAPE_LUT[k * 4 + 2]})`;
                ctx.fillRect(barX + i, barY, 1, 8);
            }
            // light labels on a dark halo: the scale sits on the field itself, which is bright green and yellow here
            ctx.fillStyle = '#c3cfde';
            ctx.strokeStyle = '#060c1a';
            ctx.lineWidth = 3;
            ctx.lineJoin = 'round';
            ctx.font = `600 11px ${font}`;
            ctx.textBaseline = 'bottom';
            for (const [text, x, align] of [['0', barX, 'left'], ['4500 J/kg', barX + barW, 'right']] as const) {
                ctx.textAlign = align;
                ctx.strokeText(text, x, barY - 2);
                ctx.fillText(text, x, barY - 2);
            }
        }
        chip(ctx, ['HRRR analysis, 9 PM EDT, CAPE (J/kg)', 'HRRR CAPE, 9 PM EDT', 'HRRR CAPE'], 10, 10, '#a78bfa', paneW - 20);
        ctx.restore();

        // right pane: sounding
        ctx.save();
        if (!solo) ctx.translate(paneW + 1, 0);
        ctx.globalAlpha = panes.shown.r;
        ctx.beginPath();
        ctx.rect(0, 0, paneW, paneH);
        ctx.clip();
        ctx.fillStyle = '#0a1224';
        ctx.fillRect(0, 0, paneW, paneH);
        const gx = 34, gy = 46, gw = paneW - gx - 46, gh = paneH - gy - 22;
        const yOf = (hPa: number) => gy + ((Math.log(hPa) - Math.log(200)) / (Math.log(1000) - Math.log(200))) * gh;
        const xOf = (tempC: number, hPa: number) => gx + ((tempC + 30) / 75 + 0.5 * (1 - (yOf(hPa) - gy) / gh)) * gw * 0.78;   // skewed with height
        ctx.strokeStyle = '#223056';
        ctx.lineWidth = 1;
        ctx.fillStyle = '#8896aa';
        ctx.font = `11px ${font}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        for (const hPa of [850, 700, 500, 300]) {
            ctx.beginPath();
            ctx.moveTo(gx, yOf(hPa));
            ctx.lineTo(gx + gw, yOf(hPa));
            ctx.stroke();
            ctx.fillText(String(hPa), 6, yOf(hPa));
        }
        for (const [column, colour] of [[2, '#ef4444'], [3, '#34d399']] as const) {   // temperature, dew point
            ctx.beginPath();
            meta.sounding.forEach((row, j) => {
                const x = xOf(row[column], row[0]), y = yOf(row[0]);
                if (j) ctx.lineTo(x, y); else ctx.moveTo(x, y);
            });
            ctx.strokeStyle = colour;
            ctx.lineWidth = 2.4;
            ctx.stroke();
        }
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1.4;
        const stickX = paneW - 26;
        let lastY = -99;
        for (const [hPa, , , , direction, speed] of meta.sounding) {
            if (direction == null || hPa < 300) continue;
            const y = yOf(hPa);
            if (y - lastY < 14) continue;
            lastY = y;
            const angle = toRad(direction), length = Math.min(20, 6 + speed * 0.35);
            ctx.beginPath();
            ctx.moveTo(stickX, y);
            ctx.lineTo(stickX + Math.sin(angle) * length, y - Math.cos(angle) * length);
            ctx.stroke();
        }
        chip(ctx, ['Simplified sounding: Upton, NY, 8 PM EDT', 'Sounding: Upton, NY, 8 PM', 'Upton, NY sounding'], 10, 10, '#a78bfa', paneW - 20);
        ctx.restore();
    };

    /* Your town: the dashboard's Today page in its warning state for New York, worded by the dashboard's own helpers. */
    const atHome = meta.warnings
        .filter(w => FRAME_SECONDS >= w.issue && FRAME_SECONDS <= w.expire && pointInRing(homeLon, homeLat, w.ring))
        .sort((a, b) => leadRank(a) - leadRank(b) || b.issue - a.issue)
        .map(w => ({ w, alert: asNwsAlert(w) }));
    const lead = atHome[0];
    const leadColour = lead ? getEventColors(lead.alert.properties.event, lead.alert.properties.severity).border : null;
    if (lead && leadColour) fillTown(scene, lead.w, lead.alert, leadColour, atHome.slice(1).map(o => o.alert.properties.event), seconds => clockLabel(meta.base, meta.tz, seconds));
    scene.one('#tw-radar').textContent = `Radar · ${clockLabel(meta.base, meta.tz, FRAME_SECONDS)}`;

    /* its radar card: the latest frame centred on the town, the lead warning drawn as the dashboard draws it */
    const drawTown = (ctx: CanvasRenderingContext2D, width: number, height: number) => {
        const p = project(width, height, homeLon, homeLat, TOWN_SPAN_DEG);
        ctx.fillStyle = '#0a1628';
        ctx.fillRect(0, 0, width, height);
        counties(ctx, p);
        drawRadar(ctx, p, width, height, FRAME, 0.95);
        if (lead && leadColour) {
            traceRing(ctx, lead.w.ring, p.X, p.Y);
            ctx.closePath();
            ctx.fillStyle = leadColour;
            ctx.globalAlpha = TOWN_ALERT_FILL;
            ctx.fill();
            ctx.globalAlpha = 1;
            ctx.strokeStyle = leadColour;
            ctx.lineWidth = 2;
            ctx.lineJoin = 'round';
            ctx.stroke();
        }
        // the location marker (.ew-forecast-map-marker)
        ctx.beginPath();
        ctx.arc(p.X(homeLon), p.Y(homeLat), 6, 0, 7);
        ctx.fillStyle = 'rgba(37,99,235,.95)';
        ctx.fill();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
        ctx.stroke();
    };

    const mapCanvas = fitCanvas(scene, scene.one<HTMLCanvasElement>('#tk-map'), drawMap);
    const modelsCanvas = fitCanvas(scene, scene.one<HTMLCanvasElement>('#tk-mod'), drawModels);
    const townCanvas = fitCanvas(scene, scene.one<HTMLCanvasElement>('#tk-town'), drawTown);

    /* layer switches and the rewind slider ease toward their targets instead of cutting */
    let frame = 0, lastTick = 0;
    const tick = (time: number) => {
        frame = 0;
        let moving = false;
        const factor = scene.reduce ? 1 : frameEase(EASE, time, lastTick);
        const ease = <K extends string>(o: { shown: Record<K, number>; target: Record<K, number> }, key: K) => {
            const d = o.target[key] - o.shown[key];
            if (Math.abs(d) > 0.01) { o.shown[key] += d * factor; moving = true; } else o.shown[key] = o.target[key];
        };
        mapLayers.shown.warn = mapLayers.target.warn;   // the official warnings only appear, they never fade
        (['radar', 'lsr', 'fl'] as const).forEach(k => ease(mapLayers, k));
        (['l', 'r'] as const).forEach(k => ease(panes, k));
        mapCanvas.redraw();
        modelsCanvas.redraw();
        lastTick = moving ? time : 0;
        if (moving) frame = scene.frame(tick);
    };
    const kick = () => { if (!frame) frame = scene.frame(tick); };

    scene.all<HTMLButtonElement>('.tk-row[data-layer]').forEach(row => row.addEventListener('click', () => {
        const on = row.getAttribute('aria-pressed') !== 'true';
        row.setAttribute('aria-pressed', String(on));
        mapLayers.target[row.dataset.layer as keyof typeof mapLayers.target] = on ? 1 : 0;
        kick();
    }, { signal }));

    /* The two pane rows are toggle buttons: a press spotlights that pane and dims the other; press again to clear.
       A mouse hover previews without changing the pressed state. In a phone-narrow window only one pane shows, so the
       rows pick which (the map first) and one of them is always pressed. */
    const paneRows = scene.all<HTMLButtonElement>('.tk-row[data-pane]');
    const modelsEl = scene.one<HTMLCanvasElement>('#tk-mod');
    const solo = () => modelsEl.clientWidth > 0 && modelsEl.clientWidth < SOLO_BELOW;
    let pressed: string | null = null;
    const spotlight = (pane?: string | null) => {
        const k = pane || pressed;
        if (solo()) {
            panes.target.l = k === 'r' ? 0 : 1;
            panes.target.r = k === 'r' ? 1 : 0;
        } else {
            panes.target.l = k === 'r' ? 0.3 : 1;
            panes.target.r = k === 'l' ? 0.3 : 1;
        }
        kick();
    };
    /** Re-reads the window's width: pressed states and pane targets follow the mode; `snap` skips the fade (first draw). */
    let wasSolo: boolean | null = null;
    const paneMode = () => {
        const now = solo();
        if (now === wasSolo) return;
        const first = wasSolo === null;
        wasSolo = now;
        if (now) pressed ??= 'l';
        paneRows.forEach(o => o.setAttribute('aria-pressed', String(o.dataset.pane === pressed)));
        spotlight();
        if (first) { panes.shown.l = panes.target.l; panes.shown.r = panes.target.r; }
    };
    scene.onResize(modelsEl, paneMode);
    paneMode();
    paneRows.forEach(row => {
        row.addEventListener('click', () => {
            const pane = row.dataset.pane ?? null;
            pressed = solo() ? pane : pressed === pane ? null : pane;
            paneRows.forEach(o => o.setAttribute('aria-pressed', String(o.dataset.pane === pressed)));
            spotlight();
        }, { signal });
        row.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') spotlight(row.dataset.pane); }, { signal });
        row.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') spotlight(); }, { signal });
    });
    scene.one<HTMLInputElement>('#tk-scrub').addEventListener('input', e => {
        mapLayers.frame = Number((e.target as HTMLInputElement).value);
        kick();
    }, { signal });

    return () => { mapCanvas.redraw(); modelsCanvas.redraw(); townCanvas.redraw(); };
}

/** GLM flashes: uint16 triplets (seconds, x, y scaled across the pack box) after the radar and rotation frames. */
function decodeFlashes(meta: StormPackMeta, bytes: Uint8Array, offset: number) {
    const u16 = (k: number) => bytes[offset + k * 2] | (bytes[offset + k * 2 + 1] << 8);
    const [W, S, E, N] = meta.box;
    const time = new Float32Array(meta.nflash), lon = new Float32Array(meta.nflash), lat = new Float32Array(meta.nflash);
    for (let k = 0; k < meta.nflash; k++) {
        time[k] = u16(k * 3);
        lon[k] = W + (u16(k * 3 + 1) / 65535) * (E - W);
        lat[k] = S + (u16(k * 3 + 2) / 65535) * (N - S);
    }
    return { time, lon, lat };
}

/**
 * Which warning leads: emergencies, then tornado, flash flood, severe thunderstorm. Not the dashboard's alertPriorityRank:
 * that also ranks by the EAS activation line in the alert text, which the pack does not keep, and without it would put a
 * severe thunderstorm warning ahead of the flash flood emergency.
 */
const leadRank = (w: PackWarning) => (w.emerg ? 0 : w.ph === 'TO' ? 1 : w.ph === 'FF' ? 2 : 3);

/** The offices in the pack, named as the NWS API's senderName names them. */
const OFFICES: Record<string, string> = { OKX: 'NWS New York NY', PHI: 'NWS Mount Holly NJ', BGM: 'NWS Binghamton NY' };

/**
 * A pack warning as the NWS alert feature the dashboard reads, so the window takes the dashboard's own wording and
 * colour. The pack keeps no alert text, so only the emergency wording the helpers look for is put back.
 */
function asNwsAlert(w: PackWarning): NWSAlertFeature {
    const emergency = !w.emerg ? '' : w.ph === 'FF' ? 'FLASH FLOOD EMERGENCY' : w.ph === 'TO' ? 'TORNADO EMERGENCY' : '';
    return {
        id: '',
        type: 'Feature',
        geometry: null,
        properties: {
            id: '', areaDesc: '', geocode: { SAME: [], UGC: [] }, affectedZones: [], sent: '', effective: '', onset: '', expires: '', ends: '',
            status: 'Actual', messageType: 'Alert', category: 'Met', severity: 'Severe', certainty: 'Observed', urgency: 'Immediate',
            event: w.product, sender: '', senderName: OFFICES[w.wfo] ?? `NWS ${w.wfo}`, headline: '', description: emergency, instruction: '', response: '',
        },
    };
}

/** Writes the warning hero the way TodayWarning lays it out: event pill, until, headline, body, facts, also in effect. */
function fillTown(scene: Scene, w: PackWarning, alert: NWSAlertFeature, colour: string, others: string[], clock: (seconds: number) => string): void {
    const event = alert.properties.event;
    const copy = warningCopy(alert);
    const area = warningAreaPhrase(event);
    const win = scene.one('#tw');
    win.style.setProperty('--ev', colour);
    win.style.setProperty('--ev-ink', readableInk(colour));
    scene.one('#tw-event').textContent = event;
    scene.one('#tw-until').textContent = `Until ${clock(w.expire)}${area ? ` · New York ${area}` : ''}`;
    scene.one('#tw-head').textContent = warningHeadline(alert);
    scene.one('#tw-body').textContent = [copy.lead, hazardLine(alert), copy.command].filter(Boolean).join(' ');
    const facts = scene.one('#tw-facts');
    facts.replaceChildren(...([['Expires', clock(w.expire)], ['Issued', `${clock(w.issue)} · ${alert.properties.senderName}`]] as const).map(([label, value]) => {
        const row = document.createElement('div');
        const dt = document.createElement('dt'), dd = document.createElement('dd');
        dt.textContent = label;
        dd.textContent = value;
        row.append(dt, dd);
        return row;
    }));
    const also = [...new Set(others.filter(other => other !== event))];
    scene.one('#tw-also').textContent = also.length ? `Also in effect: ${also.join(', ')}` : '';
}
