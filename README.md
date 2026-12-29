# EdgeWARN Website

EdgeWARN is a free severe-weather platform: live radar, NWS warnings, storm cells and forecast models on one
interactive map. This repository is its web front end, a Next.js 16 app. Storm cells, NWS alert snapshots and
frame timestamps come from [EdgeWARN Core](https://github.com/ewsofficial/EdgeWARN-Core); radar, satellite and
model rasters are read and decoded in the browser straight from NOAA's public S3 buckets.

EdgeWARN is an independent project and is not affiliated with NOAA or the National Weather Service. For decisions
about safety, use official NWS products and instructions from local authorities.

<!-- Maintainer: add a screenshot of the interactive map here, for example docs/images/map.png. -->

## Features

- **Interactive map** (`/interactive-map`): MRMS and NEXRAD radar (Level III and Level II), TDWR airport radar,
  GOES satellite, lightning, storm cells, NWS alerts, SPC and WPC outlooks, discussions and storm reports, with a timeline,
  playback, split view, radar volume tools and an archive mode back to 2021.
- **Forecast dashboard** (`/dashboard`): a briefing for a place, with hourly, daily, heat and cold, and extreme
  weather pages.
- **Model viewer** (`/models`): deterministic and ensemble models (HRRR, RRFS, NBM, GFS, ECMWF and more) by run and
  forecast hour, in up to four linked panels, with meteograms.
- **Soundings** (`/sounding`): model and observed soundings on a Skew-T.
- **Automation cards** (`/automation/*`): server-drawn images of the daily forecast, an NWS alert, an SPC or WPC
  outlook, or a discussion, sized for social media posts and stories.

## Quick start

You need Node.js 22.18 or later (the tests run TypeScript through Node's type stripping) and npm.

```bash
git clone <this repository>
cd EdgeWARN-Website
npm ci
cp .env.example .env.local   # optional for local work; see Configuration
npm run dev                  # http://localhost:3000
```

The map, models, soundings and dashboard work without EdgeWARN Core; storm cells, StormProb and EdgeWARN alert
snapshots need it. Run Core locally on port 5000, or point `EDGEWARN_API_UPSTREAM` at one. Without Core the
interactive map builds its own live timeline from the last 6 hours of scans of the product it shows (the span Core
keeps): the MRMS product, else the GOES product in its sector, else MRMS composite reflectivity. It does the same when
Core answers with no frames yet. It shows NWS warnings from IEM's archive and says whether Core is not configured,
unreachable or has no frames yet.

For production:

```bash
npm run build
npm start
```

`npm run build` downloads the Sora font from Google Fonts, so the build machine needs internet access. The build
is a standalone server (`output: "standalone"`); `npm start` still serves it but Next prints a warning, and
`node .next/standalone/server.js` is the supported way once `.next/static` and `public/` are copied beside it,
which the Docker image does.

### Docker

```bash
cp .env.example .env                          # set AUTOMATION_AUTH_KEY and anything else you need
docker compose up -d --build                  # the website on port 3000 (WEBSITE_PORT to change)
docker compose --profile core up -d --build   # also EdgeWARN Core, as the `core` service
```

- `NEXT_PUBLIC_*` values are build args, fixed into the image: rebuild after changing them. Every other variable is
  read when the container starts, so one image can point at any EdgeWARN Core or Umami.
- EdgeWARN Core has no published image yet. Build `edgewarn-core:3.2.0` in an EdgeWARN-Core checkout
  (`docker compose build` there) and set `EDGEWARN_CORE_DIR` to that checkout so the `core` service finds its
  config. Without the profile, set `EDGEWARN_API_UPSTREAM` to your Core, or to `off` to run the website alone.
- The daily card's post log is kept in the `daily-history` volume (`/app/data`), so it survives a redeploy.
- Behind nginx, set `AUTOMATION_TRUSTED_PROXIES=1` so rate limits count each client, not the proxy.
- `GET /api/health` answers 200 without calling any upstream; the image's `HEALTHCHECK` uses it.
- Image size: 559 MB (local build, 2026-12-15). No image is published: build it yourself with the commands above.

## Configuration

Copy `.env.example` to `.env.local` and fill in what you need. Every variable is optional except
`AUTOMATION_AUTH_KEY` when you serve the automation routes in production.

Some values are read when the app is **built** and are fixed in the build output: rebuild after changing them.
The rest are read when the server **runs**.

| Variable | Read at | Default | What it does |
| --- | --- | --- | --- |
| `EDGEWARN_API_UPSTREAM` | run | `http://127.0.0.1:5000` | EdgeWARN Core that the same-origin `/edgewarn-api` proxy forwards to. Never exposed to the browser. `off` runs without Core; the map then reads "EdgeWARN-Core is not configured", as it does when the variable is unset and nothing answers on the default address. A set address that does not answer reads "unreachable". |
| `UMAMI_UPSTREAM` | run | `http://127.0.0.1:5555` | Umami server behind the first-party `/telemetry` proxy. |
| `NEXT_PUBLIC_EDGEWARN_API_URL` | build | `/edgewarn-api` | Where the browser sends API calls: the same-origin proxy by default. |
| `NEXT_PUBLIC_SITE_URL` | build | `http://localhost:3000` | Public address, used in the sitemap, `robots.txt` and social cards. |
| `NEXT_PUBLIC_SITE_OPERATOR` | build | "The operator of this site" | Who runs this deployment; shown on the Terms page and in search data. |
| `NEXT_PUBLIC_SITE_CONTACT_EMAIL` | build | none | Contact email shown on the Terms page. |
| `NEXT_PUBLIC_UMAMI_WEBSITE_ID` | build | none (analytics off) | Umami website ID for page and event tracking. |
| `AUTOMATION_HOME_LAT`, `AUTOMATION_HOME_LON` | run | 39.8, -98.6 | The home point of the automation cards: the daily card's default location, the outlook card's zoom target and the map dot. |
| `AUTOMATION_HOME_NAME`, `AUTOMATION_HOME_LABEL` | run | `Home` | The home point's name in a sentence, and in a place line (default: the name). |
| `AUTOMATION_HOME_TIME_ZONE` | run | `America/Chicago` | IANA time zone of the home point; the daily card's day and school-day check use it. |
| `NEXT_PUBLIC_UMAMI_ENABLED` | build | on in production, off in development | `false` turns analytics off; `true` turns it on under `npm run dev`. |
| `NEXT_PUBLIC_RAIN_BG_ANIMATION` | build | off | `1` or `true` animates rain on forecast backgrounds. Also set by `--rain-bg-uses-animation`. |
| `AUTOMATION_AUTH_KEY` | run | none | Key traded at `POST /automation/auth` for tokens on the automation image routes. At least 32 characters. |
| `ENABLE_AUTH_ON_DEV_SERVER` | run | off | `true` requires tokens under `npm run dev` too. Production always requires them. |
| `AUTOMATION_TRUSTED_PROXIES` | run | `0` | How many of your own proxies sit in front of the app, for per-client rate limits. |
| `NOMINATIM_USER_AGENT` | run | `EdgeWARN-Website/1.0 (self-hosted)` | User-Agent sent to Nominatim for place search. Set one that identifies your deployment. |
| `DAILY_HISTORY_FILE` | run | `data/daily-history.json` | Where the daily card keeps its post log. |

A fresh clone with no `.env` talks to no server of ours: the API goes through your own `/edgewarn-api` proxy and
analytics are off. If you run your own copy, set `EDGEWARN_API_UPSTREAM`, `NOMINATIM_USER_AGENT`, the `NEXT_PUBLIC_SITE_*`
values and the `AUTOMATION_HOME_*` point.

**Replace the Terms and Privacy pages** (`src/app/terms/page.tsx`, `src/app/privacy/page.tsx`) with legal text that fits
your deployment before you go public. They describe the original service, and only the operator name and contact
email come from configuration.

## Data sources

Files from NOAA's public S3 buckets are range-read in the browser and decoded in web workers. Feeds without CORS go
through small route handlers under `src/app/api/`. This is a summary of each source's terms, not legal advice: check
the source's own page before you rely on it commercially.

| Source | Terms | Used for |
| --- | --- | --- |
| **EdgeWARN Core**, through `/edgewarn-api` | Your own backend | Storm cells, alert snapshots, frame timestamps |
| **NWS** (`api.weather.gov`), **SPC**, **WPC** | US government works, public domain; credit NOAA/NWS | Alerts, outlooks, mesoscale discussions, storm reports, surface analysis |
| **NOAA public S3**: MRMS, GOES, NEXRAD, HRRR, RRFS, REFS, NBM, GFS, GEFS, AIGFS, HAFS | US government works, public domain | Radar and satellite layers, model maps, soundings, storm tracks |
| **NOHRSC** | US government work, public domain | Snow analysis tiles |
| **NASA GIBS** | NASA open data; credit NASA GIBS | Satellite imagery layers |
| **NOAA National Water Prediction Service** | US government work, public domain | River flood stages, official river forecasts and flood impacts |
| **USGS NWIS** | US government work, public domain | Stream gauges and their 7-day history |
| **IEM** (Iowa Environmental Mesonet) | Free to use with credit to IEM; see its disclaimer | Warning Replay archive, local storm reports |
| **CoCoRaHS** | Its own terms of use; credit CoCoRaHS | Precipitation observations |
| **ECMWF open data** (IFS, IFS ENS, AIFS, AIFS ENS) | CC BY 4.0 | Model maps and viewer |
| **ECCC GeoMet** | Open Government Licence - Canada | GEM fields the Open-Meteo copy lacks |
| **Open-Meteo** | CC BY 4.0; credit "Weather data by Open-Meteo.com" | Model point series, GEM fields, soundings |
| **OpenFreeMap** tiles | OpenMapTiles and OpenStreetMap data (ODbL); credit "© OpenMapTiles, © OpenStreetMap contributors" | Basemap |
| **Nominatim** | OpenStreetMap data (ODbL); follow its usage policy | Place search |

Shared readers and decoders come from [`@edgewarn/web-utils`](https://www.npmjs.com/package/@edgewarn/web-utils).

## Project layout

| Path | What is there |
| --- | --- |
| `src/app/` | Routes: pages, route handlers and the automation image routes |
| `src/components/` | UI, grouped by page (`Map/`, `Dashboard/`, `ModelViewer/`, `Sounding/`, `Automation/` and so on) |
| `src/utils/` | API clients, raster stacks (`mrms/`, `goes/`, `nexrad/`, `models/`), geo and time helpers |
| `src/server/` | Server-only code for the automation cards and geocoding |
| `src/config/` | Constants and per-feature configuration |
| `tests/` | Node test runner tests |
| `styling/` | The styling guide, tokens and official colours |

`AGENTS.md` has a short map of the code, written for coding agents but useful to anyone.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems as [SECURITY.md](SECURITY.md) describes, not in a
public issue. Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

MIT, see [LICENSE](LICENSE). Some dependencies and data carry their own licences, listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). In particular, the built JavaScript chunks that bundle the Open-Meteo
file reader (the point-series and sounding workers, and the OM grid adapter) are distributed under GPL-2.0-only, not MIT.
