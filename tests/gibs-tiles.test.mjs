import test from 'node:test';
import assert from 'node:assert/strict';

import { GIBS_LAYERS, GIBS_SST_COLORMAP, gibsMatrixMaxZoom, gibsTileUrl } from '../src/config/gibs.ts';

test('the tile URL asks for the newest published tile, never a computed date', () => {
    const url = gibsTileUrl(GIBS_LAYERS.sst);
    assert.equal(
        url,
        'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/GHRSST_L4_MUR_Sea_Surface_Temperature/default/default/GoogleMapsCompatible_Level7/{z}/{y}/{x}.png',
    );
    // A date here is what 404s whenever the product is running behind the clock.
    assert.equal(/\d{4}-\d{2}-\d{2}/.test(url), false);
});

test('the matrix set level caps the source, because GIBS answers 400 above it', () => {
    assert.equal(gibsMatrixMaxZoom(GIBS_LAYERS.sst), 7);
    assert.equal(GIBS_LAYERS.sst.matrixSet, 'GoogleMapsCompatible_Level7');
    assert.throws(() => gibsMatrixMaxZoom({ matrixSet: 'GoogleMapsCompatible' }), /no level suffix/);
});

test('the SST legend mirrors the colours GIBS paints into the tiles', () => {
    const colormap = GIBS_SST_COLORMAP;
    assert.equal(colormap.units, '°C');
    assert.equal(colormap.type, 'gibs_sst');
    assert.equal(colormap.interpolate, true);
    // GIBS clamps everything below 0 °C and above 32 °C into the end bins.
    assert.deepEqual(colormap.range, [0, 32]);
    assert.ok(colormap.thresholds.length >= 10);
    for (let i = 1; i < colormap.thresholds.length; i += 1) {
        assert.ok(colormap.thresholds[i].value > colormap.thresholds[i - 1].value, `stop ${i} must ascend`);
    }
    assert.deepEqual(colormap.thresholds[0].rgb, [45, 0, 28]);
    assert.deepEqual(colormap.thresholds.at(-1).rgb, [110, 3, 0]);
});

test('the picker row id and WMTS layer id are distinct but stable', () => {
    assert.equal(GIBS_LAYERS.sst.id, 'gibs_sst');
    assert.equal(GIBS_LAYERS.sst.layer, 'GHRSST_L4_MUR_Sea_Surface_Temperature');
});
