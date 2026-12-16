import { DEFAULT_MAP_PRODUCT } from '../constants';
import { canonicalProductId } from '../layers/mrms/mrmsSource';
import { NO_MRMS } from './mapUrlState';

/** Stands for "the default MRMS product" when a link asks for radar only. */
export const DEFAULT_MRMS = 'default';

/**
 * The layer key a link's `mrms` value turns on. Older links carry legacy ids (`MRMS_MESH`); layers are keyed by
 * the S3 id, so the value goes through the catalog's alias table before lookup. `none` passes through.
 */
export function mrmsLinkProductId(value: string): string {
    if (value === DEFAULT_MRMS) return DEFAULT_MAP_PRODUCT;
    return value === NO_MRMS ? value : canonicalProductId(value);
}
