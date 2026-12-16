import assert from 'node:assert/strict';
import test from 'node:test';
import { allowedSpcPath, spcFetchUrl } from '../src/utils/api/spcProxy.ts';

test('the SPC proxy passes the MD index, MD files and storm report CSVs', () => {
    for (const path of [
        'products/md/ActiveMD.kmz',
        'products/md/md1234.kmz',
        'products/md/2026/md1234.kmz',
        'climo/reports/today_torn.csv',
        'climo/reports/yesterday_hail.csv',
        'climo/reports/today_wind.csv',
    ]) assert.equal(allowedSpcPath(path), path, path);
});

test('the SPC proxy refuses every other path', () => {
    for (const path of [
        '', 'products/md/', 'products/md/md1234.html', 'products/outlook/day1otlk.html', 'climo/reports/today_filtered.csv',
        'products/md/../../etc/passwd.kmz', 'products/md//x.kmz', 'climo/reports/today_torn.csv/x', 'https://evil.example/x.kmz',
        'products/md/a.kmz?x=1', 'products/md/%2e%2e/a.kmz',
    ]) assert.equal(allowedSpcPath(path), null, path);
});

test('the client rewrites only allow-listed SPC URLs, and only in the browser', () => {
    assert.equal(spcFetchUrl('https://www.spc.noaa.gov/products/md/ActiveMD.kmz'), 'https://www.spc.noaa.gov/products/md/ActiveMD.kmz', 'server side');
    globalThis.window = {};
    try {
        assert.equal(spcFetchUrl('https://www.spc.noaa.gov/products/md/ActiveMD.kmz'), '/api/spc/products/md/ActiveMD.kmz');
        assert.equal(spcFetchUrl('http://www.spc.noaa.gov/climo/reports/today_torn.csv'), '/api/spc/climo/reports/today_torn.csv');
        assert.equal(spcFetchUrl('https://evil.example/products/md/ActiveMD.kmz'), 'https://evil.example/products/md/ActiveMD.kmz');
        assert.equal(spcFetchUrl('https://www.spc.noaa.gov/products/md/md1234.html'), 'https://www.spc.noaa.gov/products/md/md1234.html');
    } finally {
        delete globalThis.window;
    }
});
