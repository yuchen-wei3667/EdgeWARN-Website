/** Wheel travel that steps one version, and the pause before the next step, so a flick moves a version or two. */
const WHEEL_STEP_PX = 40;
const WHEEL_LOCK_MS = 360;
/** A gap this long between wheel events starts a new gesture. */
const WHEEL_IDLE_MS = 200;

interface WheelTick {
  /** Milliseconds, from any steady clock. */
  now: number;
  delta: number;
  /** The pointer is over the notes. */
  inNotes: boolean;
  /** The notes still have room to scroll this way. */
  notesCanScroll: boolean;
}

/**
 * Turns wheel events into version steps. Each call answers `scroll` (leave the event to the notes), or how many
 * versions to move: -1, 0 or 1. A gesture that scrolled the notes never steps, however far past their end it
 * runs; the next one, after a pause, does.
 */
export function createWheelSteps(): (tick: WheelTick) => 'scroll' | -1 | 0 | 1 {
  let travel = 0;
  let lockedUntil = -Infinity;
  let lastAt = -Infinity;
  let scrolledNotes = false;
  return ({ now, delta, inNotes, notesCanScroll }) => {
    if (now - lastAt > WHEEL_IDLE_MS) {
      travel = 0;
      scrolledNotes = false;
    }
    lastAt = now;
    if (inNotes && notesCanScroll) {
      scrolledNotes = true;
      return 'scroll';
    }
    if ((inNotes && scrolledNotes) || now < lockedUntil) return 0;
    travel += delta;
    if (Math.abs(travel) < WHEEL_STEP_PX) return 0;
    const step = travel > 0 ? 1 : -1;
    travel = 0;
    lockedUntil = now + WHEEL_LOCK_MS;
    return step;
  };
}
