# GOES-R ABI decoder (example)

Reads GOES-16/18/19 ABI L1b (`Rad`) and L2 CMIP (`CMI`) NetCDF-4 files without a NetCDF or HDF5
library. It parses only the HDF5 structures these files contain, fetches only the chunks a window
needs, and writes raw 16-bit codes into one output buffer.

```ts
import { AbiFile } from '@edgewarn/web-utils/goes';
import { ReadAheadSource } from '@/utils/goes/httpSource';
import { streamAbi } from '@/utils/goes/stream';

const file = await AbiFile.open(new ReadAheadSource('https://noaa-goes19.s3.amazonaws.com/ABI-L1b-RadC/…nc'));
const g = await file.read({ rows: [2000, 3000], cols: [4000, 6000], stride: 2 });
// Whole frame, decoded as it streams in (size from the bucket listing):
const full = await streamAbi(url, { size });
// g.data: Uint16Array of codes; value = code * g.scale + g.offset; g.fill marks missing pixels.
// g.x / g.y: fixed-grid scan angles of output pixel 0 and the step; g.projection: geostationary params.
```

Example CLI: `node --import ./tests/setup.mjs scripts/dev/goes-abi-decode.mjs <file.nc | url> [--stride N] [--rows a:b] [--cols a:b]`.

## What's actually in an ABI file

Measured on GOES-19 files from 2026-284, and the same across L1b/L2, CONUS/Full Disk, and 0.5/2 km bands:

| Structure | What NOAA writes | Reader support |
|---|---|---|
| Superblock | v2, 8-byte offsets/lengths | v2/v3 |
| Object headers | v2 (`OHDR`), some with continuation blocks | v1 + v2 |
| Root group (~45 vars) | Dense links: fractal heap + v2 B-tree name index | compact + dense |
| Attributes | Dense on every variable, even with only 4 attributes | compact + dense |
| Image layout | Chunked, layout msg v3, **v1 B-tree** index | v3 only |
| Chunk shape | CMIP: **full-width row strips**, e.g. 13×10000 (C02 CONUS), 24×5424 (C13 FD), 52×2500 (C13 CONUS). MCMIP: **square tiles**, 250×250 (CONUS), 226×226 (FD) | any 2-D; `readRows` stitches tiles into full rows |
| Filters | **shuffle (2) → deflate level 5 (1)** | those two |
| Data type | int16 holding 12-bit codes, `_Unsigned="true"`, fill 4095 (Rad) / -1→65535 (CMI) | 8/16-bit LE ints |
| Metadata placement | All headers and heaps in the first ~110 KB. Chunk B-tree leaves are spread between data chunks. | 256 KB head fetch |

What follows from that:
- Because CMIP chunks are full-width row strips (and tile rows load whole), a narrow column window still has to inflate whole rows. Row
  windows and strides can skip entire chunks, though: a stride longer than the strip height never fetches
  strips that contain no sampled row.
- Shuffle stores each chunk as a plane of all the low bytes, then a plane of all the high bytes.
  `writeChunk` rebuilds `lo | hi << 8` while copying, so there's no separate un-shuffle pass and no
  intermediate array.
- The leaves sit between data chunks, so each B-tree node is fetched in one read and sibling nodes in
  parallel. That's one round trip per tree level.

## Design

The decoder (HDF5 parsing, inflate, `AbiFile`, `ByteSource`) lives in `@edgewarn/web-utils/goes`; this
folder holds only the browser-side fetch policy and job plumbing.

- **`httpSource.ts`**: `ReadAheadSource` implements the package's `ByteSource`. It serves metadata from a
  256 KB head GET plus aligned read-ahead blocks (LRU), streams data ranges straight off the response body,
  and throws `GoesHttpError` (with `status`) on non-2xx. A failed head fetch is dropped so the next read retries.
- **`stream.ts`, `jobRunner.ts`, `tileCache.ts`, `tiling/`**: whole-frame streaming decode, the worker job
  loop, the disk tile cache and the tile sink. File bytes are cached in worker memory only. On disk the cache
  keeps what the map draws, deflated: a band layer's decoded tiles (16-bit codes, byte planes split) and a
  composite's fused RGBA8 tiles, which the page reads back from the GPU and hands to the worker. Only the
  worker deflates (18-41 ms a tile, which would stall the page), and only while no decode job is running.
- **Reads in `jobRunner.ts`**: jobs share one request per piece of a file, so bytes already cached or on their way
  are never asked for again. Neighbouring pieces are merged into one range (limits in `config/goes.ts`), and metadata
  past the head is read in 32 KB blocks.
- **`components/Map/layers/goes/goesNominalGrid.ts`**: the fixed CONUS and Full Disk grids of each satellite, so tiles are requested without opening the scan
  first. A file whose grid differs corrects the stored one.
- **Package behaviour** (`AbiFile` caches links, attributes and the chunk index; `read()` coalesces chunks
  into ≤16 MB ranged GETs and decodes through ≤3 workers) is covered by `tests/goes-abi.test.mjs`.

Peak memory is roughly the output plus 2 chunk-sized buffers per worker (about 0.5 MB for C02),
whatever the file or batch size.

## Benchmarks

Node 26, local file, warm (3rd pass), GOES-19 2026-284 12:00Z. Peak RSS is measured over the
post-import baseline. A one-chunk read costs about 9 MB of fixed overhead for both stacks.

