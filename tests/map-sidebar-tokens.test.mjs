import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../src/components/Map/ui/sidebar/SidebarShell.module.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const layout = readFileSync(new URL('../src/components/Map/MapLayout.tsx', import.meta.url), 'utf8');

function rules(source) {
    const out = [];
    const pattern = /([^{}]+)\{([^{}]*)\}/g;
    let match;
    while ((match = pattern.exec(source))) out.push({ selector: match[1].trim(), body: match[2] });
    return out;
}
const isTokenRule = (rule) => rule.body.split(';').map((part) => part.trim()).filter(Boolean).some((d) => d.startsWith('--sb-'));

test('the sidebar shell uses tokens, not raw colours or sizes', () => {
    const offenders = [];
    for (const rule of rules(css).filter((r) => !isTokenRule(r))) {
        const body = rule.body.replace(/var\(--[\w-]+\)/g, '');
        for (const found of body.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ms|s|%|deg)(?![\w])/gi)) {
            if (/^-?0*\.?0+(?:px|rem|em|ms|s|%|deg)$/.test(found[0]) || found[0] === '100%') continue;
            offenders.push(`${rule.selector} { ${found[0]} }`);
        }
    }
    assert.deepEqual(offenders, []);
});

test('every sidebar token used is declared', () => {
    const declared = new Set([...css.matchAll(/(--sb-[\w-]+)\s*:/g)].map((m) => m[1]));
    const used = new Set([...css.matchAll(/var\((--sb-[\w-]+)\)/g)].map((m) => m[1]));
    assert.deepEqual([...used].filter((name) => !declared.has(name)), []);
});

test('the rail never resizes the map; Settings is a modal, not a drawer', () => {
    assert.doesNotMatch(css, /transition:[^;]*\b(width|all)\b/);
    assert.doesNotMatch(layout, /transition-all/);
    assert.doesNotMatch(layout, /w-\[23\.5rem\]/);
    assert.match(layout, /<SettingsDialog/);
});
