import test from 'node:test';
import assert from 'node:assert/strict';
import { stormDotText } from '../../src/utils/models/tracks/popup.ts';
import { hafsDatasetId, hafsTrackModel } from '@edgewarn/web-utils/models';
import { modelFrameId } from '../../src/utils/models/protocol.ts';

const DOT = { model: 'hfsa', validMs: Date.UTC(2026, 9, 29, 18), leadHours: 42, lat: 24.3, lon: -80.1, windKt: 85, pressureHpa: 962.4 };

test('a track dot reads as model, valid time, lead, position, wind, pressure and category', () => {
    const text = stormDotText(DOT);
    assert.equal(text.title, 'HAFS-A');
    assert.deepEqual(text.rows, [
        { label: 'Valid', value: 'Oct 29, 18:00Z' },
        { label: 'Lead', value: '+42 h' },
        { label: 'Position', value: '24.30°N 80.10°W' },
        { label: 'Max wind', value: '85 kt' },
        { label: 'Min pressure', value: '962 hPa' },
        { label: 'Category', value: 'Category 2 hurricane' },
    ]);
});

test('hemisphere letters follow the sign of the coordinates', () => {
    const text = stormDotText({ ...DOT, model: 'hfsb', lat: -12.5, lon: 151.25 });
    assert.equal(text.title, 'HAFS-B');
    assert.equal(text.rows[2].value, '12.50°S 151.25°E');
});

test('a missing wind or pressure reads as a dash, and has no category', () => {
    const text = stormDotText({ ...DOT, windKt: null, pressureHpa: null });
    assert.deepEqual(text.rows.slice(3).map(row => row.value), ['—', '—', '—']);
});

test('wind picks the Saffir-Simpson names at their thresholds', () => {
    const category = windKt => stormDotText({ ...DOT, windKt }).rows[5].value;
    assert.equal(category(30), 'Tropical depression');
    assert.equal(category(34), 'Tropical storm');
    assert.equal(category(64), 'Category 1 hurricane');
    assert.equal(category(137), 'Category 5 hurricane');
});

test('hurricane dataset ids name the track model, any other id none', () => {
    assert.equal(hafsTrackModel('hafs-a'), 'hfsa');
    assert.equal(hafsTrackModel('hafs-b'), 'hfsb');
    assert.equal(hafsTrackModel('hrrr'), null);
    assert.equal(hafsDatasetId('hfsb'), 'hafs-b');
});

test('two storms of one hurricane model never share a frame id, and other frames keep theirs', () => {
    const ref = { model: 'hafs-a', product: 'mean', fieldId: 'f', initMs: 1, minutes: 180 };
    assert.notEqual(modelFrameId({ ...ref, storm: '22e' }), modelFrameId({ ...ref, storm: '23e' }));
    assert.equal(modelFrameId(ref), 'hafs-a|f|1|180|mean');
    assert.equal(modelFrameId({ ...ref, storm: '22e' }), 'hafs-a|f|1|180|mean|s22e');
});
