import { goesFrameKey, type GoesSectorId } from '@edgewarn/web-utils/goes';
import type { GoesSatellite } from '../../../../config/goes.ts';

/**
 * The key of a product's frames, tiles and timeline: `<product>@<sector>` for GOES-East, with `-west` after it for
 * GOES-West. The two scan their sectors on the same schedule, often starting in the same second, so a key without the
 * satellite would mix them. East's key is also the one its composites are already kept on disk under.
 */
export const goesViewKey = (productId: string, satellite: GoesSatellite, sector: GoesSectorId): string =>
    `${goesFrameKey(productId, sector)}${satellite === 'west' ? '-west' : ''}`;
