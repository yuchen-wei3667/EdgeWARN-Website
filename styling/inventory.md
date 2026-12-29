# Stylesheet inventory

Every stylesheet in `src/`, with its token prefix, family, the test that guards it, and how far it meets
[STYLING.md](STYLING.md). Update this table when you add, move or migrate a module.

**Status**
- **Standard:** token block, rem sizes, no raw values below the block, test in place.
- **Tokened:** has a token block but is untested, or has known gaps.
- **Legacy:** raw px, hex and breakpoints in rules. Migrate to a token block when you next make a real change to it.

## Instrument family (desktop map)

| Stylesheet | Prefix | Test | Status | Notes |
|---|---|---|---|---|
| `Map/ui/floating/FloatingWindow.module.css` | `--ew-float-` | `floating-panels.test.mjs`, `radar-volume-tokens.test.mjs` | Standard | **Source of the Instrument scales.** Also defines `--temperature-*` and `--slider-*`, which should move under the prefix |
| `UI/Panels/layerPicker/riverStageKey.module.css` | `--rk-` | none | Standard | The river gauges' key under their layer row; aliases `--ew-float-*` with fallbacks |
| `UI/Panels/layerPicker/layerPicker.module.css` | uses `--ew-float-` | `floating-panels.test.mjs` | Standard | No block of its own; reads the floating layer's tokens |
| `Map/ui/sidebar/SidebarShell.module.css` | `--sb-` | `map-sidebar-tokens.test.mjs` | Standard | Desktop rail; it never resizes the map |
| `UI/Panels/settings/settings.module.css` | `--st-` | `settings-panel.test.mjs` | Standard | The Settings window: modal over the map on desktop, sheet on phones; phone density on `[data-phone]`; `[data-dock]` fills the /models sidebar |
| `Map/ui/models/ModelsWindow.module.css` | `--ew-model-` | none | Tokened | Aliases `--ew-float-*` with fallbacks so it works in the phone drawer |
| `Map/ui/cell/cellWindow.module.css` | `--cw-` | none | Tokened | Aliases `--ew-float-*` |
| `Map/ui/radarVolume/radarVolume.module.css` | `--rv-` | `radar-volume-tokens.test.mjs` | Standard | Re-states fallbacks on each token host (window, markers, hint) because markers sit outside the floating layer |
| `Map/ui/timeline/TimelineBar.module.css` | `--tl-` | `interactive-map-timeline-bar.test.mjs` | Standard | Forecast (violet) and receiving (amber) colour sets |
| `Map/ui/split/SplitView.module.css` | `--split-` | `split-view.test.mjs` | Standard | |
| `UI/MapControls/MapToolbox.module.css` | `--tb-` | `map-toolbox-tokens.test.mjs` | Standard | Test also fixes which custom properties the TSX may write |
| `UI/MapControls/ReliefControl.module.css` | `--rl-` | `relief-control-tokens.test.mjs` | Standard | The 2D / 3D switch and height slider for a model field (`/models` layout bar and phone sheet, the map's Models window) |
| `Map/ui/station/stationCard.module.css` | `--nx-` | `station-card-tokens.test.mjs` | Standard | The open radar station's card, its menus, and the velocity controls; `[data-layout='sheet']` carries the phone sheet's larger values |
| `Map/ui/windProfile/windProfile.module.css` | `--wp-` | `nexrad-wind-profile.test.mjs` | Standard | The radar's wind profile: hodograph, numbers and barbs by time and height, in a floating window or the phone's station sheet |
| `Map/popups/popup.css` | `--pp-` | `map-popup-tokens.test.mjs` | Standard | Every interactive-map popup, hover readout and storm path tag. Global `ew-pop` / `ew-tip` classes, because most popups are MapLibre DOM built as strings (`popupHtml.ts`) |
| `Map/maplibre/StationPlotCanvas.module.css` | `--sp-` | `map-station-plots.test.mjs` | Standard | Placement only; plot colours are canvas values in `config/obsLayers.ts` |
| `Map/ui/GoesSectorControl.module.css` | unprefixed `--colour-`, `--space-` | `goes-sector-ui.test.mjs` | Tokened | Rename to a prefix |
| `Map/ui/GoesLoadStatus.module.css` | unprefixed `--colour-`, `--space-` | `goes-sector-ui.test.mjs` | Tokened | Rename to a prefix |
| `UI/Panels/AlertListPanel.module.css` | reads `--ew-*` | none | Legacy | Raw px padding |
| `WhatsNew/whatsNew.module.css` | `--wn-` | `whats-new-tokens.test.mjs` | Standard | The "What's new" modal on the map, models and dashboard. Instrument by default; `[data-family='briefing']` swaps in the Briefing palette on the dashboard; phone sheet on `[data-phone]` |

## Briefing family (dashboard, phone map)

| Stylesheet | Prefix | Test | Status | Notes |
|---|---|---|---|---|
| `Dashboard/home/home.module.css` | `--hd-` | `dashboard-home-tokens.test.mjs` | Standard | **Source of the Briefing palette and scales**; phone and desktop home via `[data-layout]`, skies via `[data-sky]` |
| `Dashboard/extreme-weather/severe.module.css` | `--sv-` | `severe-tokens.test.mjs` | Standard | Carries the NWS / SPC / WPC sign colours; uses `em` breakpoints (64em, 37.5em) |
| `Dashboard/heat-cold/heatCold.module.css` | `--hc-` | `heat-cold-tokens.test.mjs` | Tokened | Token block still has px sizes (`--hc-type-sign: 56px`, swatch, scrollbar); convert to rem |
| `Map/ui/mobile/mobileMap.module.css` | `--mm-` | `interactive-map-mobile-tokens.test.mjs` | Standard | Phone map uses the Briefing palette, opaque, no blur or glow |
| `Dashboard/horizon/horizon.module.css` | `--hz-` | `dashboard-horizon.test.mjs` | Standard | The animated sky; hides under forced colours |
| `Forecast/weather-atmosphere.module.css` | `--glow-`, `--cloud-`, `--row-` (data positions) | none | Legacy | Custom properties are data positions, not a token block |
| `Dashboard/dashboard.module.css` | partial `--ew-glass*` | no | Legacy | Largest debt: about 1,000 lines of raw px, hex and five width queries (shell, header, sidebar, cards) |
| `Dashboard/daily-forecast/daily-forecast.module.css` | none | none | Legacy | One-line rules with raw values; uppercase labels |
| `Dashboard/hourly-forecast/hourly-forecast.module.css` | layout vars only | none | Legacy | px columns and three width queries |

## Pages and globals

| Stylesheet | Prefix | Test | Status | Notes |
|---|---|---|---|---|
| `app/globals.css` | `--ew-*` on `:root` | none | Legacy | About 7,800 lines. Holds the root palette, MapLibre popup and marker styles, homepage, forecast briefing, alerts pages, tropical overlay, and many older effects (glows, shimmer, gradient borders, uppercase labels). New page styles go in modules, not here |
| `components/Landing/landing.css` | `--bg`, `--ink`, `--accent`… on `.ew-landing` | `homepage-contract.test.mjs` (scoping only) | Legacy | The landing page (`/`), copied verbatim from the approved artifact "EdgeWARN Landing Mockup". Global CSS, every selector scoped under `.ew-landing`. Raw px, hex colours and width breakpoints kept as designed; converting to rem tokens is the debt. The old homepage rules (`.ew-home-intro`, `.ew-home-route*`, `.ew-home-source*`, `.ew-home-hero*`) in `globals.css` are now unused, except the nav (`SiteNav`) and `.ew-home-map` (404) |
| `app/privacy/privacy.module.css` | reads `--ew-*` | none | Tokened | rem and `clamp()`; has a print query |
| `app/not-found.module.css` | `--nf-` | `site-pages-tokens.test.mjs` | Standard | Instrument palette over the homepage map (`HomepageMap`, `.ew-home-map`, `.homepage-map-scrim`) |
| `app/documentation/documentation.module.css` | `--doc-` | `site-pages-tokens.test.mjs` | Standard | Instrument palette; phone layout through `PHONE_QUERY` in `DocsBody.tsx`. TVS swatches asserted equal to the map. |

## Not CSS

| Place | What | Rule |
|---|---|---|
| `Map/constants.ts` | NWS, SPC, WPC colours | Source of truth for official colours ([official-colors.md](official-colors.md)) |
| `public/colormaps.json` | Radar, satellite and model colour scales | Read by shaders and legends |
| `Automation/daily/cardLayout.ts` | Daily Instagram card geometry and colours | Canvas 2D on the server; keeps its values in TypeScript, Sora from `@fontsource/sora` |
| `Map/maplibre/*`, `config/*.ts` | MapLibre paint colours and widths | One named constant per layer family, never inline in a hook |
| About 18 `.tsx` files | Tailwind utility classes (mostly older map popups, e.g. `MapAlertClickPopup.tsx`) | Do not add more; move to a module when you rework one |

## Migration order

Highest value first, when there is a reason to touch the file anyway:

1. `dashboard.module.css`: split the shell (header, sidebar) from the cards, give each a `--db-` token block on the
   Briefing palette, and drop the width queries in favour of the two named breakpoints.
2. `GoesSectorControl`, `GoesLoadStatus`: rename unprefixed tokens to prefixes.
3. `heatCold.module.css`: px sizes in the token block to rem.
4. `daily-forecast`, `hourly-forecast`, `AlertListPanel`: token blocks and tests.
5. `globals.css`: move each page section (homepage, forecast briefing, alerts) into a module beside its page,
   then retire the unused effects (shimmer, neon glow, gradient border, floating animation).
