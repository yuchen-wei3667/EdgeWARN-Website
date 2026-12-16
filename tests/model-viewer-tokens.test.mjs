import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const viewerDir = new URL('../src/components/ModelViewer/', import.meta.url);
function stylesheets(dir) {
    return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const path = new URL(`${entry.name}${entry.isDirectory() ? '/' : ''}`, dir);
        return entry.isDirectory() ? stylesheets(path) : entry.name.endsWith('.css') ? [readFileSync(path, 'utf8')] : [];
    });
}
const css = stylesheets(viewerDir).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');

function rules(source) {
    const out = [];
    const pattern = /([^{}]+)\{([^{}]*)\}/g;
    let match;
    while ((match = pattern.exec(source))) out.push({ selector: match[1].trim(), body: match[2] });
    return out;
}
const isTokenRule = rule => rule.body.split(';').map(part => part.trim()).filter(Boolean).some(declaration => declaration.startsWith('--mv-'));
const styled = rules(css).filter(rule => !isTokenRule(rule));

test('the model viewer styles use tokens, not raw colors or sizes', () => {
    const offenders = [];
    for (const rule of styled) {
        const body = rule.body.replace(/var\(--[\w-]+\)/g, '');
        for (const found of body.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ms|s|%|deg|dvh)(?![\w])/gi)) {
            if (/^-?0*\.?0+(?:px|rem|em|ms|s|%|deg)$/.test(found[0]) || found[0] === '100%' || found[0] === '50%') continue;
            offenders.push(`${rule.selector} { ${found[0]} }`);
        }
    }
    assert.deepEqual(offenders, []);
});

test('every model-viewer token used in a rule is declared in the token block', () => {
    const declared = new Set(rules(css).filter(isTokenRule).flatMap(rule => [...rule.body.matchAll(/(--mv-[\w-]+)\s*:/g)].map(match => match[1])));
    const used = new Set([...css.matchAll(/var\((--mv-[\w-]+)\)/g)].map(match => match[1]));
    assert.deepEqual([...used].filter(name => !declared.has(name)), []);
});

test('the sheet respects reduced motion and reduced transparency, and has no width breakpoint', () => {
    const queries = [...css.matchAll(/@media\s*([^{]+)\{/g)].map(match => match[1].trim());
    // Input-capability queries (hover, pointer) are fine; a width or height breakpoint is not.
    assert.ok(queries.includes('(prefers-reduced-motion: reduce)'));
    assert.ok(queries.includes('(prefers-reduced-transparency: reduce)'));
    assert.deepEqual(queries.filter(query => /width|height/.test(query)), []);
});
