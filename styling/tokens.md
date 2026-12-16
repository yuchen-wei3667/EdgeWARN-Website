# Token reference

The shared values behind [STYLING.md](STYLING.md). Each module copies the values it needs into its own token block
under its own prefix; this page is where those values are agreed. Change a shared value here and in every module
that carries it (the token tests that assert equality will fail until you do).

## Root palette (`globals.css`, `:root`)

The only tokens defined globally. Instrument-family modules alias them with fallbacks.

| Token | Value | Use |
|---|---|---|
| `--font-sora` | set by `next/font` in `layout.tsx` | The typeface |
| `--font-display` | `var(--font-sora), sans-serif` | Legacy alias |
| `--ew-bg-deep` | `#060c1a` | Instrument ground, homepage ground, map scrim |
| `--ew-bg-card` | `rgba(10, 18, 36, 0.82)` | Homepage and docs cards |
| `--ew-border` | `rgba(148, 163, 184, 0.10)` | Quiet hairline |
| `--ew-border-hover` | `rgba(148, 163, 184, 0.22)` | Standard hairline, hover hairline |
| `--ew-cyan` | `#22d3ee` | Instrument accent |
| `--ew-amber` | `#f59e0b` | Live, loading |
| `--ew-green` | `#34d399` | Online status dot, docs accent |
| `--ew-purple` | `#a78bfa` | Model forecast |
| `--ew-slate` | `#94a3b8` | Muted text |
| `--ew-steel` | `#475569` | Faint text, disabled |
| `--ew-text` | `#e2e8f0` | Ink |
| `--ew-text-muted` | `#94a3b8` | Secondary text |
| `--ew-radius` | `14px` | Homepage cards (legacy; px) |
| `--goes-sector-m1` / `-m2` | `#fbbf24` / `#c4b5fd` | GOES mesoscale outlines (read by `useGoesSectorMapLibre`) |
| `--goes-sector-halo` | `#060c1a` | Outline halo |
| `--goes-sector-line` / `-label` | `2px` / `0.75rem` | Outline width, label size |

`--background: #ffffff` and `--foreground: #171717` are the create-next-app defaults and are unused; do not build on them.

The browser theme colour (`viewport.themeColor` in `layout.tsx`) and the dashboard page paint are `#071225`.

---

## Instrument family (desktop map)

Source of truth: the `--ew-float-*` block on `.layer` in `Map/ui/floating/FloatingWindow.module.css`. The cell
window (`--cw-`), radar volume (`--rv-`), models window and layer picker build on it.

### Colour

| Role | Value | Token |
|---|---|---|
| Field (inputs, wells) | `#060c1a` | `--ew-float-field` |
| Surface | `#0a1224` | `--ew-float-surface` |
| Surface 2 (title bars, rows) | `#111c34` | `--ew-float-surface-2` |
| Surface 3 (hover, pressed) | `#18264a` | `--ew-float-surface-3` |
| Glass (timeline, legend card) | `rgba(6, 12, 26, 0.88)` / `0.84`, `blur(14px) saturate(130%)` | `--tl-glass`, `--tl-glass-card`, `--tl-blur` |
| Line | `rgba(148, 163, 184, 0.22)` | `--ew-float-line` |
| Line strong (window edge) | `rgba(148, 163, 184, 0.3)` | `--ew-float-line-strong` |
| Text | `#e2e8f0` | `--ew-float-text` |
| Muted | `#94a3b8` | `--ew-float-muted` |
| Faint | `#8a9bb0` | `--ew-float-faint` |
| Accent | `#22d3ee` | `--ew-float-accent` |
| Accent ink (text on accent) | `#04101c` | `--ew-float-accent-ink` |
| Accent soft (selected fill) | `rgba(34, 211, 238, 0.12)` | `--ew-float-accent-soft` |
| Accent line (front window, selected edge) | `rgba(34, 211, 238, 0.5)` | `--ew-float-accent-line` |
| Forecast | `#a78bfa`, soft `0.16`, line `0.55` | `--tl-forecast*` |
| Receiving / live | `#fbbf24`, soft `0.22` | `--tl-receiving*` |
| Error | `#fda4af` | `--tl-error` |
| Hover wash | `rgba(255, 255, 255, 0.05)` | `--tl-hover` |
| Shadow (floating) | `0 1.25rem 2.75rem rgba(0, 0, 0, 0.5)` | `--ew-float-shadow`, `--tb-shadow` |

