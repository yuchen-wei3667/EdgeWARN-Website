# `/automation/alerts`

One NWS alert as an Instagram JPEG, drawn on the server like `/automation/daily`. The card is the alert's official colour edge to edge: the EdgeWARN header with the office and the time it was issued, the band for an emergency or a confirmed tornado, the event name, the lead, the time it is in force, one action, a dark window onto the radar, then the hazard and the counties.

```
GET /automation/alerts?id=urn:oid:2.49.0.1.840.0.4b6e….001.1              post, composite reflectivity
GET /automation/alerts?id=urn:oid:…&layer=rotation60&download=1           post, 60 min rotation track, saved as a file
GET /automation/alerts?id=urn:oid:…&layer=nexradvel                       post, velocity from the station the route chooses
GET /automation/alerts?id=urn:oid:…&layer=nexradref&station=KOKX          post, reflectivity from a named station
GET /automation/alerts/story                                              the top alert at the school, as a story
```

The post is 1080 × 1350. The story is 1080 × 1920 and keeps its content out of the 250 px Instagram covers at the top and the bottom. Nothing on the card is smaller than 30 card pixels.

## Authentication

Both routes need an `auth_token` from `POST /automation/auth`; `serveAlert.ts` checks it through `requireAutomationToken` (`server/automation/auth.ts`). The dev server (`npm run dev`, `NODE_ENV=development`) skips the token, so local requests are limited only by the rate limit; set `ENABLE_AUTH_ON_DEV_SERVER=true` (or `1`) to check it there too. Production builds always check it.

## Keys

Unknown keys are ignored. Every problem with the query is reported at once.

| Key | Value | Default |
| --- | --- | --- |
| `id` | An NWS alert id (`urn:oid:…`) or its `api.weather.gov/alerts/…` URL. | The most important alert in force at `location`, in the dashboard's order. |
| `location` | `lat,lon`, for example `41.00,-73.80`. Used when there is no `id`, and as the point for an alert without geometry. | The school. |
| `layer` | A layer token (below). It must be one the alert offers. | `comprefqc` |
| `station` | A WSR-88D id such as `KOKX`, any case. Only with a NEXRAD layer. | Chosen by the route. |
| `download` | `1` saves the JPEG as a file (`Content-Disposition: attachment`). | Shown inline. |

The file name is `edgewarn-alert-<event>-<layer>[-<station>]-<yyyymmdd-hhmm>[-story].jpg`, the time being the radar frame's, in UTC.

## Layers

| Token | Source | Chip |
| --- | --- | --- |
| `comprefqc` | MRMS `MergedReflectivityQCComposite_00.50` | Radar 4:14 PM |
| `lowest` | MRMS `MergedReflectivityAtLowestAltitude_00.50` | Lowest-altitude reflectivity, 4:14 PM |
| `azshear` | MRMS `MergedAzShear_0-2kmAGL_00.50` | Low-level rotation, … |
| `rotation60` | MRMS `RotationTrack60min_00.50` | Rotation 60 min, … |
| `mesh60` | MRMS `MESH_Max_60min_00.50` | Max hail size 60 min, … |
| `posh` | MRMS `POSH_00.50` | Severe hail chance, … |
| `vil` | MRMS `LVL3_HighResVIL_00.50` | VIL, … |
| `echotop18` | MRMS `EchoTop_18_00.50` | Echo tops, … |
| `lightning30` | MRMS `LightningProbabilityNext30minGrid_scale_1` | Lightning chance 30 min, … |
| `preciprate` | MRMS `PrecipRate_00.00` | Rain rate, … |
| `qpe1h`, `qpe3h`, `qpe24h` | MRMS `MultiSensor_QPE_01H/03H/24H_Pass2_00.00` | Rain 1 h, Rain 3 h, Rain 24 h, … |
| `ffg1h` | MRMS `FLASH_QPE_FFG01H_00.00` | Rain vs flash flood guidance 1 h, … |
| `streamflow` | MRMS `FLASH_CREST_MAXUNITSTREAMFLOW_00.00` | Streamflow, … |
| `precipflag` | MRMS `PrecipFlag_00.00` | Precip type, … |
| `nexradref` | NEXRAD Level II reflectivity | KOKX 0.5° reflectivity, 4:13 PM |
| `nexradvel` | NEXRAD Level II velocity | KOKX 0.5° velocity, 4:13 PM |
| `nexradcc` | NEXRAD Level II correlation coefficient | KOKX 0.5° correlation coeff., 4:13 PM |

