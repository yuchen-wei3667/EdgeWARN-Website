import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// The "What's new" modal follows styling/STYLING.md: one token block per family on .root, nothing raw below it.

const css = readFileSync(new URL('../src/components/WhatsNew/whatsNew.module.css', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
const tsx = readFileSync(new URL('../src/components/WhatsNew/WhatsNew.tsx', import.meta.url), 'utf8');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
const isTokenRule = (rule) => rule.body.split(';').map((s) => s.trim()).filter(Boolean).some((d) => d.startsWith('--wn-'));

test('no raw colours or sizes outside the token blocks', () => {
    const offenders = [];
    for (const rule of rules.filter((r) => !isTokenRule(r))) {
        const body = rule.body.replace(/var\(--[\w-]+\)/g, '');
        for (const found of body.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ms|s|%|deg)(?![\w])/gi)) {
            if (/^-?0*\.?0+(?:px|rem|em|ms|s|%|deg)$/.test(found[0]) || found[0] === '100%') continue;
            offenders.push(`${rule.selector} { ${found[0]} }`);
        }
    }
    assert.deepEqual(offenders, []);
});

test('no width breakpoints, only preference queries', () => {
    const allowed = new Set([
        '(prefers-reduced-motion: reduce)',
        '(prefers-reduced-transparency: reduce)',
        '(hover: hover) and (pointer: fine)',
    ]);
    const queries = [...css.matchAll(/@media\s*([^{]+)\{/g)].map((m) => m[1].trim());
    assert.deepEqual(queries.filter((q) => !allowed.has(q)), []);
});

test('px only for hairlines, edges and focus rings', () => {
    const px = [...css.matchAll(/(--wn-[\w-]+):\s*[^;]*\dpx/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(px)].sort(), ['--wn-focus', '--wn-hairline', '--wn-playhead-edge']);
});

test('long notes scroll inside the window and arrive without a long stagger', () => {
    const body = rules.find((rule) => rule.selector === '.body').body;
    assert.match(body, /grid-template-rows:\s*minmax\(0, 1fr\)/);
    assert.match(css, /animation-delay:\s*calc\(var\(--wn-stagger\) \* min\(var\(--wn-i\), var\(--wn-stagger-max\)\)\)/);
});

test('unbroken text wraps, so the notes never scroll sideways', () => {
    for (const selector of ['.headline', '.change']) {
        assert.match(rules.find((rule) => rule.selector === selector).body, /overflow-wrap:\s*anywhere/, selector);
    }
});

test('at the release limit the subtitle does not claim a full count', () => {
    assert.match(tsx, /count < ROUTE_RELEASE_LIMIT \? `\$\{count\} updates since your last visit` : `The \$\{count\} latest updates`/);
});

test('the component writes only the selected version and the stagger index', () => {
    assert.doesNotMatch(tsx, /#[0-9a-f]{3,8}\b/i);
    const written = [...tsx.matchAll(/'(--[\w-]+)'\s*:/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(written)].sort(), ['--wn-i', '--wn-sel']);
});
