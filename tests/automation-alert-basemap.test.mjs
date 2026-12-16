import assert from 'node:assert/strict';
import test from 'node:test';
import { PbfWriter } from 'pbf';

import { renderBasemap } from '../src/server/automation/basemap/basemapCanvas.ts';
import { GlyphSource, decodeGlyphs, layoutText, rasterizeText } from '../src/server/automation/basemap/basemapGlyphs.ts';

/** A one-layer vector tile: polygons given as rings of tile coordinates (extent 4096), each with a `class`. */
function encodeTile(layer, polygons) {
  const keys = ['class'];
  const values = [...new Set(polygons.map(p => p.class))];
  const zigzag = n => (n << 1) ^ (n >> 31);
  const writeFeature = (feature, pbf) => {
    pbf.writePackedVarint(2, [0, values.indexOf(feature.class)]);
    pbf.writeVarintField(3, 3);
    const commands = [];
    let x = 0, y = 0;
    feature.ring.forEach(([px, py], i) => {
      if (i === 0) commands.push((1 << 3) | 1);
      if (i === 1) commands.push(((feature.ring.length - 1) << 3) | 2);
      commands.push(zigzag(px - x), zigzag(py - y));
      x = px; y = py;
    });
    commands.push((1 << 3) | 7);
    pbf.writePackedVarint(4, commands);
  };
  const writeLayer = (_, pbf) => {
    pbf.writeStringField(1, layer);
    for (const polygon of polygons) pbf.writeMessage(2, writeFeature, polygon);
    for (const key of keys) pbf.writeStringField(3, key);
    for (const value of values) pbf.writeMessage(4, (v, p) => p.writeStringField(1, v), value);
    pbf.writeVarintField(5, 4096);
    pbf.writeVarintField(15, 2);
  };
  const out = new PbfWriter();
  out.writeMessage(3, writeLayer, null);
  return out.finish();
}

const square = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];

/** Left half of the tile is class `a`, right half class `b`. */
const TILE = encodeTile('landuse', [
  { class: 'a', ring: square(0, 0, 2048, 4096) },
  { class: 'b', ring: square(2048, 0, 4096, 4096) },
]);

function glyphFile(chars) {
  const writeGlyph = (glyph, pbf) => {
    pbf.writeVarintField(1, glyph.id);
    pbf.writeBytesField(2, new Uint8Array((glyph.width + 6) * (glyph.height + 6)).fill(255));
    pbf.writeVarintField(3, glyph.width);
    pbf.writeVarintField(4, glyph.height);
    pbf.writeSVarintField(5, 1);
    pbf.writeSVarintField(6, -9);
    pbf.writeVarintField(7, glyph.advance);
  };
  const stack = (_, pbf) => {
    pbf.writeStringField(1, 'Test');
    pbf.writeStringField(2, '0-255');
    for (const char of chars) pbf.writeMessage(3, writeGlyph, { id: char.codePointAt(0), width: char === ' ' ? 0 : 10, height: char === ' ' ? 0 : 17, advance: char === ' ' ? 6 : 13 });
  };
  const out = new PbfWriter();
  out.writeMessage(1, stack, null);
  return out.finish();
}

/** A fetcher that serves the style's parts from memory. */
function fakeFetcher(tile, glyphs = glyphFile('AB ')) {
  return async url => {
    if (url.includes('/tiles/')) return new Response(tile);
    if (url.endsWith('.pbf')) return new Response(glyphs);
    return new Response('{}', { status: 404 });
  };
}

const baseStyle = layers => ({
  sources: { test: { type: 'vector', tiles: ['https://example.test/tiles/{z}/{x}/{y}.pbf'], maxzoom: 14 } },
  glyphs: 'https://example.test/fonts/{fontstack}/{range}.pbf',
  layers,
});

/** A window that is exactly one tile at zoom 2 (512 map px), so tile (2,1) fills it. */
const VIEW = { camera: { center: [0, 0], zoom: 0 }, size: { width: 256, height: 256 }, scale: 1 };

const pixel = (canvas, x, y) => [...canvas.getContext('2d').getImageData(x, y, 1, 1).data];
const deps = fetcher => ({ fetcher, signal: new AbortController().signal });

test('a layer filter picks which features are painted', async () => {
  const style = baseStyle([
    { id: 'bg', type: 'background', paint: { 'background-color': '#000000' } },
    { id: 'a-only', type: 'fill', source: 'test', 'source-layer': 'landuse', filter: ['==', ['get', 'class'], 'a'], paint: { 'fill-color': '#ff0000' } },
  ]);
  const canvas = await renderBasemap(style, VIEW, deps(fakeFetcher(TILE)));
  // The zoom-0 world tile covers the window's centre: class a is the west half, class b the east half.
  assert.deepEqual(pixel(canvas, 20, 128), [255, 0, 0, 255]);
  assert.deepEqual(pixel(canvas, 235, 128), [0, 0, 0, 255]);
});

test('paint expressions are evaluated at the card zoom', async () => {
  const style = baseStyle([
    { id: 'bg', type: 'background', paint: { 'background-color': ['step', ['zoom'], '#00ff00', 3, '#0000ff'] } },
  ]);
  const low = await renderBasemap(style, VIEW, deps(fakeFetcher(TILE)));
  const high = await renderBasemap(style, { ...VIEW, camera: { center: [0, 0], zoom: 4 } }, deps(fakeFetcher(TILE)));
  assert.deepEqual(pixel(low, 5, 5), [0, 255, 0, 255]);
  assert.deepEqual(pixel(high, 5, 5), [0, 0, 255, 255]);
});

