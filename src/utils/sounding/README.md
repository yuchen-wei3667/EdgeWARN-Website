# Sounding library

Pure TypeScript for atmospheric profiles: the science (`thermo`, `interp`, `parcels`, `kinematics`, `indices`, `composites`, `analyze`), the point source that builds a `Column` from Open-Meteo's copy of a model (`sources/`), the worker message loop (`soundingRunner.ts`, `protocol.ts`; wired in `workers/sounding.worker.ts`), and pure helpers for the page (`compare.ts`). No UI lives here.

## Data flow

```
SoundingRequest (point, model, run, valid times)
  -> profileTarget      model + point -> dataset (or its parent), provider model name, snapped cell      (pure)
  -> OmColumnSource     latest.json / meta.json -> run and listed times; one data_spatial file per valid time;
                        terrain from data/<model>/static/HSURF.om; all through OmPointRunner (GPL reader)
  -> buildColumn        grid winds -> east/north, dewpoint from humidity, surface pressure, below-ground levels dropped
  -> ColumnCache        64 series in the worker, keyed source|model|run|cell
  -> analyzeSounding    parcels, kinematics, indices, composites
```

Rules that hold on this path:

- Only the Open-Meteo S3 copy is read for a point. No point API, no GRIB2, no other model's run in place of a missing one. A run the copy lacks falls back to its newest run with a note; a valid time or variable it lacks is an error.
- One valid time is read first; more are read on request. A cold HRRR file is about 390 requests and 110 KB (7.8 s in Node), a further time about 470 requests, a global model about 130 requests; the same cell and time again costs nothing.
- The cell, not the clicked point, is the identity of a profile.
- The dewpoint is always derived from temperature and relative humidity with Bolton (1980), never taken from the provider.

## Conventions

Follows SPC/SHARPpy (Wobus moist ascent, highest equilibrium level, mixed layer 100 hPa, most unstable 300 hPa, Thompson et al. 2007 effective layer) with MetPy as the cross-check; `tests/fixtures/sounding/make_golden.py` and `golden.json` hold the references and `tests/sounding/sounding-golden.test.mjs` the tolerances, which bound the differences from SHARPpy and MetPy. Constants are named in `config/sounding.ts`.

## Checking a model

`node --import ./tests/setup.mjs scripts/dev/sounding/fidelity.mjs --model=hrrr --run=2026-10-29T19:00 --valid=2026-10-29T21:00 --lat=35.22 --lon=-97.44` compares the column with the model's own GRIB2 at the same cell. `scripts/sounding/record-om-fixture.mjs` records the responses of a read for the offline tests, and `scripts/dev/sounding/bench-analyze.mjs` times the science.
