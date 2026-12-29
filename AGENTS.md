# EdgeWARN Website

Next.js frontend for EdgeWARN, a severe weather nowcasting platform: radar, satellite, models, storm cells and NWS
alerts on an interactive map, plus a dashboard. Most data is read from NOAA straight in the browser.

Stack: Next.js 16 (App Router), TypeScript, Tailwind CSS 4, MapLibre GL JS.

## Before you finish
- Run the checks in `CONTRIBUTING.md`; it also has the test and commit conventions.
- Follow `styling/STYLING.md` for any CSS or visual change.

## Where things are
- `src/app`: routes. `interactive-map/` is the main app; `api/` is mostly proxies for feeds without CORS.
- `src/components/Map`: the map. `InteractiveMap.tsx` creates it, `MapLayout.tsx` lays out the UI around it,
  `maplibre/use*Layer.ts` has one hook per data type, `ui/mobile/` replaces the desktop UI on phones.
- `src/components/Dashboard`, `ModelViewer` (`/models`), `Sounding`, `Automation` (Instagram cards): the other pages.
- `src/utils`: API clients (`api/`), raster stacks (`mrms/`, `goes/`, `nexrad/`, `models/`) and shared helpers
  (`helpers/`).
- `src/server`: server-only code. `src/workers`: decoding. `src/config`: constants.

## Rules the code relies on
- The raster stacks (MRMS, GOES, NEXRAD, models) never import each other. Tests enforce this.
- Forecast models are defined in the `@edgewarn/web-utils` package, not here; see `src/config/models/README.md`.
- Look in `src/utils/helpers` and `@edgewarn/web-utils` before writing a helper.
- A new map overlay needs a URL token; see `src/components/Map/url/README.md`. If its feed has no past data, add it to
  `src/components/Map/archive/liveOnly.ts`.
- Units and times on screen go through `src/utils/units/displayUnits.ts`.
- Timestamps are `YYYYMMDD-HHMMSS` strings in UTC.
- EdgeWARN Core (port 5000) supplies only storm cells, alerts and frame times. The site must work without it.
