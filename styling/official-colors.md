# Official and data colours

These colours belong to the data, not to EdgeWARN's design. People who read warnings and outlooks elsewhere
recognise them, so we copy them exactly and never restyle, tint for mood, or borrow them as accents.

## Sources of truth

| Colours | Where they live | Used by |
|---|---|---|
| NWS alert event colours (about 70 events) | `EVENT_COLORS` in `src/components/Map/constants.ts`, read through `getEventColors(event, severity)` | Alert polygons, alert cards and popups, warning flash |
| NWS severity fallback | `SEVERITY_COLORS` in the same file | Any event missing from `EVENT_COLORS` |
| SPC categorical outlook | `SPC_OUTLOOK_COLORS` | SPC layer, Severe page, home edges |
| SPC probabilistic outlook | `SPC_PROB_COLORS` | SPC layer |
| WPC excessive rainfall | `WPC_ERO_COLORS` | WPC ERO layer, Severe page |
| NWS river flood categories | `RIVER_STAGE_COLORS` | River gauges, their popup and key, the dashboard's river card |
| Radar, satellite and model colour scales | `public/colormaps.json`, parsed by `utils/colormaps/bundle.ts` | MRMS, GOES, NEXRAD and model shaders, legends, the timeline colour scale |

When CSS needs one of these colours, copy the hex into the module's token block with a comment that it must equal
`constants.ts`, as `severe.module.css` does. Do not import a map colour into CSS any other way.

## Alert entries

Each `EVENT_COLORS` entry has three colours:

| Key | Job |
|---|---|
| `border` | The official NWS map colour: polygon outline, sign fill on the Severe page |
| `dot` | Polygon fill and the list dot (usually the same as `border`; differs where a fill must read differently, e.g. Blizzard Warning fills white) |
| `bg` | A dark tint of the event colour for popup and card backgrounds, dark enough for `#e2e8f0` text |

To add an event: take the colour from the NWS map legend, set `border` and `dot` to it, and pick a `bg` near
`#2a–#45` lightness in the same hue. Drop administrative and non-weather events in `DROPPED_EVENTS` instead of
giving them a colour.

### The ones the CSS carries

`severe.module.css` copies these for its signs. Each has an ink colour picked for contrast and a pulse direction
(lighten or darken) for the arrival pulse.

| Event | Fill | Ink | Token |
|---|---|---|---|
| Tornado Warning | `#ff0000` | `#000000` | `--sv-nws-tor` |
| Severe Thunderstorm Warning | `#ffa500` | `#000000` | `--sv-nws-svr` |
| Flash Flood Warning | `#8b0000` (edge `#d9534f`) | `#ffffff` | `--sv-nws-ffw` |
| Tornado Watch | `#ffff00` | `#000000` | `--sv-nws-toa` |
| Severe Thunderstorm Watch | `#db7093` | `#000000` | `--sv-nws-sva` |
| Flash Flood Watch | `#2e8b57` | `#000000` | `--sv-nws-ffa` |
| Special Weather Statement | `#ffe4b5` | `#000000` | `--sv-nws-sps` |

### Severity fallback

| Severity | bg | border | dot |
|---|---|---|---|
| Extreme | `#7c2d12` | `#ea580c` | `#f97316` |
| Severe | `#7f1d1d` | `#dc2626` | `#ef4444` |
| Moderate | `#78350f` | `#d97706` | `#f59e0b` |
| Minor | `#1e3a5f` | `#3b82f6` | `#60a5fa` |
| Unknown | `#374151` | `#6b7280` | `#9ca3af` |

## Outlooks

### SPC categorical

| Category | Colour |
|---|---|
| TSTM General thunderstorms | `#c0e8c0` |
| MRGL Marginal | `#006400` (edge on dark: `#3cb371`) |
| SLGT Slight | `#f6f600` |
| ENH Enhanced | `#ffbf00` |
| MDT Moderate | `#ff0000` |
| HIGH High | `#ff00ff` |

Marginal's dark green disappears on navy, so on a dark surface draw its edge in `--sv-spc-mrgl-edge` (`#3cb371`)
while keeping the official fill. Outlook washes behind text use the category colour at `--sv-outlook-tint` (22%).

### SPC probabilistic

| Probability | Colour |
|---|---|
| 2% | `#008000` |
| 5% | `#8b4513` |
| 10% | `#ffc000` |
| 15% | `#ff0000` |
| 30% | `#ff00ff` |
| 45% | `#800080` |
| 60% | `#104e8b` |
| Significant | `#000000` (hatched) |

### NWS river flood categories

| Category | Colour |
|---|---|
| No flooding | `#00ff00` |
| Action stage | `#ffff00` |
| Minor | `#ff9900` |
| Moderate | `#ff0000` |
| Major | `#cc33ff` |

These reach CSS as custom properties written from `RIVER_STAGE_COLORS`, so no stylesheet copies them.

### WPC excessive rainfall

| Category | Colour |
|---|---|
| Marginal | `#00ff00` |
| Slight | `#ffff00` |
| Moderate | `#ff0000` |
| High | `#ff00ff` |

## Colour scales

Radar, satellite and model fields are drawn by shaders from `public/colormaps.json`. Legends and the timeline
colour scale read the same file, so a scale on screen always matches the pixels. Never draw a colour scale by
hand in CSS; render it from the colormap (the timeline card's gradient is built from it).

## Rules

- Never use an official colour for chrome: a red button, an orange badge or a yellow highlight would read as a
  warning. Chrome accents are cyan/sky, violet (forecast) and amber (live); see [STYLING.md](STYLING.md#meaning-bearing-colours-in-the-chrome).
- Text on an official fill uses that fill's ink token, never the page ink.
- An official colour that is too dark to see on navy gets an edge colour for the outline only; the fill stays
  official.
- Changing an official colour is a data change: change `constants.ts` first, then every token block that copies it.
