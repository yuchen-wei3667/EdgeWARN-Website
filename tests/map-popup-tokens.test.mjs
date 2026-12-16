import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../src/components/Map/popups/popup.css', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ selector: m[1].trim(), body: m[2] }));
const declarations = rule => rule.body.split(';').map(s => s.trim()).filter(Boolean);
const isTokenRule = rule => declarations(rule).every(d => d.startsWith('--'));
const styled = rules.filter(rule => !isTokenRule(rule) && !/^(?:to|from)$/.test(rule.selector));

test('no raw colours or sizes outside the token blocks', () => {
    const offenders = [];
    for (const rule of styled) {
        const body = rule.body.replace(/var\(--[\w-]+/g, '');
        for (const found of body.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ms|s|deg)(?![\w])/gi)) {
            if (/^-?0*\.?0+(?:px|rem|em|ms|s|deg)$/.test(found[0])) continue;
            offenders.push(`${rule.selector} { ${found[0]} }`);
        }
    }
    assert.deepEqual(offenders, []);
});

test('no width breakpoints, only preference and pointer queries', () => {
    const allowed = new Set(['(prefers-reduced-motion: reduce)', '(prefers-reduced-transparency: reduce)', '(hover: hover) and (pointer: fine)']);
    const queries = [...css.matchAll(/@media\s*([^{]+)\{/g)].map(m => m[1].trim());
    assert.deepEqual(queries.filter(q => !allowed.has(q)), []);
});

test('every popup class a builder or component writes is styled or is a plain hook', () => {
    const root = new URL('../src/components/Map/', import.meta.url);
    const sources = ['popups/popupHtml.ts', 'popups/popupSeries.ts','ui/MapAlertClickPopup.tsx', 'ui/MapClickContentPicker.tsx', 'ui/LocationAlertPopup.tsx', 'ui/WeatherPopup.tsx']
        .map(file => readFileSync(new URL(file, root), 'utf8')).join('\n');
    const written = new Set([...sources.matchAll(/\bew-(?:pop|tip)(?:__[a-z-]+)?(?![\w-])/g)].map(m => m[0]));
    const missing = [...written].filter(name => !new RegExp(`\\.${name}(?![\\w-])`).test(css));
    assert.deepEqual(missing, []);
});
