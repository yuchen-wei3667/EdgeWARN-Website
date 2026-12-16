import assert from 'node:assert/strict';
import { access, readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('the landing page links every call to action to a real route', async () => {
    const [route, body, chrome] = await Promise.all([
        read('src/app/page.tsx'),
        read('src/components/Landing/LandingPage.tsx'),
        read('src/components/Landing/LandingChrome.tsx'),
    ]);
    assert.match(route, /<LandingPage /);
    assert.match(body, /<LandingNav [^>]*\/>[\s\S]*<LandingFooter \/>/);
    const page = body + chrome;
    for (const destination of ['/dashboard', '/interactive-map', '/models', '/sounding', '/products', '/documentation', '/privacy', '/terms']) {
        assert.ok(page.includes(`href="${destination}"`), `missing ${destination}`);
    }
    // The artifact's placeholders: buttons that only scrolled to the closing section, and the mockup footer note.
    assert.doesNotMatch(page, /href="#open"|design mockup/);
    assert.match(page, /Official warnings remain NWS products\. EdgeWARN adds visualization and automated analysis/);
});

test('every asset the landing page loads ships in public/landing', async () => {
    const scenes = (await readdir(new URL('../src/components/Landing/scene/', import.meta.url))).filter(name => name.endsWith('.ts'));
    const sources = (await Promise.all([
        read('src/components/Landing/LandingPage.tsx'),
        read('src/components/Landing/LandingChrome.tsx'),
        ...scenes.map(name => read(`src/components/Landing/scene/${name}`)),
    ])).join('\n');
    const named = new Set([...sources.matchAll(/\/landing\/([\w.-]+\.\w+)/g)].map(m => m[1]));
    for (const [, name] of sources.matchAll(/\$\{ASSET\}([\w.-]+\.\w+)/g)) named.add(name);
    for (const [, pack] of sources.matchAll(/stormPack\('([\w-]+)'\)/g)) named.add(`${pack}.json`).add(`${pack}.txt`);
    assert.ok(named.size >= 14, `found only ${[...named].join(', ')}`);
    for (const name of named) await access(new URL(`../public/landing/${name}`, import.meta.url));
});

test('the landing styles stay scoped to the landing root', async () => {
    const css = (await read('src/components/Landing/landing.css')).replace(/\/\*[\s\S]*?\*\//g, '');
    const selectors = [...css.matchAll(/([^{}@]+)\{[^{}]*\}/g)].map(m => m[1].trim()).filter(s => !/^(from|to|\d)/.test(s));
    for (const list of selectors) {
        for (const selector of list.split(/,(?![^(]*\))/).map(s => s.trim())) {
            assert.match(selector, /^(\.ew-landing|html:has\(\.ew-landing\)|body:has\(\.ew-landing\))/, selector);
        }
    }
});

test('homepage map retains its non-interactive national radar contract', async () => {
    const map = await read('src/components/Map/HomepageMap.tsx');
    assert.match(map, /center: CONUS_CENTER/);
    // Desktop keeps the CONUS framing; narrower screens widen it, never zoom past it.
    assert.match(map, /zoom: getHomepageZoom\(/);
    assert.match(map, /Math\.min\(CONUS_ZOOM,/);
    assert.match(map, /interactive: false/);
    assert.match(map, /opacity: 0\.42/);
    assert.match(map, /DEFAULT_PRODUCT/);
});
