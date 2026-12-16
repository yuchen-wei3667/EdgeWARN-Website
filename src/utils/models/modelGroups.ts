import { groupModels, type ModelId } from '@edgewarn/web-utils/models';

/** For ids sorted best first (search results): the groups ordered by their best id, each keeping that order. */
export function groupModelsByRank(ids: readonly ModelId[]): ReturnType<typeof groupModels> {
    const at = new Map(ids.map((id, index) => [id, index]));
    return groupModels(ids).sort((a, b) => at.get(a.ids[0])! - at.get(b.ids[0])!);
}
