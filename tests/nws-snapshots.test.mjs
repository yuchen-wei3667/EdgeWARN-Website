import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchNewestNWSAlerts, nwsAlertsFailureText } from '../src/utils/alerts/nws-snapshots.ts';

function fakeApi(timestamps) {
    const requested = [];
    return {
        requested,
        fetchNWSTimestamps: async () => timestamps,
        downloadNWS: async (timestamp) => {
            requested.push(timestamp);
            return { type: 'nws', timestamp, data: { type: 'FeatureCollection', features: [{ id: timestamp }] } };
        },
    };
}

test('background alerts read the newest snapshot from a newest-first list', async () => {
    const list = ['20261223-140128', '20261223-140023', '20261222-235916'];
    const api = fakeApi(list);
    assert.deepEqual(await fetchNewestNWSAlerts(api), [{ id: '20261223-140128' }]);
    assert.deepEqual(api.requested, ['20261223-140128']);
    assert.equal(list[0], '20261223-140128', 'the API list is not reordered in place');
});

test('background alerts read the newest snapshot from an oldest-first list', async () => {
    const api = fakeApi(['20261222-235916', '20261223-140023', '20261223-140128']);
    await fetchNewestNWSAlerts(api);
    assert.deepEqual(api.requested, ['20261223-140128']);
});

test('no snapshots is not a download', async () => {
    const api = fakeApi([]);
    assert.equal(await fetchNewestNWSAlerts(api), null);
    assert.deepEqual(api.requested, []);
});

test('a failed snapshot load rejects, so the caller can say so', async () => {
    const api = { ...fakeApi(['20261223-140128']), downloadNWS: async () => { throw new Error('503'); } };
    await assert.rejects(fetchNewestNWSAlerts(api), /503/);
});

test('the failure text says whether older alerts are still on the map', () => {
    assert.match(nwsAlertsFailureText(0), /^Can't load NWS alerts/);
    assert.match(nwsAlertsFailureText(12), /last ones loaded/);
});
