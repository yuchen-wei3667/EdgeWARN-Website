import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../src/components/Automation/models/AutomationExport.module.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function rules(source) {
    const out = [];
    const pattern = /([^{}]+)\{([^{}]*)\}/g;
    let match;
    while ((match = pattern.exec(source))) out.push({ selector: match[1].trim(), body: match[2] });
    return out;
}
// The token block is the one rule that declares --am- names; --xs-offscreen is the name ExportRenderer reads.
const isTokenRule = rule => rule.body.split(';').map(part => part.trim()).some(declaration => declaration.startsWith('--am-'));
const styled = rules(css).filter(rule => !isTokenRule(rule));

test('the automation page styles use tokens, not raw colors or sizes', () => {
    const offenders = [];
    for (const rule of styled) {
        const body = rule.body.replace(/var\(--[\w-]+\)/g, '');
        for (const found of body.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ms|s|%|deg|dvh)(?![\w])/gi)) {
            if (/^-?0*\.?0+(?:px|rem|em|ms|s|%|deg)$/.test(found[0]) || found[0] === '100%') continue;
            offenders.push(`${rule.selector} { ${found[0]} }`);
        }
    }
    assert.deepEqual(offenders, []);
});

test('every automation token used is declared in the token block', () => {
    const declared = new Set(rules(css).filter(isTokenRule).flatMap(rule => [...rule.body.matchAll(/(--am-[\w-]+)\s*:/g)].map(match => match[1])));
    // --am-progress-value is set inline by the component.
    const used = new Set([...css.matchAll(/var\((--am-[\w-]+)\)/g)].map(match => match[1]));
    assert.deepEqual([...used].filter(name => !declared.has(name) && name !== '--am-progress-value'), []);
});
