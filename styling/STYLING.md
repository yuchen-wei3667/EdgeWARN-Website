# EdgeWARN styling guide

This is the standard for how EdgeWARN looks and how its CSS is written. Follow it for every new stylesheet and
every component you touch. Where existing code disagrees with this guide, the guide wins and the code is debt
(see [inventory.md](inventory.md)).

| File | What it holds |
|---|---|
| `STYLING.md` (this file) | The look, the rules, how to write a module, the review checklist |
| [tokens.md](tokens.md) | The shared values: both palettes, type, space, radius, motion, z-index, breakpoints, icons |
| [official-colors.md](official-colors.md) | NWS, SPC, WPC and data colours we must not restyle |
| [inventory.md](inventory.md) | Every stylesheet in `src/`, its token prefix, its family, its test, and its debt |

---

## 1. The look

EdgeWARN is a severe-weather instrument that is open at night as often as in daylight. Every surface is dark navy,
never black, and never a light theme. The chrome stays quiet (slate text, hairline rules, a single cool accent) so
that the colours that carry meaning, namely radar colour scales, NWS warning colours and SPC outlook categories, are
the loudest thing on screen. Colour in the chrome is spent on state, not decoration.

Three ideas hold the look together:

1. **The data is the colour.** Radar, alerts and outlooks own the saturated hues. Chrome uses navy, slate and one
   accent. Never reuse an official warning colour (red, orange, yellow, magenta) as a decorative accent.
2. **Quiet, legible panels.** Opaque or lightly glassed navy panels, 1px hairlines, small radii, one soft shadow for
   things that float. No gradient borders, neon glows or shimmer on new work.
3. **One typeface.** Sora, at a few weights, with tabular numerals wherever numbers line up.

### Two families

The site has two visual families. They share Sora, the dark-navy base and the token rules, but differ in palette
and density. Pick the family by where the component lives, and do not mix their tokens in one component.

| | **Instrument** (the map) | **Briefing** (dashboard) |
|---|---|---|
| Where | `/interactive-map`: floating windows, timeline bar, toolbox, split view, radar volume, cell window, layer picker, models window, and the phone map chrome (`Map/ui/mobile/*.module.css`); also the homepage, docs and alerts pages | `/dashboard` (home, Severe, Heat & cold, daily, hourly), the daily Instagram card |
| Ground | `#060c1a` (`--ew-bg-deep`) | `#0a1628` (`--hd-ground`, `--sv-ground`, …) |
| Panel | `#0a1224` / `#111c34` / `#18264a` (`--ew-float-surface*`) | `#0f1f36` (`--hd-panel`), glass `rgb(15 31 54 / 0.52)` over the sky |
| Text | `#e2e8f0` ink, `#94a3b8` muted, `#8a9bb0` faint | `#eef3f8` ink, `#a9b7c8` quiet, `#71839c` faint |
| Rule | `rgba(148, 163, 184, 0.22)` | `#26354a` |
| Accent | cyan `#22d3ee` | sky `#7dd3fc` |
| Density | Compact: body 0.8125rem, labels 0.6875–0.75rem | Comfortable: body 1rem, minimum 0.75rem |
| Radius | Small: 0.1875 / 0.3125 / 0.4375rem | Softer: 0.375 / 0.75 / 1.25rem |
| Feel | A tool: tight, opaque, hairline-framed | A briefing: roomy, glass cards over the animated sky |

The full values are in [tokens.md](tokens.md).

**The phone map is Instrument with phone density.** Since 2026-11-14 the phone map takes desktop's colours, radii
and hairlines (the `--tl-*` values, under its own `--mm-*` names in `mobileMap.module.css`), so the phone and
desktop maps read as one product. What stays from the phone rules: body type 1rem, nothing under 0.75rem, and
touch targets of at least `--mm-hit` (2.75rem). Surfaces that cover other chrome (the panels sheet, popups, small
sheets) use the solid `--mm-surface`, not the 94% panel, or the bar shows through.

### Meaning-bearing colours in the chrome

These hues have fixed jobs. Use them only for these jobs.

