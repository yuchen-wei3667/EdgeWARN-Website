# Ensemble and AIFS probe record

Read-only `curl` and the worker job runner, 2026-10-26. Run used: 2026-10-25 (GEFS 12Z, ECMWF 00Z).

| Question | Result | How |
|---|---|---|
| GEFS CORS | `Access-Control-Allow-Origin: *` on a range GET of `gec00` | `curl -H "Origin: https://x.com" -H "Range: bytes=0-10"` |
| GEFS grid and packing | 720 x 361, 0.5 degree, from 90N 0E, scan 0x00; DRT 5.3 only | `read-grid.mjs`, `probe-templates.mjs` on `gep01 f006` |
| GEFS steps | f000, f003 ... f240 every 3 h, then every 6 h to f384 (f243 is 404, f246 and f384 exist, f390 is 404). 00, 06, 12, 18Z all published | `curl -I` per step |
| GEFS fields in the `a` set | No dewpoint, gust, visibility, reflectivity or cloud-cover instants; CAPE is `180-0 mb`. Pressure levels carry HGT, TMP, RH, UGRD, VGRD | saved `.idx` |
| GEFS mean before members? | Not measured (all of mean, spread and members were present at f006); `gate` is `gespr` as the last statistic written | n/a |
| IFS ENS control | `-enfo-ef` holds 50 perturbed members (`type: pf`, `number` 1-50) and no control; `-enfo-cf` and `-enfo-pf` are 404 | `.index` rows counted |
| IFS ENS steps | 00/12Z: every 3 h to 144, every 6 h to 360. 06/18Z: every 3 h to 144 only | `curl` per step |
| AIFS packing | CCSDS 5.42 decodes through the existing addon for Single and ENS | job runner against live objects |
| AIFS Single | `-oper-fc`, 6-hourly to 360 h from all four cycles; pressure levels hold `z` (geopotential), not `gh`, and no `r`; surface has 2d, tcc, tcw, tp but no gust, mucape, sd, tcwv | `.index` |
| AIFS ENS | `-enfo-cf` (control, `type: cf`, no number) and `-enfo-pf` (50 members); 6-hourly to 360 h | `.index` |
| Member read sizes | GEFS 0.5 deg 2 m T: 0.24 MB per member, 7.2 MB for 31. IFS ENS 2 m T: 0.32 MB per member, 16 MB for 50. AIFS ENS 500 mb height: 0.95 MB per member, 48 MB for 51 | job runner `bytesFetched` |

Fixtures: `gefs/` (idx for control, member 1, mean and spread at f000 and f006), `ecmwf-ifs-ens/`, `ecmwf-aifs/`, `ecmwf-aifs-ens/`
(`.index` files filtered to the parameters and levels the fields use; every member's rows are kept).