### Type

| Step | Size | Token |
|---|---|---|
| 3xs (ticks, axes) | 0.625rem | `--tl-text-2xs`, `--rv-text-3xs`, `--cw-axis-text` |
| 2xs | 0.6875rem | `--ew-float-text-2xs` |
| xs | 0.75rem | `--ew-float-text-xs` |
| sm (body) | 0.8125rem | `--ew-float-text-sm` |
| key value | 1.25rem | `--cw-text-key` |

Weights 500 (medium) and 600 (strong). Line height 1.45 (`--ew-float-leading`), 1.4 in split view.

### Space and shape

| Token | Value |
|---|---|
| space 1 / 2 / 3 / 4 | 0.25 / 0.5 / 0.75 / 1rem |
| radius sm / md / lg | 0.1875 / 0.3125 / 0.4375rem |
| radius pill (chips) | 0.5rem |
| hairline | 1px |
| focus width | 2px |
| button | 2rem |
| icon | 1rem |
| switch | 1.75 × 1rem |
| window title bar | 2.5rem |
| window min / max | 17 × 9rem / 44 × 64rem |
| inset and gap from map edges | 0.75rem |

Timeline uses a finer space scale (0.125 / 0.25 / 0.375 / 0.5rem) because it packs 2-minute slots.

### Motion

| Token | Value | Use |
|---|---|---|
| `--ew-float-fast` | 120ms | Hover, press |
| `--ew-float-spin` | 700ms | Loading spinner turn |
| `--tb-dur-fast` | 140ms | Toolbox label |
| `--tb-dur` | 440ms | Toolbox fan |
| `--tb-ease` | `cubic-bezier(0.3, 0.9, 0.3, 1)` | Toolbox fan |
| `--ew-float-drag-opacity` | 0.94 | Window while dragged |
| `--ew-float-disabled-opacity` | 0.5 | Disabled controls |

---

## Briefing family (dashboard, phone map)

Source of truth: the `--hd-*` block on `.home` in `Dashboard/home/home.module.css` (one module for phone and
desktop home; the sky backgrounds and the warning state are tokens there too). Severe (`--sv-`), Heat & cold (`--hc-`),
daily carousel (`--dc-`) and phone map chrome (`--mm-`) carry the same values. `dashboard-home-tokens.test.mjs` and
`interactive-map-mobile-tokens.test.mjs` assert the equalities.

### Colour

| Role | Value | `--hd-` token | Also |
|---|---|---|---|
| Ground | `#0a1628` | `ground` | `--sv-ground`, `--hc-ground`, `--mm-ground` |
| Panel | `#0f1f36` | `panel` | `--sv-panel` |
| Panel pressed | `#15294a` | | `--mm-panel-press` |
| Glass | `rgb(15 31 54 / 0.52)`, blur 0.75rem | `glass`, `glass-blur` | `--ew-glass` (dashboard.module.css) |
| Glass edge / shine | `rgb(255 255 255 / 0.16)` / `0.22` | `glass-edge`, `glass-shine` | |
| Glass lift | `0 1.25rem 3rem rgb(0 0 0 / 0.22)` | `glass-lift` | |
| Ink | `#eef3f8` | `ink` | `--sv-ink`, `--mm-ink` |
| Quiet | `#a9b7c8` | `quiet` | `--sv-quiet` |
| Quiet on glass | `#cbd6e4` | `quiet-glass` | |
| Faint | `#71839c` | `faint` | |
| Faint on glass | `#a3b3c8` | `faint-glass` | |
| Rule | `#26354a` | `rule` | `--sv-rule` |
| Sky (accent) | `#7dd3fc` | `sky` | `--sv-title`, `--mm-sky` |
| Sky soft | `#7dd3fc26` | `sky-soft` | |
| Steel blue (neutral data) | `#8fb4d8` | | `--sv-accent`, `--hc-neutral` |
| Temperature ink | `#f8fafc` | `temp-ink` | |
| Warning in force | `#fbbf24` | `warn-ink` | `--mm-warn-ink` |
| Severity yellow / orange / red | `#facc15` / `#ffa500` / `#ef4444` | `sev-*` | SPC/WPC edges on home |

