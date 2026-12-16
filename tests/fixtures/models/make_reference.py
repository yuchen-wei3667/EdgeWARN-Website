"""Write reference.json for the HRRR fixture messages using ecCodes (independent of our decoder).

Run: python -I make_reference.py <fixture dir>   (needs `pip install eccodes eccodeslib numpy`)

For each message: grid metadata, packing type, value statistics, and values + lat/lon at fixed
grid points (corners, centre, a seeded sample and the field maximum). Points are (i, j) in file
scan order: i runs west->east, j runs south->north (scan mode 0x40).
For the 10 m U fixture it also records the bearing of the grid's +i axis at each point, measured
from ecCodes' own lat/lon of the neighbouring points, to check our wind rotation independently.
"""
import json
import math
import os
import sys

import eccodes
import numpy as np

DIR = sys.argv[1]
rng = np.random.default_rng(20261012)


def bearing(lat1, lon1, lat2, lon2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dl = math.radians(lon2 - lon1)
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return math.degrees(math.atan2(y, x))


out = {}
for name in sorted(os.listdir(DIR)):
    if not name.endswith('.grib2'):
        continue
    with open(os.path.join(DIR, name), 'rb') as f:
        h = eccodes.codes_grib_new_from_file(f)
    g = lambda k: eccodes.codes_get(h, k)
    nx, ny = g('Nx'), g('Ny')
    vals = eccodes.codes_get_values(h).reshape(ny, nx)
    miss = g('missingValue')
    bitmap = g('bitmapPresent')
    if bitmap:
        vals = np.where(vals == miss, np.nan, vals)
    lats = eccodes.codes_get_array(h, 'latitudes').reshape(ny, nx)
    lons = eccodes.codes_get_array(h, 'longitudes').reshape(ny, nx)
    pts = [(0, 0), (nx - 1, 0), (0, ny - 1), (nx - 1, ny - 1), (nx // 2, ny // 2)]
    pts += [(int(rng.integers(0, nx)), int(rng.integers(0, ny))) for _ in range(12)]
    jmax, imax = np.unravel_index(np.nanargmax(vals), vals.shape)
    pts.append((int(imax), int(jmax)))
    samples = []
    for i, j in pts:
        s = {'i': i, 'j': j, 'value': None if math.isnan(vals[j, i]) else float(vals[j, i]),
             'lat': float(lats[j, i]), 'lon': float(lons[j, i])}
        if 'ugrd' in name and 0 < i < nx - 1:
            s['gridXBearing'] = bearing(lats[j, i - 1], lons[j, i - 1], lats[j, i + 1], lons[j, i + 1])
        samples.append(s)
    out[name] = {
        'shortName': g('shortName'), 'typeOfLevel': g('typeOfLevel'), 'stepRange': str(g('stepRange')),
        'packingType': g('packingType'), 'bitmapPresent': bool(bitmap),
        'nx': nx, 'ny': ny,
        'lat1': g('latitudeOfFirstGridPointInDegrees'), 'lon1': g('longitudeOfFirstGridPointInDegrees'),
        'lov': g('LoVInDegrees'), 'latin1': g('Latin1InDegrees'), 'latin2': g('Latin2InDegrees'),
        'dx': g('DxInMetres'), 'dy': g('DyInMetres'), 'radius': g('radius'),
        'resolutionAndComponentFlags': g('resolutionAndComponentFlags'),
        'min': float(np.nanmin(vals)), 'max': float(np.nanmax(vals)), 'mean': float(np.nanmean(vals)),
        'nanCount': int(np.isnan(vals).sum()),
        'samples': samples,
    }
    eccodes.codes_release(h)

with open(os.path.join(DIR, 'reference.json'), 'w') as f:
    json.dump(out, f, indent=1)
print(json.dumps({k: {kk: v[kk] for kk in ('shortName', 'packingType', 'bitmapPresent', 'min', 'max', 'nanCount')} for k, v in out.items()}, indent=1))
print({k: out['t12z-f00-tmp2m.grib2'][k] for k in ('lat1', 'lon1', 'lov', 'latin1', 'latin2', 'dx', 'dy', 'radius', 'resolutionAndComponentFlags')})
