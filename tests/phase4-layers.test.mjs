import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildLSRMarkerHtml,
    buildLSRPopupHtml,
    formatLSRMagnitude,
    getLSRCategoryStyle,
    getLSRFeatureKey,
} from '../src/components/Map/maplibre/lsrMaplibre.ts';
import { reportTitleCase } from '../src/components/Map/maplibre/reportPopup.ts';
import {
    buildCoCoRaHSPopupHtml,
    formatCoCoRaHSAmount,
    getCoCoRaHSAmountBin,
    getCoCoRaHSFeatureSignature,
    getCoCoRaHSMarkerColor,
    getCoCoRaHSMarkerRadius,
    getCoCoRaHSSamplingCellSizePx,
} from '../src/components/Map/maplibre/cocorahsMaplibre.ts';
import {
    buildNexradStationHtml,
    filterNexradSitesByZoom,
    getNexradStationPalette,
} from '../src/components/Map/maplibre/nexradMaplibreRender.ts';

import { outlookDetailHtml } from '../src/components/Map/utils/outlookPopup.ts';

test("SPC hazard popup lights its step on the probability scale from the feed's label", () => {
    const html = outlookDetailHtml({ id: 'spc:day1tornado:0:5% Tornado Risk', title: 'SPC Day 1 Tornado', subtitle: '5% Tornado Risk', properties: {} }, false);
    assert.ok(html.includes('>5% tornado risk</h3>'));
    assert.ok(/<span data-on[^>]*>5%<\/span>/.test(html));
    assert.ok(html.includes('2 of 7'));
});

// ---- LSR ----

function lsrFeature(typetext, type = 'X', overrides = {}) {
    return {
        id: 'lsr-1',
        properties: {
            typetext,
            type,
            magnitude: null,
            magf: null,
            unit: null,
            city: 'Norman',
            county: 'Cleveland',
            state: 'OK',
            st: 'OK',
            valid: '2026-05-01T12:00:00Z',
            source: 'Trained Spotter',
            remark: null,
            product_id: 'p1',
            ...overrides,
        },
        geometry: { type: 'Point', coordinates: [-97.4, 35.2] },
    };
}

test('LSR category styles match legacy badges', () => {
    assert.deepEqual(getLSRCategoryStyle(lsrFeature('Tornado')).label, 'TOR');
    assert.deepEqual(getLSRCategoryStyle(lsrFeature('Tornado')).bg, '#ef4444');
    assert.equal(getLSRCategoryStyle(lsrFeature('Large Hail')).label, 'HAL');
    assert.equal(getLSRCategoryStyle(lsrFeature('Thunderstorm Wind'), 'G').label, 'WND');
    assert.equal(getLSRCategoryStyle(lsrFeature('Flash Flood')).label, 'FLD');
    assert.equal(getLSRCategoryStyle(lsrFeature('Heavy Snow')).label, 'WXR');
    assert.equal(getLSRCategoryStyle(lsrFeature('Heavy Rain')).label, 'RAN');
    assert.equal(getLSRCategoryStyle(lsrFeature('Dust Devil')).label, 'LSR');
});

test('LSR magnitude prefers magnitude over magf', () => {
    assert.equal(formatLSRMagnitude(lsrFeature('Hail', 'H', { magnitude: '1.75', unit: 'in' })), '1.75 in');
    assert.equal(formatLSRMagnitude(lsrFeature('Hail', 'H', { magf: 60 })), '60');
    assert.equal(formatLSRMagnitude(lsrFeature('Hail')), null);
});

test('LSR feature keys are stable', () => {
    const feature = lsrFeature('Hail');
    assert.equal(getLSRFeatureKey(feature), getLSRFeatureKey(lsrFeature('Hail')));
    assert.ok(buildLSRMarkerHtml(feature).includes('HAL'));
    const popup = buildLSRPopupHtml({ ...feature, properties: { ...feature.properties, remark: '<b>x</b>' } });
    assert.ok(popup.includes('>Hail</h3>'));
    assert.ok(popup.includes('&lt;b&gt;x'));
});

test('report titles read in sentence case with NWS abbreviations spelled out', () => {
    assert.equal(reportTitleCase('FLOOD'), 'Flood');
    assert.equal(reportTitleCase('TSTM WND GST'), 'Thunderstorm wind gust');
    assert.equal(reportTitleCase('NON-TSTM WND DMG'), 'Non-thunderstorm wind damage');
    assert.equal(reportTitleCase('  '), '');
});

