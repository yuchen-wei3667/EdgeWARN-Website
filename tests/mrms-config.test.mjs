import test from 'node:test';
import assert from 'node:assert/strict';
import { getMrmsBudgets, MRMS_BUDGETS_DESKTOP, MRMS_BUDGETS_PHONE } from '../src/config/mrms.ts';
import { isPhoneClass } from '../src/utils/helpers/device.ts';

test('phone class means 4 GB or less, or a coarse pointer under the md breakpoint', () => {
    assert.equal(isPhoneClass({ deviceMemory: 4 }), true);
    assert.equal(isPhoneClass({ deviceMemory: 8 }), false);
    assert.equal(isPhoneClass({ coarsePointer: true, viewportWidth: 390 }), true);
    assert.equal(isPhoneClass({ coarsePointer: true, viewportWidth: 1024 }), false);
    assert.equal(isPhoneClass({ viewportWidth: 390 }), false);
    assert.equal(isPhoneClass({}), false);
});

test('budgets: fixed values per device class, and workers capped by core count', () => {
    assert.deepEqual(getMrmsBudgets({ deviceMemory: 8, hardwareConcurrency: 16 }), MRMS_BUDGETS_DESKTOP);
    assert.deepEqual(getMrmsBudgets({ deviceMemory: 2 }), MRMS_BUDGETS_PHONE);
    assert.equal(MRMS_BUDGETS_DESKTOP.gzCacheBytes, 400 * 1024 * 1024);
    assert.equal(MRMS_BUDGETS_PHONE.gzCacheBytes, 150 * 1024 * 1024);
    assert.equal(MRMS_BUDGETS_DESKTOP.gpuTileBytes, 192 * 1024 * 1024);
    assert.equal(MRMS_BUDGETS_PHONE.gpuTileBytes, 64 * 1024 * 1024);
    assert.equal(MRMS_BUDGETS_DESKTOP.gzCacheMaxAgeMs, 6 * 3600_000);
    assert.equal(getMrmsBudgets({ hardwareConcurrency: 2 }).workerCount, 1);
    assert.equal(getMrmsBudgets({ hardwareConcurrency: 8 }).workerCount, 3);
    assert.equal(MRMS_BUDGETS_DESKTOP.prefetchFrames, 3);
    assert.equal(MRMS_BUDGETS_PHONE.prefetchFrames, 1);
});
