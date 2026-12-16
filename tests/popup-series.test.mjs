import test from 'node:test';
import assert from 'node:assert/strict';

import { popSeries, popSeriesLoading } from '../src/components/Map/popups/popupSeries.ts';

const HOUR = 60 * 60 * 1000;
const chart = (points) => popSeries({ points, label: 'Past 7 days', summary: 'Peak 3', start: 'Fri', end: '13:15', description: 'Discharge <b>' });
const linePath = (html) => html.match(/class="ew-pop__line" d="([^"]*)"/)[1];

test('the line spans the plot from the first reading to the last, highest point under the headroom', () => {
    const d = linePath(chart([{ t: 0, v: 1 }, { t: HOUR, v: 3 }, { t: 2 * HOUR, v: 2 }]));
    const points = d.slice(1).split('L').map((pair) => pair.split(' ').map(Number));
    assert.deepEqual(points.map(([x]) => x), [0, 500, 1000]);
    assert.equal(points[0][1], 100);
    assert.ok(points[1][1] > 0 && points[1][1] < 20);
});

test('an outage longer than two hours breaks the line rather than bridging it', () => {
    const d = linePath(chart([{ t: 0, v: 1 }, { t: HOUR, v: 2 }, { t: 5 * HOUR, v: 2 }, { t: 6 * HOUR, v: 1 }]));
    assert.equal((d.match(/M/g) ?? []).length, 2);
});

test('a flat week draws a level line through the middle', () => {
    const d = linePath(chart([{ t: 0, v: 4 }, { t: HOUR, v: 4 }]));
    assert.equal(d, 'M0.0 50.0L1000.0 50.0');
});

test('text is escaped and the plot is named for screen readers', () => {
    const html = chart([{ t: 0, v: 1 }, { t: HOUR, v: 2 }]);
    assert.match(html, /role="img" aria-label="Discharge &lt;b&gt;"/);
    assert.match(html, /data-pop-scrub/);
});

test('the loading frame reserves the plot and is marked busy', () => {
    const html = popSeriesLoading('Past 7 days');
    assert.match(html, /aria-busy="true"/);
    assert.match(html, /class="ew-pop__skel" data-w="plot"/);
});
