import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SETTINGS, sanitizeSettings } from '../src/hooks/useSettings.ts';
import { changedCount, searchSettings, searchTerms } from '../src/components/UI/Panels/settings/settingsModel.ts';
import { MODELS_INDEX, MODELS_SECTIONS, modelsSummary } from '../src/components/ModelViewer/settings/modelsSettings.ts';
import { panelLook } from '../src/components/ModelViewer/settings/panelLook.ts';
import { bootQuery, viewQuery } from '../src/components/ModelViewer/settings/startupView.ts';
import { parseComparison } from '../src/components/ModelViewer/viewerComparison.ts';
import { parseViewerParams } from '../src/utils/models/viewerParams.ts';
import { defaultSettings } from '../src/utils/models/export/settings.ts';
import { separationAt } from '../src/components/ModelViewer/fieldTools/streamlineView.ts';
import { localTimeText } from '../src/components/ModelViewer/forecastStepBar.ts';

const rows = MODELS_SECTIONS.flatMap((section) => section.items);

test('every /models setting has a row, and every choice a row offers is one the store keeps', () => {
    const own = Object.keys(DEFAULT_SETTINGS).filter((key) => key.startsWith('models')).sort();
    assert.deepEqual([...new Set(rows.flatMap((row) => row.keys))].filter((key) => key.startsWith('models')).sort(), own);
    for (const row of rows) for (const { value } of row.options ?? []) {
        assert.deepEqual(sanitizeSettings({ [row.setting]: value })[row.setting], value, `${row.id}: ${value}`);
    }
    assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
});

test('bad stored values fall back, and the defaults draw /models as before the panel existed', () => {
    const bad = sanitizeSettings({ modelsOpacity: 900, modelsStepMs: 3, modelsPreload: 99, modelsContourWeight: 'huge', modelsExportFormat: 'gif', modelsExportFps: 60, modelsSavedView: 4 });
    assert.equal(bad.modelsOpacity, 100);
    for (const key of ['modelsStepMs', 'modelsPreload', 'modelsContourWeight', 'modelsExportFormat', 'modelsExportFps', 'modelsSavedView']) assert.equal(bad[key], DEFAULT_SETTINGS[key]);
    assert.deepEqual(panelLook(DEFAULT_SETTINGS), { opacity: 0.7, heightContours: true, contours: { weight: 'normal', labels: true }, wind: { barbPx: 48, streamlinePx: 36 } });
    assert.equal(separationAt(5, 40), separationAt(5, 40, 36));
    assert.ok(separationAt(5, 40, 24) < separationAt(5, 40));
});

test('search reaches only this page\'s rows, and summaries and counts read the settings', () => {
    const ids = (query, phone = false) => searchSettings(searchTerms(query), phone, MODELS_INDEX).map((hit) => hit.item.id);
    assert.ok(ids('celsius').includes('temp'));
    assert.ok(ids('plume').includes('plume'));
    assert.deepEqual(ids('siren'), []);
    assert.ok(!ids('hover', true).includes('hover'));
    const s = sanitizeSettings({ modelsIsobars: false, modelsHeightContours: false, modelsContourWeight: 'bold', modelsStartup: 'last' });
    assert.equal(modelsSummary('lines', s, null), 'Automatic lines off, bold lines');
    assert.equal(modelsSummary('storage', s, 12), 'Opens with last session, 12 MB cached');
    assert.equal(changedCount(MODELS_SECTIONS.find((section) => section.id === 'lines'), s), 3);
});

test('a kept view drops what ages: the time, a pinned run, a storm and an open export', () => {
    const kept = new URLSearchParams(viewQuery('?model=gfs&run=2026122200&fh=24&storm=12l&export=mode%3Dimage&layout=2&valid=5&lat=39&panel1=model%3Dgfs%26run%3D2026122200&panel2=model%3Dhrrr'));
    assert.deepEqual([...kept], [['model', 'gfs'], ['layout', '2'], ['lat', '39'], ['panel1', 'model=gfs'], ['panel2', 'model=hrrr']]);
});

test('the startup view opens only a bare address', () => {
    const boot = (search, modelsStartup, modelsSavedView = 'model=gefs') => bootQuery(search, { modelsStartup, modelsSavedView }, 'model=gfs');
    assert.equal(boot('?model=hrrr', 'saved'), '?model=hrrr');
    assert.equal(boot('', 'saved'), 'model=gefs');
    assert.equal(boot('', 'saved', null), '');
    assert.equal(boot('', 'last'), 'model=gfs');
    assert.equal(boot('', 'default'), '');
});

test('isobars off opens surface fields without them, and a panel\'s own link still says what it had', () => {
    const open = (search, isobars) => {
        const query = new URLSearchParams(search);
        return parseComparison(query, parseViewerParams(query).state, isobars).panels.map((panel) => panel.showIsobars);
    };
    assert.deepEqual(open('model=hrrr', true), [true]);
    assert.deepEqual(open('model=hrrr', false), [false]);
    assert.deepEqual(open('model=hrrr&layout=2&panel1=model%3Dhrrr%26isobars%3D0&panel2=model%3Dhrrr', false).slice(0, 2), [false, true]);
});

test('a new export starts with the chosen file type, shape and frame rate', () => {
    const seed = { selection: {}, validMs: 0, activeCompare: null };
    assert.deepEqual((({ format, sizeId, fps }) => ({ format, sizeId, fps }))(defaultSettings(seed)), { format: 'png', sizeId: 'landscape', fps: 6 });
    const chosen = defaultSettings(seed, { format: 'jpeg', sizeId: 'square', fps: 12 });
    assert.deepEqual([chosen.format, chosen.sizeId, chosen.fps], ['jpeg', 'square', 12]);
});

test('the local time names its weekday only when it is not the UTC day', () => {
    const utc = { timeZone: 'utc', clockFormat: '24h' };
    assert.equal(localTimeText(Date.UTC(2026, 11, 22, 1), utc), '01:00 UTC');
    assert.equal(localTimeText(Date.UTC(2026, 11, 22, 1), null), '');
    assert.equal(localTimeText(null, utc), '');
});
