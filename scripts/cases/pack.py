"""pack.py out.zip spec.json : lossless JPEG-LS re-encode, private tags removed, optional slice subset."""
import sys, json, glob, zipfile, io, numpy as np, pydicom, jpeg_ls
from pydicom.encaps import encapsulate
from pydicom.uid import JPEGLSLossless
out, spec = sys.argv[1], json.load(open(sys.argv[2]))
zf = zipfile.ZipFile(out, 'w', zipfile.ZIP_STORED)
report = []
for k, s in enumerate(spec):
    fs = glob.glob(s['dir'] + '/*.dcm')
    ds = [pydicom.dcmread(f) for f in fs]
    if all('ImagePositionPatient' in d for d in ds):
        ds.sort(key=lambda d: float(d.ImagePositionPatient[2]))
        if 'z' in s: ds = [d for d in ds if s['z'][0] <= float(d.ImagePositionPatient[2]) <= s['z'][1]]
    else:
        ds.sort(key=lambda d: int(d.get('InstanceNumber', 0)))
    ds = ds[::s.get('step', 1)]
    for n, d in enumerate(ds):
        d.remove_private_tags()
        for t in s.get('drop', []): 
            if t in d: delattr(d, t)
        for t, v in s.get('set', {}).items(): setattr(d, t, v)
        a = d.pixel_array
        if s.get('half'):
            a = a[: a.shape[0] // 2 * 2, : a.shape[1] // 2 * 2].astype(np.float32)
            a = ((a[0::2, 0::2] + a[1::2, 0::2] + a[0::2, 1::2] + a[1::2, 1::2]) / 4 + 0.5).astype(d.pixel_array.dtype)
            d.Rows, d.Columns = a.shape
            for t in ('ImagerPixelSpacing', 'PixelSpacing'):
                if t in d: setattr(d, t, [float(x) * 2 for x in d[t].value])
        if d.get('SamplesPerPixel', 1) != 1: raise SystemExit('colour not handled')
        if a.dtype.kind == 'i' or a.min() < 0:
            off = int(-a.min()) if a.min() < 0 else 0
            a = (a.astype(np.int32) + off).astype(np.uint16)
            slope = float(d.get('RescaleSlope', 1)); d.RescaleIntercept = float(d.get('RescaleIntercept', 0)) - off * slope
            d.PixelRepresentation = 0
            for t in ('SmallestImagePixelValue', 'LargestImagePixelValue', 'PixelPaddingValue', 'PixelPaddingRangeLimit'):
                if t in d: delattr(d, t)
        a = a.astype(np.uint16) if d.BitsAllocated == 16 else a.astype(np.uint8)
        bits = max(2, int(a.max()).bit_length())
        if d.BitsAllocated == 16: d.BitsStored = max(bits, 8 if bits <= 8 else bits); d.HighBit = d.BitsStored - 1
        enc = bytes(jpeg_ls.encode(a))
        assert np.array_equal(jpeg_ls.decode(np.frombuffer(enc, np.uint8)), a)
        d.PixelData = encapsulate([enc]); d['PixelData'].VR = 'OB'; d['PixelData'].is_undefined_length = True
        d.file_meta.TransferSyntaxUID = JPEGLSLossless
        b = io.BytesIO(); d.save_as(b, enforce_file_format=True)
        zf.writestr(f"{s.get('name', 's%d' % k)}/{n + 1:04d}.dcm", b.getvalue())
    report.append((s.get('name'), len(ds), ds[0].Modality, ds[0].get('SeriesDescription')))
zf.close()
import os
print(out, round(os.path.getsize(out) / 1e6, 1), 'MB', report)
