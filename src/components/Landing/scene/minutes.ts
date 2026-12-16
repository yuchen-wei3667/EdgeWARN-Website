import { canvasRatio, context2d, type Scene } from './lifecycle';
import { pinSection, scrollSteps, stageTrack } from './scroll';
import { ASSET, drawNwsPolygon, isPhenomenon, span } from './shared';

/**
 * 2 Minutes: the real Barnsdall EF4 replay (May 6 2024). The radar video is stepped to the clock; the red polygon is the
 * NWS warning and the cyan outline is EdgeWARN StormProb's 30-minute path. Every time and percentage in the timeline is
 * computed from the replay file, none is typed in. On a large screen the section pins and the scroll scrubs the minutes.
 * Otherwise it plays once when it scrolls into view; the button plays and pauses, and a timeline row jumps to its time.
 */

/** public/landing/barnsdall-replay.json. Times are minutes after t0; shapes are SVG paths in video pixels. */
interface Replay {
    t0: string;
    /** Touchdown point (video px) and minute. */
    td: [number, number];
    touchdown: number;
    /** Minute of each video frame. */
    frames: number[];
    w: number;
    h: number;
    /** [phenomenon, issued, expires, SVG path] */
    warnings: Array<[string, number, number, string]>;
    /** [minute, cells]: each cell's probability, track points and 30-minute outline. */
    stormprob: Array<[number, Array<{ ps: number; tr: Array<[number, number]>; f30?: string }>]>;
}
interface Cell { ps: number; track: Array<[number, number]>; outline: Path2D | null }
interface TimelineEvent { minute: number; title: string; text: string; colour: string }

const VIDEO_FPS = 12;
const PLAY_MS = 14_000;
/** Map width in video pixels the view frames around Barnsdall. */
const VIEW_WIDTH = 340;
const VIDEO_TIMEOUT_MS = 8_000;
const AUTOPLAY_DELAY_MS = 500;
/** The share of the pinned track that scrubs from the first minute to touchdown; the ends hold. */
const SCRUB_FROM = 0.05;
const SCRUB_TO = 0.92;
/** Minutes past an event a tapped row scrolls to: the scroll lands on whole pixels, which can fall just short of the event. */
const EVENT_LANDING = 0.1;

