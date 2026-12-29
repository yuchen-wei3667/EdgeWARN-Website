# Map URL state

The interactive map's state lives in its address, so a link opens the same view. `mapUrlState.ts` is the only place that names the parameters; `layerTokens.ts` maps overlay tokens to the layer manager; `useMapUrlSync.ts` reads and writes.

- **Read:** a link is applied through the setters the UI uses. An address the hook did not write itself is a request, also when it changes while the map is open.
- **Write:** `history.replaceState`, debounced (400 ms), never `pushState`, so panning does not fill the back stack. The hook remembers the address it wrote and ignores it when `useSearchParams` reports it back, so a write never moves the camera. Keys that are not in `MAP_URL_KEYS` are left alone.
- **Defaults are left out.** The default view has no query. The position is written only after the camera has moved.
- **A bare address opens on the startup view** (Settings › Layers and colours › Open the map with): the last query written (kept in `edgewarn-last-map-view`), the saved "My view" (`savedView` in the settings), or the defaults. Only its layers, zoom and place are taken; its time, alert and cell are dropped. An address with any query is applied as it is.

| Param | Meaning |
|---|---|
| `lat`, `lon`, `zoom` | Camera. Zoom clamps to 0-22, default 8 |
| `v`, `layers` | `layers` is a comma list of overlay tokens. With `v=1` it is the **absolute** set (defaults not listed are off); without `v` it is **additive** over the defaults, as older links send it |
| `mrms` | The visible MRMS product id, or `none` |
| `goes`, `sat`, `sector` | GOES product, satellite and sector (`sat=west` for GOES-West, left out for GOES-East; `sector` only when not CONUS, which is PACUS on GOES-West) |
| `model`, `field`, `run`, `product` | Model dataset, field, run pin (`YYYYMMDDHH`, UTC) and ensemble product. `modelDataset` is still read |
| `radar`, `rp`, `ra` | NEXRAD or TDWR station, product and elevation angle. `rp` is also `SRV` (storm-relative velocity), `AZSHR` (azimuthal shear) or `DBZHL` (a TDWR's long-range reflectivity). A product the station does not have is ignored. The station's layer is turned on with it |
| `rd`, `rm` | Velocity options: `rd=0` shows velocity with dealiasing off, `rm=225,35` is a storm motion set by hand (direction it comes from in degrees, knots). Without `rm` the motion follows the NWS storm track |
| `t` | Cursor frame time `YYYYMMDD-HHMMSS`. Absent at NOW, so a live link opens live. A frame that has aged out moves to the nearest one with the "Moved to" notice |
| `archive`, `aw` | Archive mode: the window's centre `YYYYMMDD-HHMMSS` (clamped to 1 Jan 2021 .. now) and its hours (1, 3, 6 or 12; 6 is left out). Absent on a live map. `t` is the cursor inside the window |
| `alertId` (`id`), `focusCell` | Selected alert, focused storm cell |

Overlay tokens: `cells`, `stormprob` (EdgeWARN StormProb probability field), `mcd`, `mpd`, `nws`, `spc1`-`spc8`, `spc-reports`, `cocorahs`, `lsr`, `wpc`, `ero1`-`ero5`, `tc`, `wssi1`-`wssi3`, `nohrsc-depth`, `nohrsc-swe`, `sst` (NASA GIBS sea surface temperature), `gauges` (USGS NWIS stream gauges), `rivers` (NOAA river flood stages and official forecasts), `isobars`, `barbs`, `plots` (METAR station plots), `reports` (storm reports at the map time), `replay` (archived warning polygons at a past map time), `lightning` (GOES GLM and NLDN flashes up to the map time). Older `spc`, `wpc-ero`, `wpc-winter`, `metar` read as `spc1`, `ero1`, `wssi1`, `plots`; `radar` shows MRMS radar only; `alerts` is ignored.

Not in the link: opacities, the model field's 3D height view, open windows, map tools, the Locate pin (a user location), playback, snow and ice probability, split view.

New overlay? Add its token in `mapUrlState.ts` and both directions in `layerTokens.ts`; the drift test in `tests/map-url-state.test.mjs` fails until both exist.