| Hue | Instrument | Briefing | Job |
|---|---|---|---|
| Cyan / sky | `#22d3ee` | `#7dd3fc` | Selected, on, focus, frame ready, primary action |
| Violet | `#a78bfa` | | Model forecast (forecast hours, forecast badge, model run) |
| Amber | `#fbbf24` / `#f59e0b` | `#fbbf24` (`--hd-warn-ink`) | Live, receiving, loading, a warning in force |
| Rose | `#fda4af` | | Error text |
| Official colours | see [official-colors.md](official-colors.md) | same | Alerts, outlooks, colour scales |

---

## 2. The rules

These are the standard. Rules 1–4 are checked by token tests for the modules listed in [inventory.md](inventory.md).

### Rule 1: every styling value comes from a token block

Each CSS module opens with a **token block**: one rule on the module's root class that declares every colour, size,
space, radius, weight, duration, easing and z-index the module uses, as custom properties with the module's prefix.
Every rule below the block uses `var(--prefix-…)` only.

- Outside the token block the only literals allowed are `0` and `100%`.
- No hex, `rgb()`, `rgba()`, `px`, `rem`, `ms` or `deg` below the block. Keywords (`auto`, `none`, `transparent`,
  `currentColor`, `inherit`) are fine.
- Group the block with comments: `/* layout */`, `/* space and shape */`, `/* type */`, `/* colour */`, `/* motion */`.
- Comment a token only when its value or purpose is not obvious from the name (why 78%, what it must clear).
- Tune a design by changing the token block, never by adding a literal lower down.

This applies to styling only. Numbers in TypeScript logic (thresholds, hour counts, time windows) stay plain numbers.

### Rule 2: sizes are rem; px only for hairlines

All sizes, spaces and type sizes are `rem`, so they follow the browser and phone text-size setting.
`px` is allowed **only inside the token block** and only for:

- hairline and border widths (`--x-hairline: 1px`, `--x-edge: 2px` or `3px`)
- focus ring width and offset (`2px`)
- a stroke that must stay one device line (`--split-cross-stroke: 1.5px`)

`em` is for letter-spacing only (`--hd-track-hero: -.05em`). `ch` is for measures (`--sv-measure: 64ch`).

### Rule 3: one prefix per module, borrowing through fallbacks

Every module has its own short prefix (`--tl-`, `--hd-`, `--sv-`; see [inventory.md](inventory.md)). A module that
belongs to a larger system aliases the parent tokens **with the literal fallback**, so it renders correctly when
mounted outside the parent:

```css
--rv-surface: var(--ew-float-surface, #0a1224);
--tl-accent: var(--ew-cyan, #22d3ee);
```

Do not reference another module's prefix without a fallback, and never reach into a sibling module's tokens
(`--sv-*` inside `home.module.css`). If two modules must share a value, give both the same literal and add
an equality assertion to the token test, as `dashboard-home-tokens.test.mjs` does for `--hd-*` = `--sv-*`.

### Rule 4: no inline styling in TSX

No `style={{ color: … }}`, no hex in `.tsx`, no Tailwind arbitrary values (`z-[580]`, `w-[22rem]`) in new code.
The one exception: writing a **computed data value** into a custom property that the CSS then uses.

```tsx
// Good: the data ratio is the only thing that crosses from TS to CSS.
<div className={styles.bar} style={{ '--tb-x': `${x}rem`, '--tb-opacity': opacity } as CSSProperties} />
```

The token test lists exactly which custom properties a component may write
(`map-toolbox-tokens.test.mjs` allows `--tb-delay`, `--tb-opacity`, `--tb-scale`, `--tb-x`, `--tb-y`).

Colours that MapLibre paints (layer `paint` expressions, canvas drawing) live in TypeScript config, not CSS; keep
them in one named constant per layer family (`constants.ts`, `config/*.ts`), never inline in a hook.

### Rule 5: official colours are copied, never chosen

NWS event colours, SPC and WPC category colours and radar colour maps are the public meaning of the data. They
come from `src/components/Map/constants.ts` and `public/colormaps.json`. When CSS needs one (the Severe sign, an
outlook band), copy the exact hex into the token block and note that it must equal `constants.ts`. Pair each fill
with an ink token chosen for contrast (`--sv-nws-tor-ink: #000000`). See [official-colors.md](official-colors.md).

### Rule 6: state lives in data attributes

Express component state as `data-*` attributes, and style them from the module:

```css
.window[data-front='true'] { border-color: var(--ew-float-border-front); }
.sign[data-event='tor'] { --sv-field: var(--sv-nws-tor); }
```

Prefer `data-state`, `data-active`, `data-on`, `data-selected`, `data-busy`, `data-kind`, `data-tone`,
`data-forecast` (already in use) over new names. A category attribute that selects a colour should set one local
token (`--sv-field`, `--sv-category`) and let the base rule read it, not repeat the whole rule per category.

### Rule 7: breakpoints are named and few

Media queries cannot read custom properties, so breakpoints are fixed and named in TypeScript:

| Name | Query | Source | Use |
|---|---|---|---|
| Dashboard phone | `(max-width: 760px)` / `(min-width: 761px)` | `Dashboard/breakpoints.ts` `PHONE_QUERY` | Dashboard phone vs desktop layout |
| Map phone | `(max-width: 767px)` | `Map/breakpoints.ts` `MAP_PHONE_QUERY` | Model viewer and soundings, phone vs desktop |
| Map compact | `(max-width: 767px), (pointer: coarse) and (max-height: 30rem)` | `Map/breakpoints.ts` `MAP_COMPACT_QUERY` | `/interactive-map` phone chrome (sheet, pill, one-row bar) vs desktop windows, upright and sideways |
| Dashboard tablet | `(min-width: 761px) and (max-width: 1100px)` | `dashboard.module.css` | Narrow desktop shell |

- New modules should have **no width breakpoint**: lay out with flex, grid, `min()`, `clamp()` and container queries
  (`container: home / inline-size`), and let the phone/desktop split happen at the component level with
  `useMediaQuery(PHONE_QUERY)`.
- The allowed queries in a module are the preference queries in rule 8.
- Do not add a new width value. If you must, add it to the matching `breakpoints.ts` with a comment.

### Rule 8: accessibility is part of the style

Every module ships these:

- **Focus.** `:focus-visible { outline: var(--x-focus-width) solid var(--x-accent); outline-offset: var(--x-focus-width); }`.
  Never remove an outline without replacing it. On a coloured fill, use the fill's ink colour for the ring.
- **Targets.** Touch targets are at least `2.75rem` (`--sv-target-min`, `--mm-hit`). Desktop map buttons may be
  `2rem` because they are pointer-first; under `(pointer: coarse)` grow them (as `radarVolume.module.css` does).
- **Reduced motion.** `@media (prefers-reduced-motion: reduce)` turns off transitions, drift, pulse and spin.
  JS animation checks the same query (`useHomepageScrollProgress`, `LayerPicker`, `DashboardHorizonBackground`).
- **Reduced transparency.** Glass surfaces fall back to their opaque ground under
  `@media (prefers-reduced-transparency: reduce)` and drop `backdrop-filter`.
- **Forced colours.** Decorative canvases (sky, clouds, lightning) hide under `@media (forced-colors: active)`.
- **Contrast.** Body text at least 4.5:1 on its surface; the faint tone is for secondary metadata only. Glass over a
  bright sky uses the lighter `-glass` text tones (`--hd-quiet-glass`, `--hd-faint-glass`).
- **Minimum type.** 0.75rem in the Briefing family; 0.625rem (`--tl-text-2xs`) is the floor in the Instrument
  family and is for tick and axis labels only.

### Rule 9: typography

- **Family.** Sora everywhere, from `next/font` in `src/app/layout.tsx` as `--font-sora`
  (weights 200, 300, 400, 500, 600, 700). Modules set `--x-font: var(--font-sora), system-ui, sans-serif`.
  The server-drawn daily card loads Sora from `@fontsource/sora`.
- **Monospace** only for coordinate and value readouts inside the radar volume window (`--rv-mono`). Do not use
  mono for labels or decoration.
- **Numbers.** `font-variant-numeric: tabular-nums` on times, temperatures, values, counters and anything that
  updates in place.
- **Weights.** 200 for the dashboard hero readout (big temperature), 300 for other large readouts, 400 body, 500 labels and buttons, 600 headings,
  700 strong. 800 only for Severe signs and titles.
- **Tracking.** Negative tracking on large display numbers (`-.05em`) and titles (`-.02em` to `-.035em`); none on
  body.