Each alert offers a short list, matched on its event name; `comprefqc` is first in every list and is the default. Tornado and severe thunderstorm warnings, special marine warnings, special weather statements and significant weather advisories offer NEXRAD layers; watches and flood alerts do not, because they cover more ground than one radar sees well. Any event without a list offers `comprefqc` alone. The lists are `ALERT_LAYERS_BY_EVENT` in `src/config/automationAlertLayers.ts`.

## Responses

| Status | Body | When |
| --- | --- | --- |
| 200 | `image/jpeg` | The card. `X-EdgeWARN-Layer` names the layer drawn. |
| 400 | `{ error, issues: [...] }` | The query has problems. |
| 404 | `{ status: "none" }` | No alert in force at the point, so the bot can skip a post. |
| 404 | `{ status: "not_found" }` | The NWS does not know the `id`. |
| 422 | `{ status: "layer_not_allowed", layer, allowed }` | The layer is a known token, but not one this alert offers. |
| 422 | `{ status: "station_out_of_range", station, rangeKm }` | The named station does not reach the whole alert area. |
| 429 | `{ error }` | Too many requests from this client (`ALERT_RATE_LIMIT`, counted apart from `/automation/daily`). |
| 502 | `{ error, source }` | `NWS`, `MRMS listing`, `MRMS decode`, `NEXRAD listing`, `NEXRAD decode` or `basemap` failed. |
| 504 | `{ error }` | The request ran past `ALERT_TIMEOUT_MS` (30 s). |

The radar must draw: the route never answers with an empty window.

**No station.** A NEXRAD layer without `station` falls back to `comprefqc` when no station passes the rules below, or none of the candidates has a usable sweep. The card is the normal composite card, the file name names `comprefqc`, and the response carries `X-EdgeWARN-Layer: comprefqc` and `X-EdgeWARN-Fallback: no_station`. A named station never falls back: without a usable sweep it is 502.

Cards are cached for `ALERT_CACHE_TTL_MS` (2 minutes), keyed by the alert, the layer, the station, the radar frame and the format. NEXRAD sweeps are cached as long, so a retry does not read the chunks again.

## How the frame is chosen

- **MRMS.** The newest scan of the layer's product for an alert in force; for an alert that has ended, the scan nearest the time it was sent. An accumulation's time is the end of its period, and the chip shows that time. The file is streamed and decoded only for the rows and columns under the window, and coloured with the map's colormaps and product rules.
- **NEXRAD station.** Every WSR-88D is measured against the warned area (an alert without geometry uses a 10 km disc round the point). Sites inside the area or within 3.5 mi of it are dropped, because the lowest tilt sees nothing over the radar; so are sites whose farthest point of the area is over 230 km away. The rest are sorted by distance to the area's nearest edge, then by the farthest point, then by id. The first three are tried in order, and the first with a usable sweep wins (for an alert in force, one that ended in the last 15 minutes). A named `station` skips the ranking but must reach the whole area: 460 km for reflectivity, 300 km for velocity and correlation coefficient.
- **NEXRAD sweep.** The newest finished sweep at the station's lowest elevation (0.5°, or 0.9° where that is the lowest), read from the Level II chunk bucket, including SAILS repeats in the middle of the volume being received. Reflectivity of a split cut comes from the Doppler cut. A volume that has not finished a low sweep yet hands over to the one before it. Velocity is not dealiased, as on the map's live volume.

## Server notes

- The basemap is drawn in pure JS (`basemapCanvas.ts`, `basemapGlyphs.ts`) on `@napi-rs/canvas`, so the host needs no OpenGL or extra native library. It reads the OpenFreeMap dark style's own layers, filters and paint/layout expressions (evaluated with `@maplibre/maplibre-gl-style-spec`), decodes the vector tiles that cover the window (`@mapbox/vector-tile`, `pbf`), and draws label text from the style's glyph files (signed distance fields, Noto Sans), so colours, widths, zoom ramps and label rules come from the style, not from this code.
- Not drawn: icons that follow a line (road one-way arrows, shown only past zoom 15), `line-blur`, `fill-antialias` and `*-translate` (all at their defaults in this style). Label collision is a plain box test, so a label may be placed where MapLibre would drop or move it.
- Fonts are the Sora files in `@fontsource/sora` (weights 300 to 800), registered in `server/automation/canvasEnv.ts`.
