import type { ModelDataset } from '@edgewarn/web-utils/models';
import { runCycle, type ModelRunInfo } from '@edgewarn/web-utils/models';
import { pad2 } from '@/utils/helpers/format';

type RunState = 'complete' | 'publishing' | 'pending';

interface RunRow {
    initMs: number;
    /** `Sun 25 Oct 12Z` */
    label: string;
    state: RunState;
    /** Steps out so far and steps the run will have; for a model that thins out, its own step list, not file numbers. */
    done: number;
    total: number;
    /** `Complete`, `Publishing 48 of 209`, `Not out yet` */
    text: string;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function runLabel(initMs: number): string {
    const d = new Date(initMs);
    return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${pad2(d.getUTCHours())}Z`;
}

/** One row per listed run, newest first as given. */
export function runRows(runs: readonly ModelRunInfo[], dataset: ModelDataset): RunRow[] {
    return runs.map((run) => {
        const indices = dataset.fileIndices(runCycle(run.initMs));
        const total = indices.length;
        const done = indices.filter((i) => i < run.published).length;
        const state: RunState = run.published === 0 ? 'pending' : done >= total ? 'complete' : 'publishing';
        const text = state === 'complete' ? 'Complete' : state === 'pending' ? 'Not out yet' : `Publishing ${done} of ${total}`;
        return { initMs: run.initMs, label: runLabel(run.initMs), state, done, total, text };
    });
}

/** The selected run is still being published: it is out, but not every step is. */
export function runIsPublishing(selected: ModelRunInfo | null, dataset: ModelDataset): boolean {
    if (!selected) return false;
    return runRows([selected], dataset)[0].state === 'publishing';
}