- **Case.** Sentence case for every label, button and heading. Avoid all-caps tracked eyebrow labels in new work;
  `globals.css` has many (loading pill, trust bar) and they are legacy. The exception is a short band on an
  official sign (`--sv-tracking-band`), where it mirrors NWS product style.
- **Measure.** Running text stays under about 65 characters (`--sv-measure: 64ch`, `--hd-measure: 34rem`).
- Full scales are in [tokens.md](tokens.md#type).

### Rule 10: motion answers the user

- Motion shows what changed: a window opening, a fan unfolding, a frame swapping, a sign arriving. Do not add
  entrance animations to static sections or hover lifts to cards.
- Durations: `120–180ms` for hover and press (`--ew-float-fast`, `--mm-press`), `300ms` for a panel or sign
  (`--sv-motion-sign`, `--mm-sheet-open`), `440ms` for the toolbox fan (`--tb-dur`), `700–900ms` for page-level fades.
  Exits are faster than entrances (`--mm-exit` 150ms against `--mm-enter` 220ms).
- Easing: `cubic-bezier(.2, .8, .2, 1)` is the house ease-out (`--sv-ease`);
  `cubic-bezier(0.22, 1, 0.36, 1)` for page launches and reveals. The phone map uses a stronger ease-out
  `cubic-bezier(.23, 1, .32, 1)` (`--mm-ease-out`) and the drawer curve `cubic-bezier(.32, .72, 0, 1)`
  (`--mm-ease-drawer`) for sheets and the rail settling.
- Press feedback on touch controls: `scale(0.97)` on `:active`, transition on `transform` only. Never `transition: all`.
- Hover styles are gated by `@media (hover: hover) and (pointer: fine)` so a tap never leaves one stuck.
- Ambient motion (the sky drift, the tornado strobe) is the exception and must be stepped or capped for
  performance and switched off under reduced motion.

### Rule 11: layering

Use the z-index bands in [tokens.md](tokens.md#z-index). Put the value in the token block with a comment saying what
it sits above and below (`--ew-float-z-base: 550; /* above the map tools and playback bar, below the click popups */`).
Never use `9999`.

### Rule 12: icons

Lucide React only. Size the icon from a token in CSS (`.title svg { width: var(--ew-float-icon-size); }`) rather
than the `size` prop where the module has a token block. Icons inherit `currentColor`; colour them through the
parent. Standard sizes are in [tokens.md](tokens.md#icons).

---

## 3. Writing a new module

1. **Pick the family** (Instrument or Briefing) and copy its base values from [tokens.md](tokens.md).
2. **Pick a prefix** of 2–5 letters that no other module uses (check [inventory.md](inventory.md)).
3. **Write the token block** on the module's root class, then the rules.
4. **Add a token test** in `tests/<name>-tokens.test.mjs` (template below) and list the module in
   [inventory.md](inventory.md).

```css
/* Storm summary card: one line per hazard over the dashboard sky.
   Every size, colour and duration comes from the token block on .root. */
.root {
  /* colour (same values as --hd-*) */
  --ss-ground: #0a1628;
  --ss-panel: #0f1f36;
  --ss-ink: #eef3f8;
  --ss-quiet: #a9b7c8;
  --ss-rule: #26354a;
  --ss-accent: #7dd3fc;

  /* type */
  --ss-font: var(--font-sora), system-ui, sans-serif;
  --ss-type-heading: 1.2rem;
  --ss-type-body: 1rem;
  --ss-weight-heading: 600;
  --ss-lead-body: 1.55;

  /* space and shape */
  --ss-space-2: .5rem;
  --ss-space-4: 1rem;
  --ss-radius-md: .75rem;
  --ss-hair: 1px;
  --ss-focus: 2px;

  /* motion */
  --ss-dur: .18s;
  --ss-ease: cubic-bezier(.2, .8, .2, 1);

  display: grid;
  gap: var(--ss-space-2);
  padding: var(--ss-space-4);
  font-family: var(--ss-font);
  font-size: var(--ss-type-body);
  line-height: var(--ss-lead-body);
  color: var(--ss-ink);
  background: var(--ss-panel);
  border: var(--ss-hair) solid var(--ss-rule);
  border-radius: var(--ss-radius-md);
}

.row[data-active='true'] { color: var(--ss-accent); }

.row:focus-visible {
  outline: var(--ss-focus) solid var(--ss-accent);
  outline-offset: var(--ss-focus);
}

@media (prefers-reduced-motion: reduce) {
  .row { transition: none; }
}
```

Token test template (the same scanner every existing token test uses):

```js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../src/components/…/storm.module.css', import.meta.url), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ selector: m[1].trim(), body: m[2] }));
const isTokenRule = rule => rule.body.split(';').map(s => s.trim()).filter(Boolean).some(d => d.startsWith('--ss-'));

test('no raw colours or sizes outside the token block', () => {
  const offenders = [];
  for (const rule of rules.filter(r => !isTokenRule(r))) {
    const body = rule.body.replace(/var\(--[\w-]+\)/g, '');
    for (const found of body.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ms|s|%|deg)(?![\w])/gi)) {
      if (/^-?0*\.?0+(?:px|rem|em|ms|s|%|deg)$/.test(found[0]) || found[0] === '100%') continue;
      offenders.push(`${rule.selector} { ${found[0]} }`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('no width breakpoints, only preference queries', () => {
  const allowed = new Set(['(prefers-reduced-motion: reduce)', '(prefers-reduced-transparency: reduce)', '(forced-colors: active)']);
  const queries = [...css.matchAll(/@media\s*([^{]+)\{/g)].map(m => m[1].trim());
  assert.deepEqual(queries.filter(q => !allowed.has(q)), []);
});
```

### Naming

- **CSS module classes:** camelCase, named for what the element is (`.bar`, `.title`, `.subtitle`, `.close`),
  not how it looks (`.blueText`).
- **Global classes** (only in `globals.css`, only for things a module cannot reach: MapLibre popups, markers,
  `html`/`body`): BEM with the `ew-` namespace (`.ew-map-loading-pill__label`, `.ew-homepage--launching`).
- **Tokens:** `--<prefix>-<role>[-<variant>]`. Roles in use: `ground`, `panel`, `surface[-2|-3]`, `field`, `glass`,
  `ink`/`text`, `quiet`/`muted`, `faint`, `rule`/`line[-strong]`, `accent[-soft|-line|-ink]`,
  `space-1…7`, `radius-sm|md|lg|pill`, `type-*`/`text-*`, `weight-*`, `lead-*`/`leading`, `track-*`, `hair`/`hairline`,
  `edge`, `focus[-width]`, `dur`/`fast`, `ease`, `z[-*]`. Reuse these names; the Briefing family prefers
  `ink/quiet/faint/rule/type/lead/track/hair`, the Instrument family `text/muted/faint/line/text-*/leading/hairline`.

### Tailwind

Tailwind 4 is installed and `globals.css` imports it. A handful of components (about 18) still use utility
classes, mostly older map popups. Do not add Tailwind to new components: use a CSS module with a token block.
When editing a Tailwind component substantially, move it to a module.

### `globals.css`

`globals.css` is for things CSS modules cannot reach: the root palette (`--ew-*` on `:root`), MapLibre's own DOM
(`.maplibregl-popup`, markers), keyframes that must survive module scoping (the tornado strobe), `html`/`body`,
scrollbars and selection. Everything else belongs in a module next to its component. Do not add page sections to
`globals.css`.

---

## 4. Review checklist

Before a styling change is done:

- [ ] Every colour, size, space, radius, weight, duration and z-index is a token in the module's block.
- [ ] Sizes are rem; px only for hairline, edge and focus widths, inside the block.
- [ ] Tokens borrowed from a parent have a literal fallback.
- [ ] Shared colours equal their family's values (and a test asserts it if they must stay in sync).
- [ ] Official colours are copied from `constants.ts` / `colormaps.json`, each with an ink token.
- [ ] No inline styles except data values written to custom properties.
- [ ] No new width breakpoint; layout uses flex, grid, `clamp()` or container queries.
- [ ] `:focus-visible` ring, targets of at least 2.75rem on touch, reduced motion, reduced transparency for glass.
- [ ] Numbers use tabular numerals. Labels are sentence case.
- [ ] State is a `data-*` attribute.
- [ ] The module is listed in [inventory.md](inventory.md), with a token test.
- [ ] `npm test` passes (it runs the token tests).
