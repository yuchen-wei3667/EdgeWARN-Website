import { canvasRatio, context2d, type Scene } from './lifecycle';
import { pinSteps, stackSteps } from './scroll';
import {
    ASSET, NWS, coverSpan, drawNwsPolygon, drawStormProbField, drawStormProbLegend, frameEase, loadStormProb, radarFrameCanvas, span, strokeCounties, stormPack, toRad, traceRing,
} from './shared';

/**
 * Trust strip: the same real storm (Rolling Fork, 8 PM) with the NWS warning (solid, NWS colours) and EdgeWARN's analysis
 * (StormProb field, storm outline and track) switched separately by Official / Analysis / Both. Pinned like the depth
 * dial, so on a large screen the scroll walks the three choices and wipes the analysis in from the west. The official
 * warning only appears: it never fades or wipes.
 */
const FRAME = 11;
const FRAME_SECONDS = 300 + FRAME * 300;
/** Map width in degrees of longitude, centred just off the town. */
const SPAN_DEG = 1.9;
const EASE = 0.18;
/** Scroll positions (steps) over which the analysis wipes in, from the Official step into the Analysis step. */
const WIPE_FROM = 0.5;
const WIPE_TO = 1.25;

export async function mountTrust(scene: Scene): Promise<void> {
    const canvas = scene.one<HTMLCanvasElement>('#tr-cv');
    const segment = scene.one('#tr-seg');
    const buttons = [...segment.querySelectorAll('button')];
    const specs = { official: scene.one('#sp-off'), analysis: scene.one('#sp-an') };

    let pack;
    try { pack = await stormPack('storm-2023-03-25'); } catch { return; }
    if (!scene.alive()) return;
    const { meta, bytes } = pack;
    const [radarW, radarH] = meta.radar;
    const [W, S, E, N] = meta.box;
    const radar = radarFrameCanvas(bytes, FRAME * radarW * radarH, radarW, radarH);
    const stormProb = await loadStormProb(`${ASSET}stormprob-2023-03-25.json`, FRAME);
    const cycle = stormProb?.cycles.find(c => c.frame === FRAME) ?? null;
    if (!scene.alive()) return;
    const [townName, townLon, townLat] = meta.towns[0];
    const cell = meta.cells[FRAME];

    /** Shown opacity (eased) and target of each layer. */
    const shown = { official: 1, analysis: 1 };
    const target = { official: 1, analysis: 1 };
    let width = 0, height = 0, ratio = 1, frame = 0, lastDraw = 0;
    /** Share of the map the analysis covers from the west; the scroll drives it while pinned. */
    let wipe = 1, scrubbed = false;

    /** A label chip: square with a solid edge for official, round with a dashed outline and dot for analysis. Returns its right edge. */
    const chip = (ctx: CanvasRenderingContext2D, text: string, x: number, y: number, colour: string, official: boolean): number => {
        ctx.font = `650 12px ${scene.font}`;
        const w = ctx.measureText(text).width + (official ? 28 : 26), h = 24;
        x = Math.min(Math.max(6, x), width - w - 6);
        y = Math.min(Math.max(6, y), height - h - 6);
        ctx.fillStyle = 'rgba(6,12,26,.94)';
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, official ? 4 : 12);
        ctx.fill();
        if (official) {
            ctx.fillStyle = colour;
            ctx.fillRect(x, y, 5, h);
        } else {
            ctx.setLineDash([3, 3]);
            ctx.strokeStyle = colour;
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = colour;
            ctx.beginPath();
            ctx.arc(x + 12, y + 12, 3.5, 0, 7);
            ctx.fill();
        }
        ctx.fillStyle = '#edf6ff';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, x + (official ? 14 : 21), y + 12.5);
        return x + w;
    };

    const draw = (time: number) => {
        frame = 0;
        if (!width) return;
        shown.official = target.official;
        if (scrubbed) shown.analysis = target.analysis;
        const ctx = context2d(canvas);
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        // equal ground scale: the latitude span follows the canvas aspect; a tall (phone) canvas narrows the longitude span instead
        const spanDeg = coverSpan(SPAN_DEG, width, height);
        const centreLat = townLat + 0.03, centreLon = townLon + 0.1;
        const latSpan = spanDeg * Math.cos(toRad(centreLat)) * (height / width);
        const lon0 = centreLon - spanDeg / 2, lat1 = centreLat + latSpan / 2;
        const X = (lon: number) => ((lon - lon0) / spanDeg) * width, Y = (lat: number) => ((lat1 - lat) / latSpan) * height;

        ctx.globalAlpha = 1;
        ctx.fillStyle = '#040812';
        ctx.fillRect(0, 0, width, height);
        strokeCounties(ctx, meta.counties, '#18264a', X, Y);
        ctx.imageSmoothingEnabled = true;
        ctx.globalAlpha = 0.78;
        ctx.drawImage(radar, ((lon0 - W) / (E - W)) * radar.width, ((N - lat1) / (N - S)) * radar.height, (spanDeg / (E - W)) * radar.width, (latSpan / (N - S)) * radar.height, 0, 0, width, height);
        ctx.globalAlpha = 1;

        if (shown.analysis > 0.01 && wipe > 0) {
            ctx.globalAlpha = shown.analysis;
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, width * wipe, height);
            ctx.clip();
            // the track so far, as a dotted line
            ctx.strokeStyle = 'rgba(255,255,255,.8)';
            ctx.lineWidth = 2;
            ctx.lineCap = 'round';
            ctx.setLineDash([1, 7]);
            ctx.beginPath();
            meta.cells.slice(0, FRAME + 1).forEach((c, k) => (k ? ctx.lineTo(X(c.lon), Y(c.lat)) : ctx.moveTo(X(c.lon), Y(c.lat))));
            ctx.stroke();
            ctx.setLineDash([]);
            if (cycle) drawStormProbField(ctx, cycle, cell.lat, X, Y);
            traceRing(ctx, cell.ring, X, Y);
            ctx.closePath();
            ctx.strokeStyle = '#fff';
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.restore();
            const chipRight = chip(ctx, cycle ? `StormProb: ${cycle.leads[0].ps}% over ${townName} in 15 min` : 'EdgeWARN analysis', 12, height - 36, '#22d3ee', false);
            // on a narrow canvas the chip reaches under the legend, so the legend moves up above it
            const legendY = chipRight > width - 142 ? height - 50 : height - 30;
            if (cycle) drawStormProbLegend(ctx, { x: width - 134, y: legendY, width: 120, height: 8, caption: 'Chance a storm passes over, next hour', font: `11px ${scene.font}`, captionAlign: 'right', captionGap: 16 });
            ctx.globalAlpha = 1;
        }
        if (shown.official > 0.01) {
            ctx.globalAlpha = shown.official;
            for (const warning of meta.warnings) {
                if (warning.ph !== 'TO' || FRAME_SECONDS < warning.issue || FRAME_SECONDS > warning.expire) continue;
                traceRing(ctx, warning.ring, X, Y);
                ctx.closePath();
                drawNwsPolygon(ctx, 'TO', 3);
            }
            chip(ctx, 'Tornado Warning: National Weather Service', 12, 12, NWS.TO.line, true);
            ctx.globalAlpha = 1;
        }

        // the town last, so neither the StormProb shading nor a polygon edge runs through its name
        ctx.font = `600 12px ${scene.font}`;
        ctx.textBaseline = 'alphabetic';
        ctx.lineJoin = 'round';
        ctx.fillStyle = '#fff';
        ctx.strokeStyle = '#060c1a';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(X(townLon), Y(townLat), 4, 0, 7);
        ctx.stroke();
        ctx.fill();
        ctx.textAlign = 'left';
        ctx.strokeText(townName, X(townLon) + 9, Y(townLat) + 4);
        ctx.fillText(townName, X(townLon) + 9, Y(townLat) + 4);

        if (Math.abs(shown.analysis - target.analysis) > 0.01) {
            shown.analysis += (target.analysis - shown.analysis) * (scene.reduce ? 1 : frameEase(EASE, time, lastDraw));
            lastDraw = time;
            frame = scene.frame(draw);
        } else {
            shown.analysis = target.analysis;
            lastDraw = 0;
        }
    };
    const redraw = () => { if (!frame) frame = scene.frame(draw); };
    const resize = () => {
        ratio = canvasRatio();
        width = canvas.clientWidth;
        height = canvas.clientHeight;
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
        redraw();
    };
    scene.onResize(canvas, resize);
    resize();

    let selected = 2;   // the markup starts on Both
    const select = (choice: number) => {
        if (choice === selected) return;
        selected = choice;
        segment.style.setProperty('--i', String(choice));
        buttons.forEach((b, j) => b.setAttribute('aria-checked', String(j === choice)));
        target.official = choice === 1 ? 0 : 1;
        target.analysis = choice === 0 ? 0 : 1;
        specs.official.classList.toggle('off', !target.official);
        specs.analysis.classList.toggle('off', !target.analysis);
        redraw();
    };
    // phones: the map and its switch stick while the two spec cards scroll under them; above the first card it shows Both
    const stack = stackSteps(scene, scene.one('#trust .tmap > div'), [specs.official, specs.analysis], select, { before: 2, dwell: true });
    const steps = pinSteps(scene, scene.one('#trust'), buttons.length, select, position => {
        const next = position === null ? 1 : span(WIPE_FROM, WIPE_TO, position);
        if (next === wipe && scrubbed === (position !== null)) return;
        wipe = next;
        scrubbed = position !== null;
        redraw();
    }, stack);
    buttons.forEach((button, i) => button.addEventListener('click', () => steps.pick(i), { signal: scene.signal }));
}
