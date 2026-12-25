import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { chartLevels, profileColumn, profileNumbers, readWindProfile } from '../src/utils/nexrad/windProfile.ts';
import { LAYER_LABELS, fitHodograph, nearestBarb, timeHeight } from '../src/components/Map/ui/windProfile/windProfileModel.ts';

const level = (altitudeM, directionDeg, speedKt, extra = {}) => ({
    altitudeM, directionDeg, speedKt, u: 0, v: 0, w: null, rmsKt: 4, divergence: null, slantRangeM: 20_000, elevationDeg: 1, ...extra,
});
/** A profile every 300 m up to `topM` whose wind is `wind(aglM)` in m/s. */
const profileOf = (wind, topM = 9000, volumeId = '20240426-203318') => ({
    volumeId,
    levels: Array.from({ length: Math.floor(topM / 300) }, (_, i) => {
        const aglM = (i + 1) * 300;
        const { u, v } = wind(aglM);
        return { aglM, u, v, fromDeg: 270, knots: Math.hypot(u, v) * 1.943844, rmsKt: 3 };
    }),
});
const near = (actual, expected, tolerance, what) => assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual}, expected ${expected}`);

test('the NWS chart\'s winds: no fixed-circle rows, and the longer range where two share a height', () => {
    const levels = chartLevels({
        radarHeightM: 300,
        levels: [
            level(914, 159, 37, { divergence: -0.0001652, slantRangeM: 30_002 }),
            level(914, 157, 36, { slantRangeM: 21_000 }),
            level(610, 180, 27, { slantRangeM: 10_501, rmsKt: 6 }),
            level(610, 180, 23, { slantRangeM: 11_519, rmsKt: 6.1 }),
            level(300, 90, 5),
        ],
    });
    assert.deepEqual(levels.map((l) => [l.aglM, l.fromDeg, l.knots]), [[310, 180, 23], [614, 157, 36]]);
});

test('shear and helicity of winds with a known answer', () => {
    // Westerly rising 5 m/s per km: the lowest wind (300 m) is carried to the ground.
    const straight = profileNumbers(profileOf((z) => ({ u: 0.005 * z, v: 0 })), { u: 10, v: -8 });
    near(straight.shear1Km, 3.5, 0.05, '0-1 km shear');
    near(straight.shear6Km, 28.5, 0.05, '0-6 km shear');
    // A straight hodograph: helicity is the wind change times the distance of the motion from the line.
    near(straight.helicity3Km, 8 * 13.5, 1.5, '0-3 km helicity');
    // Straight shear to the east puts the right mover to the south of the mean wind and the left mover to the north.
    near(straight.rightMover.v, -7.5, 0.05, 'right mover');
    near(straight.leftMover.v, 7.5, 0.05, 'left mover');
    assert.deepEqual(straight.motion, { u: 10, v: -8 });
});

test('a wind veering with height has positive helicity, and backing negative', () => {
    const turning = (sign) => (z) => ({ u: -15 * Math.cos((z / 3000) * Math.PI), v: sign * 15 * Math.sin((z / 3000) * Math.PI) });
    assert.ok(profileNumbers(profileOf(turning(1)), { u: 0, v: 0 }).helicity3Km > 300);
    assert.ok(profileNumbers(profileOf(turning(-1)), { u: 0, v: 0 }).helicity3Km < -300);
});

test('numbers are missing where the winds do not reach, never guessed', () => {
    const shallow = profileNumbers(profileOf(() => ({ u: 10, v: 0 }), 2000), null);
    assert.equal(shallow.shear6Km, null);
    assert.equal(shallow.rightMover, null);
    assert.equal(shallow.motion, null);
    assert.equal(shallow.helicity1Km, null, 'no motion to be relative to');
    assert.notEqual(shallow.shear1Km, null);
    const holed = profileOf((z) => ({ u: z / 100, v: 0 }));
    holed.levels = holed.levels.filter((l) => l.aglM < 1500 || l.aglM > 4000);
    const numbers = profileNumbers(holed, { u: 5, v: 5 });
    assert.equal(numbers.shear6Km, null, 'a hole of more than a kilometre');
    assert.equal(numbers.helicity3Km, null);
    assert.notEqual(numbers.shear1Km, null);
    assert.equal(profileColumn({ levels: [] }), null);
    assert.equal(profileNumbers({ levels: [] }, null).shear1Km, null);
});

test('a volume without a profile is null and asked for again; a bad reply is an error', async () => {
    let asked = 0;
    const missing = async (url) => { asked++; assert.match(url, /OAX_NVW_2024_04_26_20_33_18$/); return new Response('', { status: 404 }); };
    assert.equal(await readWindProfile('KOAX', '20240426-203318', { fetcher: missing }), null);
    assert.equal(await readWindProfile('KOAX', '20240426-203318', { fetcher: missing }), null);
    assert.equal(asked, 2);
    await assert.rejects(readWindProfile('KOAX', '20240426-203318', { fetcher: async () => new Response('', { status: 500 }) }), /HTTP 500/);
});

test('the hodograph is framed on its winds with the origin in view, in rings of the user\'s unit', () => {
    const winds = [{ u: 30, v: 4 }, { u: 12, v: 28 }, { u: -6, v: 9 }];
    const { hodograph, origin, rings } = fitHodograph(200, winds, 'kts');
    for (const { x, y } of [origin, ...winds.map((w) => hodograph.point(w.u, w.v))]) assert.ok(x > 5 && x < 195 && y > 5 && y < 195, `${x},${y}`);
    assert.ok(hodograph.point(30, 4).x > origin.x && hodograph.point(12, 28).y < origin.y, 'east is right and north is up');
    // A wind of 20 kt sits on the first ring, wherever the frame is.
    const twenty = hodograph.point(20 / 1.943844, 0);
    near(twenty.x - origin.x, rings[0].r, 0.05, 'first ring');
    assert.deepEqual(rings.slice(0, 3).map((r) => r.label), ['20', '40', '60']);
    assert.ok(fitHodograph(200, [], 'mph').rings.length >= 1);
});

test('the time chart: columns in time order, height upward, layers coloured, and no overlapping barbs', () => {
    const profiles = [profileOf(() => ({ u: 12, v: 0 }), 9000, '20240426-202700'), profileOf(() => ({ u: 12, v: 0 }), 9000)];
    const chart = timeHeight(profiles, 480, 240, 'ft');
    assert.ok(chart.columns[0] < chart.columns[1]);
    const first = chart.barbs.filter((b) => b.profile === 0);
    first.slice(1).forEach((b, i) => assert.ok(first[i].y - b.y >= 11));
    assert.deepEqual([first[0].layer, first.at(-1).layer], [0, 3]);
    assert.ok(chart.barbs.every((b) => b.y >= chart.plot.top && b.y <= chart.plot.bottom));
    assert.deepEqual(chart.ticks.map((t) => t.label), ['0', '5', '10', '15', '20', '25', '30']);
    assert.deepEqual(timeHeight(profiles, 480, 240, 'm').ticks.map((t) => t.label), ['0', '2', '4', '6', '8', '10']);
    const hit = nearestBarb(chart, chart.columns[1] + 3, first[2].y);
    assert.deepEqual([hit.profile, hit.y], [1, first[2].y]);
    assert.equal(nearestBarb({ barbs: [] }, 1, 1), null);
    assert.deepEqual(LAYER_LABELS, ['0–1', '1–3', '3–6', '6–9', '9–12']);
});

const css = readFileSync(new URL('../src/components/Map/ui/windProfile/windProfile.module.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));

test('wind profile styles: values only in the token block, every token declared and used, no width breakpoints', () => {
    const [root, ...rest] = rules;
    assert.equal(root.selector, '.root');
    for (const { selector, body } of rest) {
        for (const part of selector.split(',')) assert.match(part, /\.[a-z]/i, `${part}: a module selector needs a local class`);
        const stripped = body.replace(/var\(--[\w-]+\)/g, '');
        assert.doesNotMatch(stripped, /#[0-9a-f]{3,8}\b|rgba?\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ms|s|deg)(?![\w])/i, selector);
    }
    const declared = new Set([...css.matchAll(/(--wp-[\w-]+)\s*:/g)].map((m) => m[1]));
    const used = new Set([...css.matchAll(/var\((--wp-[\w-]+)/g)].map((m) => m[1]));
    assert.deepEqual([...used].filter((name) => !declared.has(name)), []);
    assert.deepEqual([...declared].filter((name) => !used.has(name)), []);
    for (const [, name] of root.body.matchAll(/var\(--ew-[\w-]+([^)]*)\)/g)) assert.match(name, /,/);
    assert.doesNotMatch(css, /@media[^{]*width/);
});
