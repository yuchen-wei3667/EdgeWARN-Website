import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { buildSlots, nearestFrame, slotOfFrame, SLOT_MS } from '../src/components/Map/ui/timeline/slots.ts';

const pad = n => String(n).padStart(2, '0');
const ts = (h, m, s = 0) => `20261012-${pad(h)}${pad(m)}${pad(s)}`;

test('frames land on a 2-minute grid from the first slot to the last', () => {
  const slots = buildSlots([ts(0, 0, 30), ts(0, 2, 30), ts(0, 4, 30)]);
  assert.equal(slots.length, 3);
  assert.deepEqual(slots.map(slot => slot.frame), [0, 1, 2]);
  assert.equal(slots[1].time - slots[0].time, SLOT_MS);
});

test('a missing scan leaves a gap, and the newest of two frames in one slot wins', () => {
  const slots = buildSlots([ts(0, 0), ts(0, 1, 30), ts(0, 6)]);
  assert.deepEqual(slots.map(slot => slot.frame), [1, null, null, 2]);
  assert.equal(slotOfFrame(slots, 2), 3);
  assert.equal(slotOfFrame(slots, 0), -1);
});

test('a click on a gap goes to the closest slot with a frame', () => {
  const slots = buildSlots([ts(0, 0), ts(0, 10)]);
  assert.equal(nearestFrame(slots, 1), 0);
  assert.equal(nearestFrame(slots, 4), 1);
  assert.equal(nearestFrame(buildSlots([]), 0), null);
});

const at = (h, m, s = 0) => new Date(Date.UTC(2026, 9, 12, h, m, s));
const MIN = 60_000;

test('each timeline frame keeps only the scan playback shows for it', () => {
  const scans = [ts(0, 0, 10), ts(0, 1, 10), ts(0, 2, 10), ts(0, 3, 10), ts(0, 4, 10)];
  assert.deepEqual(framesForTimeline(scans, [at(0, 0), at(0, 2), at(0, 4)], s => s, 5 * MIN), [ts(0, 0, 10), ts(0, 2, 10), ts(0, 4, 10)]);
});

test('frames sharing a scan load it once, and frames with no nearby scan load nothing', () => {
  const scans = [ts(0, 0), ts(0, 30)];
  assert.deepEqual(framesForTimeline(scans, [at(0, 0), at(0, 2), at(0, 14)], s => s, 5 * MIN), [ts(0, 0)]);
});

const css = readFileSync(new URL('../src/components/Map/ui/timeline/TimelineBar.module.css', import.meta.url), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');

function rules(source) {
  const out = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = pattern.exec(source))) out.push({ selector: match[1].trim(), body: match[2] });
  return out;
}
const isTokenRule = rule => {
  const declarations = rule.body.split(';').map(part => part.trim()).filter(Boolean);
  return declarations.length > 0 && declarations.every(declaration => declaration.startsWith('--tl-'));
};