export function mountMinutes(scene: Scene): void {
    const box = scene.one('.mapbox');
    const video = scene.one<HTMLVideoElement>('#mv');
    const canvas = scene.one<HTMLCanvasElement>('#mc');
    const ctx = context2d(canvas);
    const when = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' });

    void (async () => {
        let replay: Replay;
        try { replay = await (await fetch(`${ASSET}barnsdall-replay.json`)).json() as Replay; } catch { return; }
        if (!scene.alive()) return;
        const stamp = (minute: number) => when.format(new Date(Date.parse(replay.t0) + minute * 60_000));
        const [tx, ty] = replay.td, touchdown = replay.touchdown;
        const warnings = replay.warnings.map(([ph, begins, ends, path]) => ({ ph, begins, ends, path: new Path2D(path) }));
        const cycles = replay.stormprob.map(([minute, cells]) => ({
            minute,
            cells: cells.map((c): Cell => ({ ps: c.ps, track: c.tr, outline: c.f30 ? new Path2D(c.f30) : null })),
        }));
        // the cell whose 30-minute outline covers the touchdown point (highest probability when several do)
        const aimed = (cells: Cell[]) => cells.filter(c => c.outline && ctx.isPointInPath(c.outline, tx, ty)).sort((a, b) => b.ps - a.ps)[0] ?? null;
        const tornado = warnings.filter(w => w.ph === 'TO' && w.begins <= touchdown && ctx.isPointInPath(w.path, tx, ty)).sort((a, b) => b.begins - a.begins)[0];
        if (!tornado) return;
        const sequence = cycles
            .filter(c => c.minute >= tornado.begins - 6 && c.minute <= touchdown)
            .map(c => ({ minute: c.minute, cell: aimed(c.cells) }))
            .filter((s): s is { minute: number; cell: Cell } => s.cell !== null);
        const first = sequence[0], high = sequence.find(s => s.cell.ps >= 70);
        if (!first) return;
        const start = first.minute;

        const events: TimelineEvent[] = [
            { minute: first.minute, title: 'EdgeWARN aims the storm at Barnsdall', text: `StormProb follows the cell and draws where it will be in 30 minutes. This one points at Barnsdall, at ${first.cell.ps}%.`, colour: 'var(--cyan)' },
            { minute: tornado.begins, title: 'The NWS issues a Tornado Warning', text: 'The official red polygon appears beside the analysis. Now you have both.', colour: 'var(--warn)' },
            ...(high ? [{ minute: high.minute, title: `StormProb climbs to ${high.cell.ps}%`, text: 'EdgeWARN\'s own analysis: automated, not an official call.', colour: 'var(--cyan)' }] : []),
            { minute: touchdown, title: 'An EF4 tornado touches down', text: `${Math.round(touchdown - tornado.begins)} minutes after the warning, near Barnsdall.`, colour: '#fff' },
        ].sort((a, b) => a.minute - b.minute);
        const list = scene.one('#tl');
        // --at: the event's place along the phone's horizontal timeline, by its real minute
        list.innerHTML = events.map(e => `<li style="--c:${e.colour};--at:${span(start, touchdown, e.minute).toFixed(4)}"><button type="button"><b><span class="tl-time">${stamp(e.minute)}</span><span class="tl-title">${e.title}</span></b><span class="tl-text">${e.text}</span></button></li>`).join('');
        const items = scene.all('#tl li');
        const button = scene.one<HTMLButtonElement>('#play');
        const clock = scene.one('#clock');
        /** The phone track's caption: the latest event the playhead has reached, under the timeline. */
        const now = scene.one('#tlnow'), nowTitle = scene.one('#tlnow b'), nowText = scene.one('#tlnow p');
        let shownEvent = -1;
        const caption = (minute: number) => {
            let k = 0;
            events.forEach((e, i) => { if (e.minute <= minute) k = i; });
            if (k === shownEvent) return;
            const first = shownEvent < 0;
            shownEvent = k;
            nowTitle.textContent = events[k].title;
            nowText.textContent = events[k].text;
            if (!first && !scene.reduce) now.animate([{ opacity: 0, transform: 'translateY(0.5rem)' }, { opacity: 1, transform: 'none' }], { duration: 350, easing: 'cubic-bezier(.22,1,.36,1)' });
        };

        /** scale (CSS px per video px), offset x, offset y, device ratio */
        let view: [number, number, number, number] = [1, 0, 0, 1];
        let current = touchdown, shownFrame = -1, videoReady = false, playing = false, played = false;
        /** Bumped by every play and pause, so a replaced run's frames and video wait do nothing. */
        let run = 0;
        let loading: Promise<void> | null = null;

        /** Seeks the radar to the current minute. One seek at a time: a fast scrub catches up on `seeked`. */
        const syncVideo = () => {
            if (!videoReady || video.seeking) return;
            let k = 0;
            for (let i = 0; i < replay.frames.length; i++) if (replay.frames[i] <= current) k = i;
            if (k === shownFrame) return;
            shownFrame = k;
            video.currentTime = (k + 0.01) / VIDEO_FPS;
        };
        const label = () => {
            const fresh = current <= start || (current >= touchdown && !played);
            const text = playing ? 'Pause' : fresh ? `Play ${Math.round(touchdown - start)} minutes` : current >= touchdown ? 'Play again' : 'Resume';
            if (button.textContent !== text) button.textContent = text;
        };

        const paint = (minute: number) => {
            current = minute;
            const [s, ox, oy, d] = view, px = 1 / s;
            ctx.setTransform(d, 0, 0, d, 0, 0);
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.setTransform(d * s, 0, 0, d * s, d * ox, d * oy);
            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';
            for (const w of warnings) {
                if (minute < w.begins || minute >= w.ends || (w.ph !== 'TO' && w.ph !== 'SV') || !isPhenomenon(w.ph)) continue;
                drawNwsPolygon(ctx, w.ph, (w.ph === 'TO' ? 2.4 : 1.4) * px, w.path, px);
            }
            let at: { minute: number; cell: Cell } | null = null;
            for (const s of sequence) { if (s.minute <= minute) at = s; else break; }
            if (at) {
                const { cell } = at;
                if (cell.outline) {
                    ctx.fillStyle = 'rgba(34,211,238,.16)';
                    ctx.fill(cell.outline);
                    ctx.setLineDash([5 * px, 4 * px]);
                    ctx.strokeStyle = '#22d3ee';
                    ctx.lineWidth = 1.6 * px;
                    ctx.stroke(cell.outline);
                    ctx.setLineDash([]);
                }
                ctx.beginPath();
                cell.track.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
                ctx.strokeStyle = 'rgba(6,12,26,.8)';
                ctx.lineWidth = 3.5 * px;
                ctx.stroke();
                ctx.strokeStyle = '#f8fafc';
                ctx.lineWidth = 1.6 * px;
                ctx.stroke();
                ctx.fillStyle = '#f8fafc';
                for (let i = 1; i < cell.track.length; i++) {
                    ctx.beginPath();
                    ctx.arc(cell.track[i][0], cell.track[i][1], 2.2 * px, 0, 7);
                    ctx.fill();
                }
            }
            // Barnsdall, ringed once the tornado is down
            ctx.fillStyle = '#fff';
            ctx.strokeStyle = '#060c1a';
            ctx.lineWidth = 3 * px;
            ctx.beginPath();
            ctx.arc(tx, ty, 4 * px, 0, 7);
            ctx.stroke();
            ctx.fill();
            if (minute >= touchdown) {
                ctx.strokeStyle = '#fff';
                ctx.lineWidth = 2.4 * px;
                ctx.beginPath();
                ctx.arc(tx, ty, 13 * px, 0, 7);
                ctx.stroke();
            }
            ctx.font = `700 ${13 * px}px ${scene.font}`;
            ctx.textBaseline = 'middle';
            ctx.lineWidth = 3.5 * px;
            ctx.strokeStyle = 'rgba(6,12,26,.9)';
            ctx.strokeText('Barnsdall', tx + 11 * px, ty + px);
            ctx.fillStyle = '#fff';
            ctx.fillText('Barnsdall', tx + 11 * px, ty + px);
            if (at) {
                const [ex, ey] = at.cell.track[at.cell.track.length - 1], label = `StormProb ${at.cell.ps}%`;
                ctx.strokeText(label, ex + 9 * px, ey - 11 * px);
                ctx.fillStyle = '#67e8f9';
                ctx.fillText(label, ex + 9 * px, ey - 11 * px);
            }
            items.forEach((li, i) => li.classList.toggle('on', events[i].minute <= minute));
            clock.textContent = `${stamp(minute)} CDT`;
            list.style.setProperty('--played', span(start, touchdown, minute).toFixed(4));
            caption(minute);
            syncVideo();
            label();
        };

        const layout = () => {
            const w = box.clientWidth, h = box.clientHeight, d = canvasRatio();
            if (!w) return;
            canvas.width = Math.round(w * d);
            canvas.height = Math.round(h * d);
            const s = w / VIEW_WIDTH;
            view = [s, w / 2 - (tx + 25) * s, h / 2 - (ty - 25) * s, d];
            video.style.cssText = `left:${view[1]}px;top:${view[2]}px;width:${replay.w * s}px;height:${replay.h * s}px`;
            paint(current);
        };

        /** Loads the radar video once; resolves when it can be shown, or after the timeout. */
        const ensureVideo = () => (loading ??= new Promise<void>(resolve => {
            video.innerHTML = `<source src="${ASSET}barnsdall-radar.webm" type='video/webm; codecs="av01.0.12M.08"'><source src="${ASSET}barnsdall-radar.mp4" type="video/mp4">`;
            video.preload = 'auto';
            video.addEventListener('loadeddata', () => {
                videoReady = true;
                syncVideo();
                pin.refresh();
                if (tracking()) scrub(trackProgress());
                resolve();
            }, { once: true, signal: scene.signal });
            video.load();
            scene.after(VIDEO_TIMEOUT_MS, resolve);
        }));
        video.addEventListener('seeked', syncVideo, { signal: scene.signal });

        const stop = () => {
            if (!playing) return;
            playing = false;
            run++;
            label();
        };
        const play = async () => {
            playing = true;
            const id = ++run;
            label();
            await ensureVideo();
            if (id !== run) return;
            if (!videoReady) {
                // no video support: show the touchdown frame, not a moving overlay on the wrong radar
                stop();
                paint(touchdown);
                return;
            }
            const from = current < touchdown ? current : start;
            const t0 = performance.now();
            const tick = (now: number) => {
                if (id !== run) return;
                const minute = Math.min(touchdown, from + (Math.max(0, now - t0) / PLAY_MS) * (touchdown - start));
                paint(minute);
                if (minute < touchdown) {
                    scene.frame(tick);
                } else {
                    played = true;
                    stop();
                }
            };
            scene.frame(tick);
        };

        /* Pinned, the scroll is the playhead, holding the first and last minute near the ends of the track. */
        const section = scene.one('#minutes');
        const steps = scrollSteps(scene, section, 1);
        const scrub = (progress: number) => {
            stop();
            if (section.getBoundingClientRect().top < 2 * window.innerHeight) void ensureVideo();
            if (progress >= SCRUB_TO) played = true;
            // until the radar can follow, hold the touchdown frame rather than move the overlay over the wrong radar
            const minute = videoReady ? start + span(SCRUB_FROM, SCRUB_TO, progress) * (touchdown - start) : touchdown;
            if (minute !== current) paint(minute);
        };

        /* Phones (nothing pins): .mins is a tall track (#minutes.track in landing.css) and .mins-stage (map, clock, the
           horizontal timeline and the current event's words) sticks under the nav while it scrolls, so the scroll plays
           the minutes here too. With reduced motion it stays the list with its Play button. */
        const track = stageTrack(scene, scene.one('#minutes .mins'), scene.one('#minutes .mins-stage'));
        const tracking = () => scene.stackQuery.matches && !scene.reduce;
        const trackProgress = track.progress;
        const toProgress = (minute: number) => SCRUB_FROM + span(start, touchdown, minute) * (SCRUB_TO - SCRUB_FROM);
        const seek = (minute: number) => (pin.pinned() ? steps : track).seek(toProgress(minute));
        const applyTrack = () => {
            section.classList.toggle('track', tracking());
            if (tracking()) scrub(trackProgress());
        };

        scene.onResize(box, layout);
        layout();
        const pin = pinSection(scene, section, pinned => { if (pinned) scrub(steps.progress()); });
        scene.onWindow('scroll', () => { if (tracking()) scrub(trackProgress()); }, { passive: true });
        scene.stackQuery.addEventListener('change', applyTrack, { signal: scene.signal });
        applyTrack();
        const driven = () => pin.pinned() || tracking();

        button.onclick = () => {
            if (driven()) seek(current < touchdown ? touchdown : start);
            else if (playing) stop();
            else void play();
        };
        scene.all<HTMLButtonElement>('#tl button').forEach((row, i) => row.addEventListener('click', () => {
            const { minute } = events[i];
            if (driven()) {
                seek(Math.min(touchdown, minute + EVENT_LANDING));
                return;
            }
            stop();
            paint(minute);
            void ensureVideo();
        }, { signal: scene.signal }));

        if (!scene.reduce) {
            scene.onIntersect(box, (entry, observer) => {
                if (!entry.isIntersecting) return;
                observer.disconnect();
                scene.after(AUTOPLAY_DELAY_MS, () => { if (!driven() && !playing && current === touchdown) void play(); });
            }, { threshold: 0.5 });
        }
    })().catch(error => console.error('landing minutes replay', error));
}
