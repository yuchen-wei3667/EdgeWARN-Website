# ICON (Open-Meteo OM mirror): spike record, 2026-10-26

Update 2026-10-29: the codec blocker below no longer holds for point series. The project now uses Open-Meteo's GPL-2.0 reader
(`src/utils/models/om/`, `THIRD_PARTY_NOTICES.md`) for the meteogram; ICON itself is still not registered.

Not consumed by a test yet: ICON is not registered (work stopped at the OM codec; see below).

- `latest.json`, `in-progress.json`: the manifests of `https://openmeteo.s3.us-west-2.amazonaws.com/data_spatial/dwd_icon/` (identical when the run is complete). `reference_time`, 113 hourly `valid_times` for the 12Z run, 123 `variables`, bbox -90..90 / -180..179.75 (0.25 degree implied).
- Object: `2026/10/26/1200Z/2026-10-26T1300.om`, 165 343 952 bytes, range requests honoured, CORS readable when an `Origin` is sent.

What the bytes show (read with range requests, no reference code):

- Header: `4f 4d 03` ("OM", version 3).
- Trailer, the last 24 bytes: `4f 4d 03`, five zero bytes, the root variable's offset (u64 LE) and its size (u64 LE). Here offset 165 284 528, size 2056, ending exactly where the trailer begins.
- The root variable ends in a table of u64 offsets (+0x88 apart) pointing at the child variables.
- Variables in the manifest that the viewer's field set needs: `temperature_2m`, `pressure_msl`, `wind_u_component_10m`, `wind_v_component_10m`, `precipitation`, `cape`, and `temperature_/geopotential_height_/wind_u_component_/wind_v_component_` at 850hPa and 500hPa. There is no 2 m dewpoint variable (only `relative_humidity_2m`).

Blocker: the published format page describes the header, trailer, variable metadata and chunk lookup table, but not the byte layout of the chunk codecs (PFor delta 2-D int16 and FPX XOR 2-D float), and the only reader is GPL-2.0. A clean-room codec cannot be written from the description plus the bytes with any confidence, so ICON stays unregistered.