Page background (dashboard.module.css): `radial-gradient(circle at 12% 0%, rgba(14,165,233,.15), transparent 32rem), linear-gradient(180deg, #071225, #0b1730 55%, #071121)`, under the animated horizon (`horizon.module.css`, scrim `rgb(7 18 37 / 0.1 → 0.28)`).

### Weather icon colours

| Icon | Value | Token |
|---|---|---|
| Sun | `#fbbf24` | `--hd-ico-sun` |
| Night (moon) | `#a5b4fc` | `--hd-ico-night` |
| Rain | `#38bdf8` | `--hd-ico-rain` |
| Drizzle | `#7dd3fc` | `--hd-ico-drizzle` |
| Heavy rain | `#0284c7` | `--hd-ico-heavy` |
| Snow | `#bae6fd` | `--hd-ico-snow` |
| Storm | `#fb923c` | `--hd-ico-storm` |
| Cloud | `#cbd5e1` | `--hd-ico-cloud` |
| Fog | `#99c8c2` | `--hd-ico-fog` |

The daily Instagram card (`Automation/daily/cardLayout.ts`) has its own, brighter set for Canvas 2D on a photo-like
sky (ink `#eaf2ff`, sun `#ffd95e`, rain `#5cc8ff`, storm `#fbbf24`, high `#ffb4a8`, low `#a8d4ff`); it is drawn
server-side and keeps its values in TypeScript.

### Heat and cold scale (`heatCold.module.css`)

| Level | Fill | Ink |
|---|---|---|
| Heat moderate | `#f2b23a` | `#1a1206` |
| Heat high | `#e8692e` | `#160903` |
| Heat extreme | `#c42b2b` | `#ffffff` |
| Cold moderate | `#9fd3f5` | `#06131f` |
| Cold high | `#3b86d9` | `#04101c` |
| Cold extreme | `#6a5fe0` | `#ffffff` |
| Low / none | `#6b7a8e` | |

### Type

| Step | Size | Weight | Tracking | Leading | Token |
|---|---|---|---|---|---|
| Hero readout (temperature) | 6.5rem | 200 | -.05em | 1 | `--hd-type-hero` |
| Phone readout | 2.25rem | 300 | -.05em | 1 | `--mm-type-readout` |
| Severe sign | 3.5rem (phone 2.5rem) | 800 | -.01em | 1 | `--sv-type-sign` |
| Severe title | `clamp(1.75rem, 3vw, 2.45rem)` | 800 | -.035em | 1.08 | `--sv-type-title` |
| Brief | 1.5rem | 500 | | 1.3 | `--hd-type-brief` |
| Heading | 1.2–1.25rem | 600–650 | -.02em | 1.2–1.3 | `--hd-type-heading` |
| Body | 1rem | 400 | | 1.5–1.55 | `--hd-type-body` |
| Support | 0.875rem | 400 | | 1.5 | `--hd-type-support` |
| Minimum | 0.75rem (Severe 0.8125rem) | 500 | | | `--hd-type-min` |

### Space and shape

| Token | Value |
|---|---|
| space 1 / 2 / 3 / 4 | .25 / .5 / .75 / 1rem |
| space 5 / 6 / 7 | 1.5 / 2 / 3rem (Severe: 1.75 / 2.5rem) |
| radius sm / md / lg | .375 / .75 / 1.25rem |
| radius pill | 999rem |
| hair | 1px |
| edge (severity stripe) | 3px (Severe 2px, outlook band 6px) |
| focus | 2px |
| touch target | 2.75rem |
| play button (phone) | 3rem |
| icon inline / hour / hero | 1 / 2 / 5.5rem |

