import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const soundingDir = new URL('../src/components/Sounding/', import.meta.url);
function stylesheets(dir) {
    return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const path = new URL(`${entry.name}${entry.isDirectory() ? '/' : ''}`, dir);
        return entry.isDirectory() ? stylesheets(path) : entry.name.endsWith('.css') ? [readFileSync(path, 'utf8')] : [];
    });
}
const css = stylesheets(soundingDir).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');

function rules(source) {
    const out = [];
    const pattern = /([^{}]+)\{([^{}]*)\}/g;
    let match;
    while ((match = pattern.exec(source))) out.push({ selector: match[1].trim(), body: match[2] });
    return out;
}
const isTokenRule = rule => rule.body.split(';').map(part => part.trim()).filter(Boolean).some(declaration => declaration.startsWith('--sa-'));
const styled = rules(css).filter(rule => !isTokenRule(rule));

test('the sounding styles use tokens, not raw colors or sizes', () => {
    assert.ok(styled.length > 100, 'the sheet is found and parsed');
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

test('rules that declare a custom property only point at other tokens', () => {
    const local = rules(css).filter(rule => isTokenRule(rule) && !/^\.root(\[data-phone='true'\])?$/.test(rule.selector));
    assert.ok(local.length > 0);
    for (const rule of local) {
        const body = rule.body.replace(/var\(--[\w-]+\)/g, '');
        assert.doesNotMatch(body, /#[0-9a-f]{3,8}\b|rgba?\(|\d(?:px|rem|em|ms|deg)/i, rule.selector);
    }
});

test('every sounding token used in a rule is declared in the token block', () => {
    const declared = new Set(rules(css).filter(isTokenRule).flatMap(rule => [...rule.body.matchAll(/(--sa-[\w-]+)\s*:/g)].map(match => match[1])));
    const used = new Set([...css.matchAll(/var\((--sa-[\w-]+)\)/g)].map(match => match[1]));
    assert.deepEqual([...used].filter(name => !declared.has(name)), []);
});

test('the data tokens the plan names are all declared, with four series colours', () => {
    const declared = new Set([...css.matchAll(/(--sa-[\w-]+)\s*:/g)].map(match => match[1]));
    for (const name of [
        'temp', 'dewpoint', 'virtual', 'wetbulb', 'parcel', 'cape-fill', 'cin-fill', 'isotherm', 'dry-adiabat', 'moist-adiabat', 'mixing-ratio', 'zero-isotherm',
        'hodo-0-1', 'hodo-1-3', 'hodo-3-6', 'hodo-6-9', 'hodo-9-12', 'series-1', 'series-2', 'series-3', 'series-4', 'cursor', 'observed',
    ]) assert.ok(declared.has(`--sa-${name}`), name);
});

test('the phone swaps in the Briefing ground, ink and accent without touching the data colours', () => {
    const phone = rules(css).find(rule => rule.selector === ".root[data-phone='true']");
    assert.ok(phone);
    for (const name of ['--sa-ground', '--sa-surface', '--sa-text', '--sa-muted', '--sa-line', '--sa-accent']) assert.match(phone.body, new RegExp(`${name}\\s*:`));
    assert.doesNotMatch(phone.body, /--sa-(temp|dewpoint|hodo-\d|series-\d|cape-fill|cin-fill)/);
});

test('the sheet respects reduced motion and reduced transparency, and has no width breakpoint', () => {
    const queries = [...css.matchAll(/@media\s*([^{]+)\{/g)].map(match => match[1].trim());
    assert.deepEqual(queries.sort(), ['(prefers-reduced-motion: reduce)', '(prefers-reduced-transparency: reduce)']);
});

test('the sounding components write no colours or pixel sizes into their markup', () => {
    const files = readdirSync(soundingDir).filter(name => name.endsWith('.tsx'));
    assert.ok(files.length >= 8);
    for (const name of files) {
        const source = readFileSync(new URL(name, soundingDir), 'utf8');
        assert.doesNotMatch(source, /#[0-9a-fA-F]{6}\b|rgba?\(\s*\d/, `${name} has a colour`);
        assert.doesNotMatch(source, /style=\{\{/, `${name} has inline style`);
        assert.doesNotMatch(source, /className="[^"]*\[[^\]]+\]/, `${name} has a Tailwind arbitrary value`);
    }
});
