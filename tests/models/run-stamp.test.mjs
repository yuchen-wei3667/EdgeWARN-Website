import test from 'node:test';
import assert from 'node:assert/strict';
import { formatRunStamp, parseRunStamp } from '../../src/utils/models/viewerParams.ts';

test('run stamp round-trips yyyy-mm-dd/hh', () => {
    const ms = Date.UTC(2026, 10, 2, 12);
    assert.equal(formatRunStamp(ms), '2026-11-02/12');
    for (const text of ['2026-11-02/12', '2026-11-02 12z', '2026110212', ' 2026-11-02T12 ']) assert.equal(parseRunStamp(text), ms);
    for (const text of ['2026-11-02', '2026-13-02/12', '2026-02-30/12', 'x']) assert.equal(parseRunStamp(text), null);
});
