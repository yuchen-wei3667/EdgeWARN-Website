import { fromHalf } from '@edgewarn/web-utils/grib2';

/**
 * Every float16 bit pattern as a float32. Float32 holds every float16 value exactly (NaN, infinities and
 * subnormals too), so one lookup gives what `fromHalf` computes, without its power of two per value. The hot
 * loops (recipes, decimation, ensemble reductions, contours, the readout) read stored values through this.
 */
export const HALF_TO_FLOAT: Float32Array = (() => {
    const table = new Float32Array(0x10000);
    for (let h = 0; h < 0x10000; h++) table[h] = fromHalf(h);
    return table;
})();
