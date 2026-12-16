import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const DIR = 'src/components/Map/ui/radarVolume';
const CSS = `${DIR}/radarVolume.module.css`;
const sources = [
    ...readdirSync(new URL(`../${DIR}/`, import.meta.url)).filter((f) => /\.tsx?$/.test(f)).map((f) => `${DIR}/${f}`),
    'src/components/UI/MapControls/RadarVolumeTools.tsx',
];

const rules = (css) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }));
const isTokenBlock = (body) => body.split(';').map((d) => d.trim()).filter(Boolean).every((d) => d.startsWith('--'));

test('the radar volume styles take every size, colour and duration from the token block', () => {
    for (const { selector, body } of rules(read(CSS))) {
        if (isTokenBlock(body)) continue;
        const stripped = body.replace(/var\(--[\w-]+\)/g, '').replace(/'[^']*'/g, '');
        for (const [value] of stripped.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ms|s|vh|vw|turn)(?![\w])/gi)) {
            assert.fail(`raw value "${value}" in ${selector}`);
        }
    }
});

test('the token blocks only declare custom properties and cover the tool markers', () => {
    const blocks = rules(read(CSS)).filter(({ body }) => isTokenBlock(body));
    assert.ok(blocks.length >= 1);
    const hosts = blocks.flatMap(({ selector }) => selector.split(',').map((s) => s.trim()));
    for (const host of ['.window', '.tokens', '.marker', '.hint']) assert.ok(hosts.includes(host), `${host} hosts the tokens`);
});

test('every class in the radar volume stylesheet is used', () => {
    const css = read(CSS).replace(/\/\*[\s\S]*?\*\//g, '');
    const classes = new Set([...css.matchAll(/\.([A-Za-z_][\w-]*)/g)].map((m) => m[1]));
    const code = sources.map(read).join('\n');
    for (const name of classes) assert.ok(new RegExp(`styles\\.${name}\\b`).test(code), `.${name} is unused`);
});

test('the radar volume components use no inline style objects or literal colours', () => {
    for (const path of sources) {
        const code = read(path);
        assert.ok(!/style=\{\{/.test(code), `${path}: inline style object`);
        assert.ok(!/['"`]#[0-9a-f]{3,8}['"`]/i.test(code.replace(/\/\/.*$/gm, '')), `${path}: literal colour`);
    }
});

test('the drawing tools and window use the shared size tokens', () => {
    const floating = read('src/components/Map/ui/floating/FloatingWindow.module.css');
    assert.match(floating, /--ew-float-width-volume:\s*38rem/);
    assert.match(floating, /--ew-float-height-volume:\s*31rem/);
});
