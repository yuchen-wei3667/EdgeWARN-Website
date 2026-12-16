import { NexradDecoder, type CutField, type Vcp, ChunkSequence, ElevationAssembler, buildElevations, ownersOf } from '@edgewarn/web-utils/nexrad';
import { NEXRAD_CHUNK_AHEAD, NEXRAD_LOW_SWEEP_TOLERANCE_DEG } from '@/config/nexrad';
import { chunkObjectUrl, findNewestRingId, listChunks, listRingIds, previousRingId, probeRingTimestamp, timestampToMs, type NexradListingOptions } from '@edgewarn/web-utils/nexrad/feed';

/**
 * The newest finished sweep at a station's lowest elevation, read from the Level II chunk bucket.
 * With SAILS the lowest cut repeats inside a volume, so the newest one is often in the middle of the volume being received. Nothing is polled: a sweep still
 * arriving is not used.
 */

export interface LowSweep {
  field: CutField;
  /** The sweep's measured elevation, for the chip ("0.5°"). */
  angle: number;
  /** Time of the sweep's last radial, ISO 8601. */
  endedAt: string;
  /** Start of the volume the sweep belongs to, `YYYYMMDD-HHMMSS`. */
  volumeId: string;
}

export interface SweepDeps {
  fetcher?: typeof fetch;
  signal: AbortSignal;
  chunksUrl?: string;
  /** For an alert that has ended: the last sweep that ended at or before this time (epoch ms). */
  before?: number;
  /** Chunks fetched ahead of the one being decoded. */
  ahead?: number;
}

/** A listing or a chunk read failed outright (not an empty bucket): the route answers 502 "NEXRAD listing". */
export class NexradListingError extends Error {}
/** The chunks did not decode: the route answers 502 "NEXRAD decode". */
export class NexradDecodeError extends Error {}

/** Runs a listing or a fetch; a failure other than the deadline becomes a `NexradListingError`. */
async function listed<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (signal.aborted || error instanceof NexradListingError) throw error;
    throw new NexradListingError(error instanceof Error ? error.message : String(error), { cause: error });
  }
}

/** Elevations that carry `moment` within the tolerance of the lowest such angle: each SAILS repeat, or 0.9° where that is lowest. */
function lowPlans(vcp: Vcp, moment: string) {
  const plans = buildElevations(vcp).filter(plan => ownersOf(plan, moment).length);
  if (!plans.length) return [];
  const lowest = Math.min(...plans.map(plan => plan.nominalAngle));
  return plans.filter(plan => plan.nominalAngle - lowest <= NEXRAD_LOW_SWEEP_TOLERANCE_DEG);
}

/** Reads one volume up to the last low sweep its listing can reach, and returns the newest finished one. */
async function readVolume(site: string, id: number, moment: string, deps: SweepDeps): Promise<LowSweep | null> {
  const fetcher = deps.fetcher ?? globalThis.fetch;
  const options: NexradListingOptions = { fetcher, signal: deps.signal, chunksUrl: deps.chunksUrl };
  const chunks = await listed(listChunks(site, id, options), deps.signal);
  if (!chunks.length || chunks[0].sequence !== 1) return null;

  const lastRadialMs = new Map<number, number>();
  const finished: LowSweep[] = [];
  // Set from the decoder's VCP callback; `as` keeps the compiler from narrowing it to null for good.
  let assembler = null as ElevationAssembler | null;
  let noLowPlan = false;
  const decoder = new NexradDecoder(radial => {
    lastRadialMs.set(radial.elevationNumber, radial.timeMs);
    assembler?.accept(radial);
  }, {
    onVcp: vcp => {
      if (assembler || noLowPlan) return;
      const plans = lowPlans(vcp, moment);
      if (!plans.length) { noLowPlan = true; return; }
      assembler = new ElevationAssembler(vcp, plans.map(plan => ({ elevationId: plan.id, moments: [moment] })), {
        onRevision: revision => {
          // Paired reflectivity: the surveillance cut is provisional until the Doppler cut replaces it.
          if (revision.provisional) return;
          const endedMs = lastRadialMs.get(revision.field.cut) ?? revision.field.scanTimeMs;
          finished.push({ field: revision.field, angle: revision.field.elevation, endedAt: new Date(endedMs).toISOString(), volumeId: chunks[0].timestamp });
        },
      });
    },
  });
  const sequence = new ChunkSequence(decoder);
  const ahead = Math.max(1, deps.ahead ?? NEXRAD_CHUNK_AHEAD);
  const started = new Map<number, Promise<Uint8Array>>();
  const start = (index: number) => {
    const chunk = chunks[index];
    if (!chunk || started.has(index)) return;
    const bytes = fetcher(chunkObjectUrl(chunk.key, deps.chunksUrl), { signal: deps.signal }).then(async response => {
      if (!response.ok) throw new NexradListingError(`HTTP ${response.status} for ${chunk.key}`);
      return new Uint8Array(await response.arrayBuffer());
    });
    bytes.catch(() => undefined); // surfaced when awaited
    started.set(index, bytes);
  };

  for (let index = 0; index < chunks.length; index++) {
    // Chunks must arrive in sequence; a gap in the listing ends what can be read.
    if (chunks[index].sequence !== index + 1) break;
    for (let next = index; next < index + ahead; next++) start(next);
    const bytes = await listed(started.get(index)!, deps.signal);
    try {
      sequence.begin(chunks[index].key);
      decoder.push(bytes);
      sequence.end();
    } catch (error) {
      throw new NexradDecodeError(error instanceof Error ? error.message : String(error), { cause: error });
    }
    if (noLowPlan || assembler?.finished) break;
  }

  const usable = deps.before === undefined ? finished : finished.filter(sweep => Date.parse(sweep.endedAt) <= deps.before!);
  return usable.length ? usable.reduce((newest, sweep) => (sweep.endedAt > newest.endedAt ? sweep : newest)) : null;
}

/** Ring ids newest first, following the ring back over the ids the bucket holds. */
function newestFirst(ids: readonly number[], newest: number): number[] {
  const present = new Set(ids);
  const order: number[] = [];
  for (let id = newest, steps = 0; steps < ids.length && present.has(id); id = previousRingId(id), steps++) order.push(id);
  return order;
}

/** The volume being scanned at `before`: binary search on start times, newest first. */
async function volumeAt(order: number[], before: number, probe: (id: number) => Promise<string | null>): Promise<number> {
  let low = 0;
  let high = order.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    const started = await probe(order[middle]);
    if (started && timestampToMs(started) <= before) high = middle;
    else low = middle + 1;
  }
  return low;
}

/**
 * The newest finished sweep at the lowest elevation carrying `moment` (a Level II moment: REF, VEL, RHO),
 * or null when the bucket has none. When the newest volume has not finished one yet, its predecessor
 * (complete) is read. With `before`, the volume scanned at that time is read instead.
 */
export async function readLatestLowSweep(site: string, moment: string, deps: SweepDeps): Promise<LowSweep | null> {
  const options: NexradListingOptions = { fetcher: deps.fetcher, signal: deps.signal, chunksUrl: deps.chunksUrl };
  const probe = (id: number) => listed(probeRingTimestamp(site, id, options), deps.signal);
  const ids = await listed(listRingIds(site, options), deps.signal);
  const newest = await findNewestRingId(ids, probe);
  if (newest === null) return null;
  const order = newestFirst(ids, newest);
  const first = deps.before === undefined ? 0 : await volumeAt(order, deps.before, probe);
  for (const id of order.slice(first, first + 2)) {
    const sweep = await readVolume(site, id, moment, deps);
    if (sweep) return sweep;
  }
  return null;
}