### Motion

| Token | Value | Use |
|---|---|---|
| `--mm-dur` | .18s | Press, toggle |
| `--sv-motion-sign` | 300ms | Sign arriving |
| `--sv-ease`, `--mm-ease` | `cubic-bezier(.2, .8, .2, 1)` | House ease-out |
| `--sv-pulse-period` × `--sv-pulse-count` | 1s × 10 | Warning sign pulse, then stops |
| `--hz-fade-duration` | 900ms | Sky fade in |
| `--hz-drift-duration` / `-steps` | 420s / 210 | Cloud drift, stepped every 2s so glass re-blurs rarely |

---

## Page-level motion (homepage, map launch)

| Use | Value |
|---|---|
| Reveal on scroll (`.ew-reveal`) | 0.7s, `cubic-bezier(0.22, 1, 0.36, 1)`, 24px rise |
| Map launch (`.ew-homepage--launching`) | 0.28s, same curve, fade + 10px lift + 10px blur |

---

## Z-index

Bands, lowest to highest. Put the number in the token block with a comment naming its neighbours.

| Band | Value | Who |
|---|---|---|
| Local | 0–10 | Stacking inside one component (`--tb-z-slot: 2`, `--hp-z-seg: 10`) |
| Map popups (MapLibre) | 2, 30 | `.maplibregl-popup` above the warning flash canvas; storm cell popup |
| Page bars | 40–50 | Docs and forecast trust bars (40), homepage trust bar (50) |
| Page nav | 100–200 | Homepage nav (100), skip link (200) |
| Map top bar | 400 | `.ew-map-topbar` |
| Split view | 440–450 | Cursor (440), header strips (450) |
| Map legends | 490–500 | Tropical legend (490), colour map (500) |
| Map chrome | 520 | Timeline bar (`--tl-z`), phone map chrome (`--mm-z`) |
| Floating windows | 550 + order | `--ew-float-z-base`, each window above the last |
| Map hints | 560 | Radar volume draw hint (`--rv-hint-z`) |
| Click popups | 580 | `MapAlertClickPopup` |
| Dashboard chrome | 900–1000 | Header (900), sidebar and search results (950), focused header controls (970–980), location panel (1000) |
| Map menus | 1000 | Colour map menu |
| Modals | 2200 | Discussion modal |

---

## Breakpoints

| Name | Query | Defined in |
|---|---|---|
| Dashboard phone | `(max-width: 760px)` | `src/components/Dashboard/breakpoints.ts` |
| Map phone | `(max-width: 767px)` | `src/components/Map/breakpoints.ts` |
| Dashboard tablet | `(min-width: 761px) and (max-width: 1100px)` | `dashboard.module.css` |
| Coarse pointer | `(pointer: coarse)` | Bigger handles (radar volume), smaller tile budgets (pipelines) |
| Fine hover | `(hover: hover) and (pointer: fine)` | Drag handles that only make sense with a mouse |

`globals.css` and `dashboard.module.css` also use 420, 480, 520, 600, 639/640, 720, 768, 860, 880, 900, 920, 960,
1000, 1024 and 1180px. These are legacy; do not add to them.

---

## Icons

Lucide React. Sizes in use:

| Size | Where |
|---|---|
| 0.875rem (14px) | Inline in compact rows and chips (the most common `size` prop) |
| 1rem | Floating window titles and buttons (`--ew-float-icon-size`), timeline (`--tl-icon`), dashboard inline (`--hd-icon-inline`) |
| 1.125rem | Phone map chips (`--mm-icon`) |
| 1.25rem | Toolbox tools (`--tb-icon`), phone play (`--mm-icon-play`) |
| 2rem | Hourly forecast icons (`--hd-icon-hour`) |
| 5.5rem | Current conditions hero (`--hd-icon-hero`) |

Dashboard weather icons (sun, partly cloudy, cloudy, clear night) are filled; map popups keep the outline style.