// ---- CoCoRaHS ----

function cocorahsFeature(precip, overrides = {}) {
    return {
        id: 'co-1',
        type: 'Feature',
        properties: {
            stationId: 'OK-CC-1',
            stationName: 'Norman 1N',
            network: 'OK_COCORAHS',
            valid: '2026-05-01T12:00:00Z',
            precipitation24h: precip,
            snow24h: null,
            snowDepth: null,
            reportHourLocal: 7,
            ...overrides,
        },
        geometry: { type: 'Point', coordinates: [-97.4, 35.2] },
    };
}

test('CoCoRaHS amount bins follow legacy thresholds', () => {
    assert.equal(getCoCoRaHSAmountBin(null), 'zero');
    assert.equal(getCoCoRaHSAmountBin(0), 'zero');
    assert.equal(getCoCoRaHSAmountBin(0.3), 'light');
    assert.equal(getCoCoRaHSAmountBin(0.5), 'moderate');
    assert.equal(getCoCoRaHSAmountBin(1.5), 'heavy');
    assert.equal(getCoCoRaHSAmountBin(3), 'extreme');
});

test('CoCoRaHS amount formatting handles trace and null', () => {
    assert.equal(formatCoCoRaHSAmount(null), '--');
    assert.equal(formatCoCoRaHSAmount(0), '0.00 in');
    assert.equal(formatCoCoRaHSAmount(0.005), 'Trace');
});

test('CoCoRaHS popup leads with the station, then precipitation, with blanks marked as not reported', () => {
    const html = buildCoCoRaHSPopupHtml(cocorahsFeature(0.42));
    assert.ok(html.includes('>Norman 1N</h3>'));
    assert.ok(html.indexOf('>0.42<') < html.indexOf('Snow depth'));
    assert.ok(html.includes('>N/R<'));
    assert.equal(formatCoCoRaHSAmount(1.234), '1.23 in');
});

test('CoCoRaHS marker colors follow bins', () => {
    assert.equal(getCoCoRaHSMarkerColor(cocorahsFeature(0)), '#94a3b8');
    assert.equal(getCoCoRaHSMarkerColor(cocorahsFeature(0.2)), '#38bdf8');
    assert.equal(getCoCoRaHSMarkerColor(cocorahsFeature(1)), '#22c55e');
    assert.equal(getCoCoRaHSMarkerColor(cocorahsFeature(2)), '#f59e0b');
    assert.equal(getCoCoRaHSMarkerColor(cocorahsFeature(5)), '#ef4444');
});

test('CoCoRaHS sampling and radius buckets match legacy behavior', () => {
    assert.equal(getCoCoRaHSSamplingCellSizePx(3), 18);
    assert.equal(getCoCoRaHSSamplingCellSizePx(4), 14);
    assert.equal(getCoCoRaHSSamplingCellSizePx(5), 10);
    assert.equal(getCoCoRaHSSamplingCellSizePx(6), 6);
    assert.equal(getCoCoRaHSSamplingCellSizePx(8), 0);
    assert.equal(getCoCoRaHSMarkerRadius(5), 3);
    assert.equal(getCoCoRaHSMarkerRadius(7), 4);
    assert.equal(getCoCoRaHSMarkerRadius(9), 5);
    assert.ok(getCoCoRaHSFeatureSignature(cocorahsFeature(1)).startsWith('co-1|'));
});

// ---- NEXRAD ----

test('NEXRAD zoom filtering matches legacy buckets', () => {
    const sites = [
        { id: 'KTLX', lat: 35.33, lon: -97.27 },
        { id: 'KINX', lat: 36.17, lon: -95.56 },
    ];
    assert.deepEqual(filterNexradSitesByZoom(sites, 8, null), sites);
    assert.deepEqual(filterNexradSitesByZoom(sites, 3, 'KTLX'), [sites[0]]);
    assert.deepEqual(filterNexradSitesByZoom(sites, 3, null), []);
});

test('NEXRAD station badges keep legacy palette and sizes', () => {
    assert.equal(getNexradStationPalette('selected').background, '#166534');
    assert.equal(getNexradStationPalette('available').background, '#1d4ed8');
    const compact = buildNexradStationHtml('KTLX', 'available', 5);
    assert.equal(compact.width, 42);
    assert.ok(compact.html.includes('KTLX'));
    const full = buildNexradStationHtml('KTLX', 'available', 8);
    assert.equal(full.width, 48);
});
