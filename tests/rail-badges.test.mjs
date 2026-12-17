import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
    RAIL_COUNT_MAX,
    alertDetail,
    railAccessibleName,
    railBadgeFor,
    railDetail,
    summarizeRailAlerts,
} from '../src/components/Map/ui/railBadges.ts';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');

const alert = (event, severity) => ({ type: 'Feature', properties: { event, severity } });
const none = { count: 0, worstEvent: null, worstSeverity: null };
const alerts = (count, worstEvent = 'Severe Thunderstorm Warning', worstSeverity = 'Severe') => ({ count, worstEvent, worstSeverity });
const state = (overrides = {}) => ({ connectionStatus: 'online', alerts: none, modelsSeen: true, ...overrides });

test('the connection dot follows the connection status', () => {
    assert.deepEqual(railBadgeFor('connection', state({ connectionStatus: 'online' })), { kind: 'status', tone: 'ok' });
    assert.deepEqual(railBadgeFor('connection', state({ connectionStatus: 'degraded' })), { kind: 'status', tone: 'warn' });
    assert.deepEqual(railBadgeFor('connection', state({ connectionStatus: 'connecting' })), { kind: 'status', tone: 'warn' });
    assert.deepEqual(railBadgeFor('connection', state({ connectionStatus: 'offline' })), { kind: 'status', tone: 'bad' });
    assert.equal(railBadgeFor('connection', state({ connectionStatus: 'idle' })), null);
});

test('every connection status in the type has a badge decision', () => {
    const union = read('src/types/connection.ts').match(/export type ConnectionStatus = ([^;]+);/)[1];
    const statuses = [...union.matchAll(/'(\w+)'/g)].map(match => match[1]);
    assert.deepEqual(statuses.sort(), ['connecting', 'degraded', 'idle', 'offline', 'online', 'standalone']);
    for (const connectionStatus of statuses) {
        assert.doesNotThrow(() => railBadgeFor('connection', state({ connectionStatus })));
        const said = connectionStatus === 'standalone' ? 'MRMS only, no EdgeWARN-Core' : connectionStatus;
        assert.equal(railAccessibleName('connection', 'Connection', state({ connectionStatus })), `Connection, ${said}`);
    }
});

test('no alerts means no count badge', () => {
    assert.equal(railBadgeFor('alerts', state({ alerts: none })), null);
    assert.equal(alertDetail(none), 'none active');
});

test('the count shows the number and caps at 99+', () => {
    const three = railBadgeFor('alerts', state({ alerts: alerts(3) }));
    assert.equal(three.kind, 'count');
    assert.equal(three.display, '3');
    assert.equal(railBadgeFor('alerts', state({ alerts: alerts(RAIL_COUNT_MAX) })).display, '99');
    assert.equal(railBadgeFor('alerts', state({ alerts: alerts(RAIL_COUNT_MAX + 1) })).display, '99+');
    assert.equal(railBadgeFor('alerts', state({ alerts: alerts(120) })).display, '99+');
});

test('the count colour comes from the shared event colours and picks a readable ink', () => {
    const red = railBadgeFor('alerts', state({ alerts: alerts(1, 'Tornado Warning', 'Extreme') }));
    assert.equal(red.color, '#FF0000');
    assert.equal(red.ink, 'dark');
    const maroon = railBadgeFor('alerts', state({ alerts: alerts(1, 'Flash Flood Warning', 'Severe') }));
    assert.equal(maroon.color, '#8B0000');
    assert.equal(maroon.ink, 'light');
    const amber = railBadgeFor('alerts', state({ alerts: alerts(1, 'Severe Thunderstorm Warning', 'Severe') }));
    assert.equal(amber.color, '#FFA500');
    assert.equal(amber.ink, 'dark');
});

test('the summary takes the worst alert by the window priority, not by array order', () => {
    const summary = summarizeRailAlerts([
        alert('Wind Advisory', 'Extreme'),
        alert('Tornado Warning', 'Severe'),
        alert('Dense Fog Advisory', 'Minor'),
    ]);
    assert.deepEqual(summary, { count: 3, worstEvent: 'Tornado Warning', worstSeverity: 'Severe' });
    assert.deepEqual(summarizeRailAlerts([]), { count: 0, worstEvent: null, worstSeverity: null });
    assert.equal(summarizeRailAlerts([{ properties: { event: 'Heat Advisory' } }]).worstSeverity, 'Unknown');
});

test('Models shows a new dot until the window has been opened', () => {
    assert.deepEqual(railBadgeFor('models', state({ modelsSeen: false })), { kind: 'new' });
    assert.equal(railBadgeFor('models', state({ modelsSeen: true })), null);
    assert.equal(railAccessibleName('models', 'Models', state({ modelsSeen: false })), 'Models, new');
    assert.equal(railAccessibleName('models', 'Models', state({ modelsSeen: true })), 'Models');
});