test('the timeline bar has no raw colors or sizes outside its token block', () => {
  const offenders = [];
  for (const rule of rules(css).filter(rule => !isTokenRule(rule) && !/^(?:to|from|\d+%)$/.test(rule.selector))) {
    const body = rule.body.replace(/var\(--[\w-]+(?:,[^)]*)?\)/g, '').replace(/'[^']*'/g, '');
    for (const found of body.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ms|s|%)(?![\w])/gi)) {
      const value = found[0];
      if (/^-?0*\.?0+(?:px|rem|em|ms|s|%)$/.test(value) || value === '100%') continue;
      offenders.push(`${rule.selector} { ${value} }`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('text below the floor is only used by allow-listed decorative selectors', () => {
  const floor = Number.parseFloat(/--tl-text-floor:\s*([\d.]+)rem/.exec(css)?.[1]);
  const small = Number.parseFloat(/--tl-text-2xs:\s*([\d.]+)rem/.exec(css)?.[1]);
  assert.match(css, /--tl-text-xs:\s*var\(--tl-text-floor\)/);
  assert.ok(floor > small, '--tl-text-2xs must sit below --tl-text-floor');
  // credits and scale values are decorative enough for 2xs; times, status and units are not
  const allowed = new Set(['.attribution', '.tick']);
  const offenders = rules(css)
    .filter(rule => /font-size:\s*var\(--tl-text-2xs\)/.test(rule.body) && !allowed.has(rule.selector))
    .map(rule => rule.selector);
  assert.deepEqual(offenders, []);
});

test('the timeline bar has no uppercase labels', () => {
  assert.doesNotMatch(css, /text-transform\s*:\s*uppercase/);
});

import { fillTimelineGaps, isFilledFrame } from '../src/utils/helpers/timelineGaps.ts';

test('gaps longer than 2 minutes in EdgeWARN get a frame every 2 minutes', () => {
  const filled = fillTimelineGaps([ts(1, 0, 20), ts(0, 50, 20), ts(0, 52, 30)]);
  assert.deepEqual(filled, [ts(0, 50, 20), ts(0, 52, 30), ts(0, 54, 30), ts(0, 56, 30), ts(0, 58, 30), ts(1, 0, 20)]);
  assert.equal(isFilledFrame(ts(0, 54, 30)), true);
  assert.equal(isFilledFrame(ts(0, 52, 30)), false);
});

import { roundTimestampToHour, framesForTimeline } from '@edgewarn/web-utils/time';

test('hourly layers see the timeline rounded to the nearest hour', () => {
  assert.equal(roundTimestampToHour('20261012-012900'), '20261012-010000');
  assert.equal(roundTimestampToHour('20261012-013000'), '20261012-020000');
  assert.equal(roundTimestampToHour('20261012-235959'), '20261013-000000');
  assert.equal(roundTimestampToHour(null), null);
});

test('the cursor notice is a status region that is always mounted, so a new notice is announced', () => {
  const source = readFileSync(new URL('../src/components/Map/ui/timeline/TimelineBar.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /!error && notice &&/);
  assert.match(source, /<span role="status" aria-atomic="true" className=\{!error && notice \? styles\.notice : 'sr-only'\}>/);
});

const timelineSource = readFileSync(new URL('../src/components/Map/ui/timeline/TimelineBar.tsx', import.meta.url), 'utf8');

test('the buffering count sits beside Play as hidden-from-AT visible text', () => {
  assert.match(timelineSource, /note: isBuffering \? \(framesReady >= timestamps\.length \? 'layers' : `\$\{framesReady\}\/\$\{timestamps\.length\}`\) : null/);
  assert.match(timelineSource, /playableCount/);  // named in the comment: the count deliberately does not use it
  assert.match(timelineSource, /<span className=\{styles\.playStatus\} aria-hidden="true">Loading \{note\}<\/span>/);
  assert.doesNotMatch(timelineSource, /Loading frames \{framesReady\} of/);
});

test('progress is not announced: the live region only says Loading frames and Ready', () => {
  assert.match(timelineSource, /setAnnouncement\(allFramesReady \? 'Loading layers' : 'Loading frames'\)/);
  assert.match(timelineSource, /setAnnouncement\(isPlaying \? 'Ready' : ''\)/);  // only a load that hands over to playback says Ready; a cancel clears the text
  assert.doesNotMatch(timelineSource, /allFramesReady \? 'Ready'/);
  assert.match(timelineSource, /<span role="status" aria-atomic="true" className="sr-only">\{announcement\}<\/span>/);
  const tray = timelineSource.slice(timelineSource.indexOf('className={styles.tray}'), timelineSource.indexOf('<div className={styles.bar}>'));
  assert.doesNotMatch(tray, /role="status"/);
});

test('the forward step carries data-queued while it waits for layers', () => {
  assert.match(timelineSource, /queued: stepQueued/);
  assert.match(timelineSource, /data-queued=\{'queued' in control \? control\.queued : undefined\}/);
  assert.match(css, /\.control\[data-queued='true'\]::after \{[^}]*animation: queued-pulse var\(--tl-pulse\)/);
});

test('the queued dot and the buffering count are static under reduced motion', () => {
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(reduced, /\.control\[data-queued='true'\]::after \{\s*animation: none;/);
});

const layoutSource = readFileSync(new URL('../src/components/Map/MapLayout.tsx', import.meta.url), 'utf8');

test('the timeline bar is not behind the connected gate, so the Offline chip is reachable', () => {
  const at = layoutSource.indexOf('<TimelineBar');
  assert.ok(at > 0, 'TimelineBar is rendered in MapLayout');
  assert.doesNotMatch(layoutSource.slice(Math.max(0, at - 240), at), /isConnected && \(/);
  assert.match(layoutSource, /showLegend=\{isConnected\}/);
});

test('offline, the bar freezes: start, seek and step controls are disabled, and pause still works', () => {
  assert.match(timelineSource, /disabled: offline && !isPlaying && !isBuffering/);
  assert.match(timelineSource, /if \(offline \|\| index === null/);
  assert.match(timelineSource, /disabled: offline \|\| currentIndex <= 0/);
  assert.match(timelineSource, /disabled: offline \|\| currentIndex >= lastIndex/);
});

test('the keyboard play path is gated offline too', () => {
  assert.match(layoutSource, /if \(!isConnected\) return;/);
  // A key press that would start playback returns false, so useShortcuts does not preventDefault.
  assert.match(layoutSource, /if \(!isConnected && !isPlaying && !isBuffering\) return false;/);
});

test('the mode chip text sits at the timeline floor, and the bar declares the same floor', () => {
  const chipCss = readFileSync(new URL('../src/components/Map/ui/modeChip/ModeChip.module.css', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const floor = Number.parseFloat(/--tl-text-floor:\s*([\d.]+)rem/.exec(css)?.[1]);
  const chipFloor = Number.parseFloat(/--mc-text-floor:\s*([\d.]+)rem/.exec(chipCss)?.[1]);
  assert.equal(chipFloor, floor);
  assert.match(chipCss, /--mc-text:\s*var\(--mc-text-floor\)/);
  assert.match(chipCss, /--mc-secondary-text:\s*var\(--mc-text-floor\)/);
  const sizes = [...chipCss.matchAll(/font-size:\s*([^;]+);/g)].map(match => match[1].trim());
  assert.ok(sizes.length > 0);
  assert.deepEqual(sizes.filter(size => size !== 'var(--mc-text)' && size !== 'var(--mc-secondary-text)'), []);
});
