"""Regenerate abi-mini.nc: a tiny file laid out like a GOES-R ABI L1b product.

    python make-abi-fixture.py   (needs netCDF4-python + numpy; only for regenerating the fixture)

Written through libnetcdf, as NOAA's files are, so it exercises the same HDF5 structures: superblock
v2, dense link/attribute storage (fractal heap + v2 B-tree), row-strip chunks indexed by a v1
B-tree, and shuffle + deflate. Codes follow CODE() so the test can check them without a reader.
"""
import os
import netCDF4
import numpy as np

H, W, CHUNK_ROWS = 60, 90, 13
FILL = 4095

def code(r, c):
    return (r * 37 + c * 11) % 4095

path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'abi-mini.nc')
ds = netCDF4.Dataset(path, 'w', format='NETCDF4')
ds.createDimension('y', H)
ds.createDimension('x', W)
ds.title = 'ABI L1b Radiances (test fixture)'

t = ds.createVariable('t', 'f8')
t.units = 'seconds since 2000-01-01 12:00:00'
t[...] = 844992157.5  # 2026-10-11T12:02:37.5Z

for name, scale, offset, n in (('y', -5.6e-05, 0.128212, H), ('x', 5.6e-05, -0.101332, W)):
    v = ds.createVariable(name, 'i2', (name,))
    v.scale_factor = np.float32(scale)
    v.add_offset = np.float32(offset)
    v.units = 'rad'
    v[...] = np.arange(n, dtype=np.int16) * np.float32(scale) + np.float32(offset)  # stored as 0..n-1

proj = ds.createVariable('goes_imager_projection', 'i4')
proj.long_name = 'GOES-R ABI fixed grid projection'
proj.grid_mapping_name = 'geostationary'
proj.perspective_point_height = 35786023.0
proj.semi_major_axis = 6378137.0
proj.semi_minor_axis = 6356752.31414
proj.longitude_of_projection_origin = -75.0
proj.sweep_angle_axis = 'x'

rad = ds.createVariable('Rad', 'i2', ('y', 'x'), zlib=True, complevel=5, shuffle=True,
                        chunksizes=(CHUNK_ROWS, W), fill_value=np.int16(FILL))
rad.set_auto_maskandscale(False)
rad.scale_factor = np.float32(0.15859237)
rad.add_offset = np.float32(-20.289911)
rad._Unsigned = 'true'
rad.units = 'W m-2 sr-1 um-1'
rad.valid_range = np.array([0, 4094], dtype=np.int16)
rad.long_name = 'ABI L1b Radiances'
rad.grid_mapping = 'goes_imager_projection'
rad.coordinates = 't y x'
rad.cell_methods = 't: point area: point'
rows, cols = np.mgrid[0:H, 0:W]
data = code(rows, cols).astype(np.int16)
data[0, 0] = FILL
data[H - 1, W - 1] = FILL
rad[:, :] = data

dqf = ds.createVariable('DQF', 'i1', ('y', 'x'), zlib=True, complevel=5, shuffle=True,
                        chunksizes=(2 * CHUNK_ROWS, W), fill_value=np.int8(-1))
dqf.set_auto_maskandscale(False)
dqf[:, :] = ((rows + cols) % 5).astype(np.int8)

# Real files carry ~45 variables, which pushes the root group into dense link storage.
for i in range(40):
    ds.createVariable(f'aux_{i:02d}', 'f4')[...] = i

ds.close()
print(path, os.path.getsize(path), 'bytes')
