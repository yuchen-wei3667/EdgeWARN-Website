/** Thunderstorm lightning: forked bolts and sheet flashes in the cloud deck, at random gaps. */

const MIN_GAP_MS = 2500;
const MAX_GAP_MS = 9000;
const FIRST_GAP_MS = 1200;
/** A strike is a few quick pulses (the return strokes) that fade out. */
const PULSES = [
  { at: 0, strength: 1 },
  { at: 90, strength: 0.25 },
  { at: 170, strength: 0.85 },
  { at: 300, strength: 0.4 },
];
const FADE_MS = 520;
const SHEET_CHANCE = 0.3;
/** Bolts run from the top edge down behind the ridgelines (the land canvas is drawn over them), so they reach the ground. */
const BOLT_REACH = { min: 0.8, max: 0.9 };
const BOLT_SEGMENTS_DEPTH = 7;
const STRIKE_GLOW_RADIUS = 0.12;
const BRANCH_CHANCE = 0.22;
const BRANCH_LENGTH = 0.55;
const CORE_COLOR = 'rgba(255,255,255,';
const GLOW_COLOR = 'rgba(190,215,255,';
const FLASH_COLOR = 'rgba(200,220,255,';
const FLASH_ALPHA = 0.26;

interface Point { x: number; y: number }
interface Segment { from: Point; to: Point; weight: number }

/** Midpoint displacement: split the line, push the middle sideways, repeat. */
function jag(from: Point, to: Point, sway: number, depth: number, weight: number, out: Segment[]) {
  if (depth === 0) {
    out.push({ from, to, weight });
    return;
  }
  const mid = {
    x: (from.x + to.x) / 2 + (Math.random() - 0.5) * sway,
    y: (from.y + to.y) / 2,
  };
  jag(from, mid, sway / 2, depth - 1, weight, out);
  jag(mid, to, sway / 2, depth - 1, weight, out);
  if (depth > 2 && Math.random() < BRANCH_CHANCE) {
    const dx = mid.x - from.x;
    const dy = mid.y - from.y;
    const tip = {
      x: mid.x + dx * BRANCH_LENGTH * 3 * (Math.random() < 0.5 ? -1 : 1),
      y: mid.y + Math.abs(dy) * BRANCH_LENGTH * 3,
    };
    jag(mid, tip, sway / 2, depth - 2, weight * 0.5, out);
  }
}

function buildBolt(width: number, height: number): Segment[] {
  const start = { x: width * (0.12 + Math.random() * 0.76), y: 0 };
  const reach = BOLT_REACH.min + Math.random() * (BOLT_REACH.max - BOLT_REACH.min);
  const end = { x: start.x + (Math.random() - 0.5) * width * 0.18, y: height * reach };
  const segments: Segment[] = [];
  jag(start, end, width * 0.12, BOLT_SEGMENTS_DEPTH, 1, segments);
  return segments;
}

function strokeBolt(ctx: CanvasRenderingContext2D, bolt: Segment[], alpha: number, scale: number) {
  ctx.lineCap = 'round';
  for (const pass of [
    { color: GLOW_COLOR, width: 7, alpha: 0.18 },
    { color: GLOW_COLOR, width: 3.2, alpha: 0.5 },
    { color: CORE_COLOR, width: 1.3, alpha: 1 },
  ]) {
    ctx.strokeStyle = `${pass.color}${pass.alpha * alpha})`;
    for (const segment of bolt) {
      ctx.lineWidth = pass.width * segment.weight * scale;
      ctx.beginPath();
      ctx.moveTo(segment.from.x, segment.from.y);
      ctx.lineTo(segment.to.x, segment.to.y);
      ctx.stroke();
    }
  }
}

function brightnessAt(elapsed: number): number {
  let level = 0;
  for (const pulse of PULSES) {
    const since = elapsed - pulse.at;
    if (since < 0) continue;
    level = Math.max(level, pulse.strength * Math.max(0, 1 - since / FADE_MS));
  }
  return level;
}

/** Runs lightning on a canvas until the returned function is called. The canvas must already be sized (CSS px * dpr, transform set). */
export function startLightning(canvas: HTMLCanvasElement, size: () => { width: number; height: number }): () => void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};
  let frame = 0;
  let timer = 0;
  let strikeStart = 0;
  let bolt: Segment[] = [];
  let sheetAt: Point = { x: 0, y: 0 };

  const clear = () => {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
  };

  const tick = (time: number) => {
    const { width, height } = size();
    const elapsed = time - strikeStart;
    const level = brightnessAt(elapsed);
    clear();
    if (elapsed > PULSES[PULSES.length - 1].at + FADE_MS) {
      frame = 0;
      schedule(MIN_GAP_MS + Math.random() * (MAX_GAP_MS - MIN_GAP_MS));
      return;
    }
    const flash = ctx.createRadialGradient(sheetAt.x, sheetAt.y, 0, sheetAt.x, sheetAt.y, Math.max(width, height) * 0.8);
    flash.addColorStop(0, `${FLASH_COLOR}${FLASH_ALPHA * level})`);
    flash.addColorStop(1, `${FLASH_COLOR}0)`);
    ctx.fillStyle = flash;
    ctx.fillRect(0, 0, width, height);
    if (bolt.length > 0) {
      strokeBolt(ctx, bolt, level, width < 600 ? 0.7 : 1);
      // Branches are pushed after the trunk's tail, so the strike point is the lowest trunk segment's end.
      const ground = bolt.filter(segment => segment.weight === 1).reduce((low, segment) => (segment.to.y > low.y ? segment.to : low), bolt[0].to);
      const radius = height * STRIKE_GLOW_RADIUS;
      const impact = ctx.createRadialGradient(ground.x, ground.y, 0, ground.x, ground.y, radius);
      impact.addColorStop(0, `${GLOW_COLOR}${0.6 * level})`);
      impact.addColorStop(1, `${GLOW_COLOR}0)`);
      ctx.fillStyle = impact;
      ctx.fillRect(ground.x - radius, ground.y - radius, radius * 2, radius * 2);
    }
    frame = requestAnimationFrame(tick);
  };

  const strike = () => {
    timer = 0;
    if (document.hidden) {
      schedule(MIN_GAP_MS);
      return;
    }
    const { width, height } = size();
    bolt = Math.random() < SHEET_CHANCE ? [] : buildBolt(width, height);
    const origin = bolt.length > 0 ? bolt[0].from : { x: width * Math.random(), y: height * 0.2 };
    sheetAt = { x: origin.x, y: origin.y + height * 0.1 };
    strikeStart = performance.now();
    frame = requestAnimationFrame(tick);
  };

  function schedule(delay: number) {
    timer = window.setTimeout(strike, delay);
  }

  schedule(FIRST_GAP_MS);
  return () => {
    window.clearTimeout(timer);
    cancelAnimationFrame(frame);
    clear();
  };
}