| Read | This decoder (js inflate) | This decoder (native inflate) | netCDF4-python 1.7 |
|---|---|---|---|
| C02 RadC full 10000×6000 | 420 ms, **+133 MB** (114 MB output) | 245 ms, +203 MB | scaled: 439 ms, **+826 MB** · raw int16: 320 ms, +195 MB |
| C02 RadC stride 4 | 357 ms, **+26 MB** | 190 ms, +92 MB | `[::4, ::4]`: 434 ms, +142 MB |
| C02 RadC 1000×2000 window | 77 ms, +12 MB, 8.7 of 48 MB read | — | 63 ms, +49 MB |
| C13 RadF full 5424×5424 | 190 ms, +73 MB (56 MB output) | 195 ms, +103 MB | scaled: 203 ms, +430 MB |
| C13 RadF stride 4 | 154 ms, **+15 MB** | 154 ms, +48 MB | `[::4, ::4]`: 178 ms, +88 MB |

Over HTTP from `noaa-goes19` S3, a 1000×2000 window of a 50 MB C02 file takes 11 requests and
8.7 MB of transfer.

`inflate: 'native'` uses `DecompressionStream`. It's up to about 1.7× faster on the largest frames, but
every output piece is a fresh allocation, so peak memory depends on when the GC runs rather than on the
window size. The default `js` path is allocation-free, but it's synchronous, so run it in a worker
(as MRMS does) for full-resolution frames.

Correctness: raw codes are bit-identical to h5py for Rad, CMI and DQF across CONUS and Full Disk,
with off-chunk windows and strides of 3, 5, 7 and 16. `tests/goes-abi.test.mjs` covers the inflater
against zlib, plus a 36 KB fixture written by libnetcdf (`tests/fixtures/goes/make-abi-fixture.py`).

## Streaming whole frames: `streamAbi()`

`AbiFile.read()` makes its requests one after another. It fetches the head, then the chunk-index
leaves, then the data. That costs about 2 round trips (~60–90 ms each from S3) before any image
bytes arrive, and on a 2 km band (~3.5 MB) that's a third of the total time. `streamAbi(url, { size })`
starts every request at t=0:

1. Split the file into contiguous ranges, 4 MiB each and at most 6 of them (S3 is HTTP/1.1, and
   browsers allow 6 connections per host). The size comes from the bucket listing.
2. Parse metadata from the first 256 KB of stream 0 as it arrives. The scattered B-tree leaves are
   fetched with one side request. The other streams aren't read until then, so their bytes wait in the
   socket, not on the JS heap.
3. Route each piece to its chunk by file address, and decode a chunk the moment its last byte
   lands. A chunk that straddles two streams is assembled from both.

It downloads the whole file, so use `read()` for windows and strides that can skip chunks.

A/B test, GOES-19 RadC 20:36Z, median of 3 runs per mode, fresh process each, identical checksums:

| | `read()` (ranged) | `streamAbi()` | |
|---|---|---|---|
| 2 km bands (12) | 293–408 ms | 201–304 ms | 20–50% faster, at the `curl` floor |
| 1 km bands (3) | 745–969 ms | 613–940 ms | 0–25% (within S3 noise) |
| C02 0.5 km, 63 MB | 2.1 s | 1.8–2.0 s | within noise at 6 streams |
| All 16 | 8.7 s | 7.1 s | −18% |

Peak memory is the same in both modes. One S3 connection delivers about 20 MB/s, so big files need
parallel streams. In Node, C02 drops to 1.39 s with 16 streams (`maxStreams: 16`), but a browser
would queue anything past 6. The one serial step left is the leaf side-fetch. Removing it would mean
decoding chunks before the index arrives, which is possible because each deflate stream marks its
own end, but it's riskier to rely on.

## Not done

- Decimation is nearest-neighbour. Box averaging would look better for reflectance but costs a row accumulator.
- Not wired into the map. The obvious path is the MRMS one: decode in a worker, cut tiles, and upload the
  codes as an integer texture with `scale`/`offset`/`fill` as uniforms. A per-band colour scale also needs
  BT conversion for IR (`planck_fk1/fk2/bc1/bc2` are in the file).
- No v0/v1 superblocks, symbol-table groups, layout v4 (fixed/extensible-array chunk indexes) or huge
  heap objects. None of these appear in ABI files today.

## Full Disk memory (measured 2026-10-13, GOES-19 `CMIPF`/`MCMIPF`, 10 min cadence)

Full Disk is a fourth sector (`F`). Nothing is held per frame at disk size: memory follows the
viewport and the level of detail, as for CONUS, so the cost is bounded by the view, not the 21696 x 21696 grid.

| Quantity | Value |
|---|---|
| Files | C13 24 MB, C02 340-400 MB, MCMIPF 326-359 MB (never downloaded whole) |
| Open | 2 requests, 0.3 MB (band file) or 3 MB (MCMIPF head) |
| Tile texture | 514 x 514 x R16UI = 0.504 MiB |
| Whole grid at level 0 | C02 1849 tiles (932 MiB), 1445 on the disk (728 MiB); C13 121 / 104 tiles |
| Tiles per frame, 1920x1080 | 1 (zoom 2) to 9 (zoom 4) up to 40 (zoom 6-7), 8-20 MiB |
| Tiles per frame, 2560x1440 at 2x | up to 126 (zoom 6), 63 MiB, so the 96 MiB desktop budget holds 1.5 frames |
| Compressed bytes per tile row (job) | FD C02 level 0: 8-10 MB, level 1: 16-20 MB; 2 km: 2-3 MB at level 0 up to 19-23 MB at level 4 |
| Worker heap, worst case | 4 jobs x ~20 MB + 16 MB memory cache + 32 MB tile write queue, about 130 MB (CONUS: about 70 MB) |
| Cache Storage | Drawn tiles only. Measured 2026-12-15 on a GOES-19 CONUS scan, against the old raw-bytes cache: True Color 18.3 → 1.5 MB at level 1, 20.9 → 5.6 MB at full resolution; C13 3.7 → 0.9 MB at level 1; C02 1 km regional 26.6 → 1.6 MB |