test('layers outside their zoom range are skipped', async () => {
  const style = baseStyle([
    { id: 'bg', type: 'background', paint: { 'background-color': '#000000' } },
    { id: 'late', type: 'fill', source: 'test', 'source-layer': 'landuse', minzoom: 5, paint: { 'fill-color': '#ff0000' } },
  ]);
  const canvas = await renderBasemap(style, VIEW, deps(fakeFetcher(TILE)));
  assert.deepEqual(pixel(canvas, 20, 128), [0, 0, 0, 255]);
});

test('the overlay is drawn over the fills and before the first symbol layer', async () => {
  const style = baseStyle([
    { id: 'bg', type: 'background', paint: { 'background-color': '#000000' } },
    { id: 'fill', type: 'fill', source: 'test', 'source-layer': 'landuse', paint: { 'fill-color': '#ff0000' } },
    { id: 'label', type: 'symbol', source: 'test', 'source-layer': 'landuse', layout: { 'text-field': 'A', 'text-size': 40 }, paint: { 'text-color': '#ffffff' } },
  ]);
  let order = '';
  const canvas = await renderBasemap(style, VIEW, deps(fakeFetcher(TILE)), {
    radar: ctx => {
      order += 'radar,';
      ctx.fillStyle = '#0000ff';
      ctx.fillRect(0, 0, 256, 256);
    },
    outline: () => { order += 'outline'; },
  });
  assert.equal(order, 'radar,outline');
  // The label (white text on the blue overlay) is the only thing over it; away from the glyph the overlay shows.
  assert.deepEqual(pixel(canvas, 2, 2), [0, 0, 255, 255]);
});

test('fill and line layers listed after a symbol layer are still drawn', async () => {
  const style = baseStyle([
    { id: 'bg', type: 'background', paint: { 'background-color': '#000000' } },
    { id: 'label', type: 'symbol', source: 'test', 'source-layer': 'landuse', layout: { 'text-field': 'A' }, paint: { 'text-color': '#ffffff' } },
    { id: 'after', type: 'fill', source: 'test', 'source-layer': 'landuse', filter: ['==', ['get', 'class'], 'a'], paint: { 'fill-color': '#ff0000' } },
  ]);
  const canvas = await renderBasemap(style, VIEW, deps(fakeFetcher(TILE)));
  assert.deepEqual(pixel(canvas, 20, 128), [255, 0, 0, 255]);
});

test('border lines are redrawn above the radar', async () => {
  const tile = encodeTile('boundary', [{ class: 'a', ring: square(0, 0, 2048, 4096) }]);
  const style = baseStyle([
    { id: 'bg', type: 'background', paint: { 'background-color': '#000000' } },
    { id: 'border', type: 'line', source: 'test', 'source-layer': 'boundary', paint: { 'line-color': '#ff0000', 'line-width': 4 } },
  ]);
  const canvas = await renderBasemap(style, VIEW, deps(fakeFetcher(tile)), {
    radar: ctx => { ctx.fillStyle = '#0000ff'; ctx.fillRect(0, 0, 256, 256); },
  });
  // The square's east edge runs down the window's centre; the radar covers the first draw, the second shows.
  assert.deepEqual(pixel(canvas, 128, 100), [255, 0, 0, 255]);
  assert.deepEqual(pixel(canvas, 40, 100), [0, 0, 255, 255]);
});

test('glyph files decode and text wraps at the style max width', async () => {
  const decoded = decodeGlyphs(glyphFile('AB '));
  assert.equal(decoded.get(65)?.advance, 13);
  assert.equal(decoded.get(65)?.top, -9);

  const source = new GlyphSource('https://example.test/fonts/{fontstack}/{range}.pbf', 'Test', fakeFetcher(TILE), new AbortController().signal);
  await source.load(['AB AB']);
  const style = { size: 24, color: { r: 255, g: 255, b: 255, a: 1 }, haloColor: { r: 0, g: 0, b: 0, a: 1 }, haloWidth: 1, haloBlur: 0, letterSpacing: 0, maxWidth: 2, justify: 'center' };
  const wrapped = layoutText('AB AB', source, style);
  assert.equal(wrapped?.lines.length, 2);
  const single = layoutText('AB AB', source, { ...style, maxWidth: 10 });
  assert.equal(single?.lines.length, 1);
  assert.equal(layoutText('   ', source, style), null);
});

test('rasterized text paints its fill and leaves room for the halo', async () => {
  const source = new GlyphSource('https://example.test/fonts/{fontstack}/{range}.pbf', 'Test', fakeFetcher(TILE), new AbortController().signal);
  await source.load(['A']);
  const style = { size: 24, color: { r: 255, g: 255, b: 255, a: 1 }, haloColor: { r: 0, g: 0, b: 0, a: 1 }, haloWidth: 2, haloBlur: 0, letterSpacing: 0, maxWidth: 10, justify: 'center' };
  const block = layoutText('A', source, style);
  const { canvas, pad } = rasterizeText(block, style, 1);
  const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  let white = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 250 && data[i] > 250) white++;
  assert.ok(white > 0, 'fill pixels exist');
  assert.ok(pad >= style.haloWidth, 'the canvas keeps the halo inside it');
  assert.ok(canvas.width >= block.width + 2 * style.haloWidth);
});