test('accessible names carry the status or the count', () => {
    assert.equal(railAccessibleName('alerts', 'Active alerts', state({ alerts: alerts(3, 'Tornado Warning', 'Severe') })), 'Active alerts, 3 active, worst Tornado Warning');
    assert.equal(railAccessibleName('alerts', 'Active alerts', state({ alerts: { count: 2, worstEvent: null, worstSeverity: 'Minor' } })), 'Active alerts, 2 active, worst Minor');
    assert.equal(railAccessibleName('alerts', 'Active alerts', state()), 'Active alerts, none active');
    assert.equal(railAccessibleName('connection', 'Connection', state({ connectionStatus: 'offline' })), 'Connection, offline');
    assert.equal(railAccessibleName('layers', 'Map layers', state()), 'Map layers');
});

test('the flyout detail repeats the live state, and is empty for buttons without state', () => {
    assert.equal(railDetail('connection', state({ connectionStatus: 'degraded' })), 'degraded');
    assert.equal(railDetail('alerts', state({ alerts: alerts(2, 'Severe Thunderstorm Warning', 'Severe') })), '2 active, worst Severe Thunderstorm Warning');
    assert.equal(railDetail('split', state()), null);
});

const css = read('src/app/globals.css');
const start = css.indexOf('/* --- Rail status');
const end = css.indexOf('}', css.indexOf('.ew-map-topbar__offline {')) + 1;
const section = css.slice(start, end);
const block = section.replace(/\/\*[\s\S]*?\*\//g, '');

function rules(source) {
    const out = [];
    const pattern = /([^{}]+)\{([^{}]*)\}/g;
    let match;
    while ((match = pattern.exec(source))) out.push({ selector: match[1].trim(), body: match[2] });
    return out;
}
const isTokenRule = rule => rule.body.split(';').map(part => part.trim()).filter(Boolean).some(declaration => declaration.startsWith('--ew-rail-'));
const tokenRules = rules(block).filter(isTokenRule);
const styled = rules(block).filter(rule => !isTokenRule(rule));

test('the rail status section is found in globals.css', () => {
    assert.equal(tokenRules.length, 1);
    assert.ok(styled.length > 10);
});

test('the rail status rules use tokens, not raw colours or sizes', () => {
    const offenders = [];
    for (const rule of styled) {
        const body = rule.body.replace(/var\(--[\w-]+\)/g, '');
        for (const found of body.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|color-mix\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ms|s|%|deg)(?![\w])/gi)) {
            if (/^-?0*\.?0+(?:px|rem|em|ms|s|%|deg)$/.test(found[0])) continue;
            offenders.push(`${rule.selector} { ${found[0]} }`);
        }
    }
    assert.deepEqual(offenders, []);
});

test('the token block uses rem for lengths and no pixels', () => {
    const declarations = tokenRules[0].body.split(';').map(part => part.trim()).filter(part => part.startsWith('--ew-rail-'));
    const lengths = declarations.filter(part => /:\s*-?[\d.]+px\b/.test(part));
    assert.deepEqual(lengths, []);
});

test('every token the rail status rules read is declared in the token block', () => {
    const declared = new Set([...tokenRules[0].body.matchAll(/(--ew-rail-[\w-]+)\s*:/g)].map(match => match[1]));
    const used = new Set([...block.matchAll(/var\((--ew-rail-[\w-]+)\)/g)].map(match => match[1]));
    assert.deepEqual([...used].filter(name => !declared.has(name)), []);
});

test('the flyout has no transition, so it appears at once', () => {
    assert.doesNotMatch(section, /transition|animation/);
});

test('the rail and the Active alerts window share one alert filter and count', () => {
    const panel = read('src/components/UI/Panels/AlertListPanel.tsx');
    const layout = read('src/components/Map/MapLayout.tsx');
    assert.match(panel, /filterNwsAlerts\(alerts, selectedSeverity, selectedEventType\)/);
    assert.match(layout, /summarizeRailAlerts\(filterNwsAlerts\(nwsFeatures, filterSeverity, filterEventType\)\)/);
    assert.match(layout, /alertCount=\{railAlerts\.count\}/);
});

test('the rail has no native title tooltips and no raw colours', () => {
    const rail = read('src/components/Map/ui/SideRail.tsx');
    assert.doesNotMatch(rail, /\btitle=\{/);
    assert.doesNotMatch(rail, /#[0-9a-fA-F]{3,8}\b/);
    assert.match(rail, /className="ew-map-side-rail__flyout"/);
});

test('the top bar stays mounted when disconnected and shows an Offline pill, or why Core is missing', () => {
    const bar = read('src/components/Map/ui/TopBar.tsx');
    assert.doesNotMatch(bar, /if \(!isConnected\) return null/);
    assert.match(bar, /: !isConnected && <span className="ew-map-topbar__offline">Offline<\/span>\}/);
    assert.match(bar, /coreNotice\s*\n?\s*\? <span className="ew-map-topbar__core-off" role="status">\{coreNotice\}<\/span>/);
});
