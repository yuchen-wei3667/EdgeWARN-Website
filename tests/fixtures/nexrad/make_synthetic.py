"""Builds synthetic.ar2v: a tiny AR2V0006 volume with paired S/D cuts, a SAILS repeat, 16-bit ZDR/PHI and a short-range D reflectivity.
Also builds synthetic-low09.ar2v: the same shape with 0.9 degrees as the lowest elevation and a paired 1.3 degree cut after it
(the alert card's low-sweep test, tests/automation-alert-nexrad-sweep.test.mjs).
Run: python3 make_synthetic.py  (writes next to this file). Code formula must match tests/nexrad-decoder.test.mjs."""
import bz2, struct, os

RADIALS = 36
# (nominal angle, waveform) - cut numbers are 1-based positions
CUTS = [(0.5, 1), (0.5, 2), (1.5, 4), (0.5, 1), (0.5, 2), (2.5, 4)]
# measured angles differ from nominal on purpose
MEASURED = [0.61, 0.48, 1.52, 0.60, 0.47, 2.51]
CUTS_LOW09 = [(0.9, 1), (0.9, 2), (1.3, 1), (1.3, 2), (1.8, 4), (2.5, 4)]
MEASURED_LOW09 = [0.91, 0.88, 1.31, 1.29, 1.8, 2.51]
# name -> (gates, wordsize, scale, offset)
S_MOMENTS = [('REF', 40, 8, 2.0, 66.0), ('ZDR', 20, 16, 16.0, 128.0), ('PHI', 20, 16, 2.0, 2.0), ('RHO', 20, 8, 300.0, -60.5), ('CFP', 40, 8, 1.0, 8.0)]
D_MOMENTS = [('REF', 20, 8, 2.0, 66.0), ('VEL', 20, 8, 2.0, 129.0), ('SW', 20, 8, 2.0, 129.0)]
B_MOMENTS = [('REF', 16, 8, 2.0, 66.0), ('VEL', 16, 8, 2.0, 129.0), ('SW', 16, 8, 2.0, 129.0), ('ZDR', 16, 16, 16.0, 128.0), ('PHI', 16, 16, 2.0, 2.0), ('RHO', 16, 8, 300.0, -60.5)]

def code(cut, row, gate):
    return (cut * 7 + row * 3 + gate) % 250 + 2

def message5(cuts):
    body = bytearray(2432 - 28)
    struct.pack_into('>HHHH', body, 0, 0x011f, 2, 212, len(cuts))
    for i, (ang, wf) in enumerate(cuts):
        p = 22 + 46 * i
        struct.pack_into('>H', body, p, round(ang / 360 * 65536))
        body[p + 3] = wf
    head = bytearray(28)
    head[15] = 5
    struct.pack_into('>H', head, 12, 1208)
    return bytes(head + body)

def message31(cut, row, status, moments, measured):
    blocks = []
    for name, gates, ws, scale, offset in moments:
        b = bytearray(28)
        b[0] = ord('D'); b[1:4] = name.ljust(3).encode()
        struct.pack_into('>H', b, 8, gates)
        struct.pack_into('>hh', b, 10, 2125, 250)
        b[19] = ws
        struct.pack_into('>ff', b, 20, scale, offset)
        data = bytearray()
        for g in range(gates):
            c = code(cut, row, g)
            data += struct.pack('>H', c) if ws == 16 else bytes([c])
        blocks.append(bytes(b + data))
    count = len(blocks)
    base = 32 + 4 * count
    a = bytearray(base)
    a[0:4] = b'KTLX'
    struct.pack_into('>IHH', a, 4, 1000 * (cut * 10 + row), 20000, row + 1)
    struct.pack_into('>f', a, 12, row * 10.0 + 0.5)
    a[21] = status
    a[22] = cut
    struct.pack_into('>f', a, 24, measured[cut - 1])
    struct.pack_into('>H', a, 30, count)
    p = base
    for i, blk in enumerate(blocks):
        struct.pack_into('>I', a, 32 + 4 * i, p); p += len(blk)
    a += b''.join(blocks)
    head = bytearray(28)
    head[15] = 31
    total = len(a) + 28
    if total % 2: a += b'\0'; total += 1
    struct.pack_into('>H', head, 12, (total - 12) // 2)
    struct.pack_into('>H', head, 24, 1)
    return bytes(head + a)

def record(payload):
    c = bz2.compress(payload)
    return struct.pack('>i', len(c)) + c

def build(cuts, measured, name):
    out = bytearray(b'AR2V0006.001' + b'\0' * 8 + b'KTLX')
    out += record(message5(cuts))
    for cut, (ang, wf) in enumerate(cuts, start=1):
        moments = S_MOMENTS if wf == 1 else D_MOMENTS if wf in (2, 3, 5) else B_MOMENTS
        msgs = b''
        for row in range(RADIALS):
            status = 3 if (cut == 1 and row == 0) else 0 if row == 0 else (4 if cut == len(cuts) and row == RADIALS - 1 else 2 if row == RADIALS - 1 else 1)
            msgs += message31(cut, row, status, moments, measured)
        out += record(msgs)
    open(os.path.join(os.path.dirname(os.path.abspath(__file__)), name), 'wb').write(out)
    print(name, len(out))

build(CUTS, MEASURED, 'synthetic.ar2v')
build(CUTS_LOW09, MEASURED_LOW09, 'synthetic-low09.ar2v')
