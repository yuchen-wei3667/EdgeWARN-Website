import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { createCanvas } from '@napi-rs/canvas';

import { drawCloudLayer } from '../src/components/Dashboard/horizon/clouds.ts';
import { cardTheme } from '../src/components/Dashboard/horizon/theme.ts';
import { parseCardTint } from '../src/components/Dashboard/horizon/color.ts';
import { buildScene, bodyPoint } from '../src/components/Dashboard/horizon/scene.ts';
import { dayOfYear, declinationDeg, oppositeAltitude, solarPosition } from '@edgewarn/web-utils/geo';

test('card tints read as numbers, and transparent as nothing', () => {
  assert.deepEqual(parseCardTint('rgb(54 118 158 / 0.55)'), [54, 118, 158, 0.55]);
  assert.deepEqual(parseCardTint('transparent'), [0, 0, 0, 0]);
});

test('the sun is near 73 degrees at Boulder solar noon on the June solstice', () => {
  const position = solarPosition(40, -105, new Date('2026-06-21T19:00:00Z'));
  assert.ok(Math.abs(position.altitudeDeg - 73.4) < 1, `altitude ${position.altitudeDeg}`);
  assert.ok(Math.abs(position.azimuthDeg - 180) < 3, `azimuth ${position.azimuthDeg}`);
});

test('the sun is below the horizon at local midnight, and the picture moon is opposite it', () => {
  const sun = solarPosition(40, -105, new Date('2026-06-22T07:00:00Z'));
  assert.ok(sun.altitudeDeg < -20);
  assert.equal(oppositeAltitude(sun), -sun.altitudeDeg);
});

test('day of the year follows the calendar at the target longitude', () => {
  assert.equal(dayOfYear(new Date('2026-01-01T12:00:00Z'), -97), 1);
  assert.equal(dayOfYear(new Date('2026-06-21T19:00:00Z'), -105), 172);
  // 03:00 UTC on 22 June is still the evening of 21 June in Dallas.
  assert.equal(dayOfYear(new Date('2026-06-22T03:00:00Z'), -97), 172);
});

test('declination swings with the season', () => {
  assert.ok(Math.abs(declinationDeg(172) - 23.44) < 0.5);
  assert.ok(Math.abs(declinationDeg(355) + 23.44) < 0.5);
  assert.ok(Math.abs(declinationDeg(80)) < 1);
});

test('day length depends on latitude and season', () => {
  const length = (lat, iso) => { const p = solarPosition(lat, 0, new Date(iso)); return p.sunsetHour - p.sunriseHour; };
  assert.ok(Math.abs(length(0, '2026-03-20T12:00:00Z') - 12) < 0.2);
  assert.ok(length(40, '2026-06-21T12:00:00Z') > 14.5);
  assert.ok(length(40, '2026-12-21T12:00:00Z') < 9.5);
  assert.ok(length(40, '2026-12-21T12:00:00Z') > 8.5);
});

test('far north in midsummer the sun does not set, and in midwinter it does not rise', () => {
  const summer = solarPosition(75, 0, new Date('2026-06-21T12:00:00Z'));
  assert.equal(summer.sunriseHour, null);
  assert.ok(summer.altitudeDeg > 0);
  const winter = solarPosition(75, 0, new Date('2026-12-21T12:00:00Z'));
  assert.equal(winter.sunsetHour, null);
  assert.ok(winter.altitudeDeg < 0);
});

test('the noon sun is lower in winter than in summer at the same latitude', () => {
  const summer = solarPosition(32.8, -96.8, new Date('2026-06-21T18:00:00Z'));
  const winter = solarPosition(32.8, -96.8, new Date('2026-12-21T18:00:00Z'));
  assert.ok(summer.noonAltitudeDeg - winter.noonAltitudeDeg > 40);
});

test('cloud analysis refines clear and cloudy skies but never clears a rainy one', () => {
  const sun = solarPosition(40, -105, new Date('2026-06-21T19:00:00Z'));
  assert.equal(buildScene({ category: 'partly-cloudy-day', cloudCoverPercent: 80, sun, seed: 'a' }).cloudCover, 0.8);
  assert.equal(buildScene({ category: 'rain', cloudCoverPercent: 5, sun, seed: 'a' }).cloudCover, 0.95);
});

test('thunder and snow set their precipitation, and night turns the sun into the moon', () => {
  const day = solarPosition(40, -105, new Date('2026-06-21T19:00:00Z'));
  assert.equal(buildScene({ category: 'thunder', sun: day, seed: 'a' }).precipitation, 'storm');
  assert.equal(buildScene({ category: 'snow', sun: day, seed: 'a' }).precipitation, 'snow');
  const night = buildScene({ category: 'clear-night', sun: solarPosition(40, -105, new Date('2026-06-22T07:00:00Z')), seed: 'a' });
  assert.equal(night.body.kind, 'moon');
  assert.equal(night.isNightCategory, true);
});

test('the sun crosses from rising on the left to setting on the right, and rises with altitude', () => {
  const east = bodyPoint({ kind: 'sun', altitudeDeg: 10, path: 0.1 }, 1000, 500);
  const west = bodyPoint({ kind: 'sun', altitudeDeg: 10, path: 0.9 }, 1000, 500);
  const high = bodyPoint({ kind: 'sun', altitudeDeg: 60, path: 0.5 }, 1000, 500);
  assert.ok(east.x < high.x && high.x < west.x);
  assert.ok(high.y < east.y);
});

test('the sun is at the middle of its path at solar noon and nearer the left in the morning', () => {
  const noon = buildScene({ category: 'clear-day', sun: solarPosition(32.8, -96.8, new Date('2026-06-21T18:00:00Z')), seed: 'a' });
  const morning = buildScene({ category: 'clear-day', sun: solarPosition(32.8, -96.8, new Date('2026-06-21T14:00:00Z')), seed: 'a' });
  assert.ok(Math.abs(noon.body.path - 0.5) < 0.05, `noon path ${noon.body.path}`);
  assert.ok(morning.body.path < noon.body.path);
});

test('the horizon stylesheet keeps raw numbers inside its token block', () => {
  const css = readFileSync(new URL('../src/components/Dashboard/horizon/horizon.module.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const offenders = [];
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const declarations = body.split(';').map(part => part.trim()).filter(Boolean);
    if (declarations.every(declaration => declaration.startsWith('--hz-'))) continue;
    const stripped = body.replace(/var\(--[\w-]+\)/g, '');
    for (const found of stripped.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ms|s|%)(?![\w])/gi)) {
      if (/^-?0*\.?0+(?:px|rem|em|ms|s|%)$/.test(found[0]) || found[0] === '100%') continue;
      offenders.push(`${selector.trim()}: ${found[0]}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('the cloud layer draws its sprites on an injected canvas, so it runs without a DOM', () => {
  const scene = buildScene({ category: 'partly-cloudy-day', cloudCoverPercent: 60, sun: solarPosition(41, -73.8, new Date('2026-10-16T12:00:00Z')), seed: 'test' });
  const made = [];
  const target = createCanvas(400, 300);
  drawCloudLayer(target.getContext('2d'), 400, 400, 300, 1, scene, cardTheme(scene.category), (width, height) => {
    const canvas = createCanvas(width, height);
    made.push(canvas);
    return { canvas, ctx: canvas.getContext('2d') };
  });
  assert.ok(made.length > 0);
});
