# Developer scripts

One-off probes, benchmarks and research tools. Nothing in the build, the tests or the app runs them; they
are kept for re-measuring a source or a hot path. Most read live public buckets, so they need the network.

Run them from the repo root. Scripts that import from `src/` need the test loader for TypeScript and the
`@/` alias:

```sh
node --import ./tests/setup.mjs scripts/dev/<path>.mjs [args]
```

Each file's header comment gives its arguments.

| Path | What it does |
|---|---|
| `goes-abi-decode.mjs` | Example driver for the GOES ABI decoder: one NetCDF file, local or URL. |
| `goes-abi-all-bands.mjs` | Decodes all 16 ABI bands of one scan and writes a PNG and timing stats per band. |
| `verify-url-cors.mjs` | Checks that every URL in a document or list is readable cross-origin from a browser. |
| `research-open-meteo-fetch.mjs` | Counts the OM reader's requests and bytes against recorded S3 responses. |
| `models/probe-field.mjs` | Runs one model field through the worker job runner for a box and zoom. |
| `models/probe-compare.mjs` | Runs a two-model comparison expression against live buckets. |
| `models/probe-templates.mjs` | Lists the GRIB2 grid and data representation templates of an object. |
| `models/probe-om-sounding.mjs` | Reads one Open-Meteo sounding column. |
| `models/read-grid.mjs` | Prints the grid of a GRIB2 object (`--json` for a fixture). |
| `models/measure-step-availability.mjs` | Lists the steps and per-component availability of a model run. |
| `models/measure-derived-fetches.mjs` | Counts the requests derived fields need, offline, from saved inventories. |
| `models/verify-derived-fetches-live.mjs` | Checks derived-field fetches against live NOAA objects for a fixed HRRR sample. |
| `models/bench-diagnostic-levels.mjs` | Times one diagnostic frame across every level of detail. |
| `models/bench-compare-expr.mjs` | Times the comparison expression evaluator. |
| `models/benchmark-om-fetch.mjs` | Paired live benchmark of OM reads; `--compare` checks values and ETags against an earlier run. |
| `mrms/probe-volume.mjs` | Measures the MRMS 3D mosaic inputs the radar volume tools read. |
| `sounding/fidelity.mjs` | Compares an Open-Meteo sounding column with the model's own GRIB2. |
| `sounding/bench-analyze.mjs` | Times the sounding analysis. |
