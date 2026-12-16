import test from 'node:test';
import assert from 'node:assert/strict';
import { GOES_PRODUCTS, GOES_RGB_PRODUCTS } from '@edgewarn/web-utils/goes';
import { isGoesS3Product } from '../src/components/Map/layers/goes/goesSource.ts';
import { isMrmsProduct, canonicalProductId } from '../src/components/Map/layers/mrms/mrmsSource.ts';
import { createEdgeWARNClient } from '../src/utils/api/clients.ts';

test('all GOES bands and composites use S3 regardless of legacy source configuration', () => {
    const previous = process.env.NEXT_PUBLIC_GOES_SOURCE;
    try {
        for (const value of ['ewmrs', 's3', '']) {
            process.env.NEXT_PUBLIC_GOES_SOURCE = value;
            for (const id of [...GOES_PRODUCTS, ...GOES_RGB_PRODUCTS]) assert.equal(isGoesS3Product(id), true, id);
        }
        assert.equal(isGoesS3Product('unknown'), false);
    } finally {
        if (previous === undefined) delete process.env.NEXT_PUBLIC_GOES_SOURCE;
        else process.env.NEXT_PUBLIC_GOES_SOURCE = previous;
    }
});

test('legacy MRMS selections resolve to the S3 catalog', () => {
    assert.equal(isMrmsProduct('MRMS_MergedReflectivityQC'), true);
    assert.equal(canonicalProductId('MRMS_MergedReflectivityQC'), 'MergedReflectivityQCComposite_00.50');
});

test('the API client exposes no NEXRAD, GOES/MRMS render-product or RAP routes', () => {
    const api = createEdgeWARNClient('https://unused.example');
    for (const method of ['getAvailableProducts', 'getProductTimestamps', 'getValidTiles', 'getTileUrl', 'fetchTileChunk', 'renderTileChunk']) {
        assert.equal(typeof api[method], 'undefined', method);
    }
    for (const method of ['getRapLayers', 'getRapLayerTimestamps', 'getRapMetadata', 'fetchRapData', 'getRapMappings']) {
        assert.equal(typeof api[method], 'undefined', method);
    }
    // NEXRAD volumes come straight from Unidata's buckets.
    for (const method of ['getNexradSites', 'getNexradSiteScans', 'fetchNexradSweep']) {
        assert.equal(typeof api[method], 'undefined', method);
    }
});
