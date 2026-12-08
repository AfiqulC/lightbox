// Synthetic teaching phantoms written as genuine DICOM files, so every
// feature (MPR, 3D, measurements, anonymisation) can be tried without patient data.
import { DataSet, DicomFile, parseDicom } from './dicom/parser';
import { T } from './dicom/dict';
import { setNum, setStr, writeDicom } from './dicom/writer';

type Obj = { c: [number, number, number]; r: [number, number, number]; hu: number; cyl?: boolean; shell?: number; zr?: [number, number]; tilt?: number };

let seed = 12345;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const uid = () => '2.25.' + Array.from({ length: 3 }, () => Math.floor(rnd() * 1e12).toString()).join('').slice(0, 36).replace(/^0+/, '1');

function paint(vol: Int16Array, nx: number, ny: number, nz: number, px: number, dz: number, objs: Obj[]) {
  const cx = (nx - 1) / 2, cy = (ny - 1) / 2, cz = (nz - 1) / 2;
  for (const o of objs) {
    const x0 = Math.max(0, Math.floor(cx + (o.c[0] - o.r[0]) / px)), x1 = Math.min(nx - 1, Math.ceil(cx + (o.c[0] + o.r[0]) / px));
    const y0 = Math.max(0, Math.floor(cy + (o.c[1] - o.r[1]) / px)), y1 = Math.min(ny - 1, Math.ceil(cy + (o.c[1] + o.r[1]) / px));
    const tl = Math.abs(o.tilt ?? 0) * o.r[1] * 1.2;
    const zlo = (o.cyl ? (o.zr ? o.zr[0] : -1e9) : o.c[2] - o.r[2]) - tl, zhi = (o.cyl ? (o.zr ? o.zr[1] : 1e9) : o.c[2] + o.r[2]) + tl;
    const z0 = Math.max(0, Math.floor(cz - zhi / dz)), z1 = Math.min(nz - 1, Math.ceil(cz - zlo / dz));
    for (let z = z0; z <= z1; z++) {
      const pz = (cz - z) * dz; // z index 0 = superior
      if (pz < zlo || pz > zhi) continue;
      const ez = o.cyl ? 0 : ((pz - o.c[2]) / o.r[2]) ** 2;
      if (ez > 1) continue;
      for (let y = y0; y <= y1; y++) {
        if (o.tilt) { const zz = pz - o.tilt * ((y - cy) * px - o.c[1]); if (zz < o.zr![0] || zz > o.zr![1]) continue; }
        const ey = (((y - cy) * px - o.c[1]) / o.r[1]) ** 2;
        if (ey + ez > 1) continue;
        const row = (z * ny + y) * nx;
        for (let x = x0; x <= x1; x++) {
          const e = (((x - cx) * px - o.c[0]) / o.r[0]) ** 2 + ey + ez;
          if (e > 1) continue;
          if (o.shell && e < (1 - o.shell) ** 2) continue;
          vol[row + x] = o.hu;
        }
      }
    }
  }
}

function headObjects(prior = false): Obj[] {
  const o: Obj[] = [
    { c: [0, 0, 0], r: [80, 100, 95], hu: 30 }, // scalp
    { c: [0, 0, 0], r: [76, 95, 90], hu: 1250 }, // outer table
    { c: [0, 0, 0], r: [73, 92, 87], hu: 650 }, // diploe
    { c: [0, 0, 0], r: [70, 89, 84], hu: 1150 }, // inner table
    { c: [0, 0, 0], r: [67, 86, 81], hu: 8 }, // CSF space
    { c: [0, 2, 2], r: [64, 83, 77], hu: 38 }, // grey matter
    { c: [0, 4, 6], r: [52, 70, 58], hu: 28 }, // white matter
    { c: [-11, -8, 12], r: [6, 26, 12], hu: 6 }, { c: [11, -8, 12], r: [6, 26, 12], hu: 6 }, // lateral ventricles
    { c: [-14, 20, 8], r: [7, 9, 14], hu: 6 }, { c: [14, 20, 8], r: [7, 9, 14], hu: 6 }, // occipital horns
    { c: [0, 2, -2], r: [2.5, 12, 8], hu: 6 }, // third ventricle
    { c: [-18, 0, 0], r: [8, 12, 10], hu: 42 }, { c: [18, 0, 0], r: [8, 12, 10], hu: 42 }, // basal ganglia
    { c: [0, 0, 18], r: [1.2, 60, 50], hu: 70 }, // falx
    { c: [0, 52, -40], r: [40, 26, 22], hu: 36 }, // cerebellum
    { c: [0, 28, -42], r: [12, 12, 30], hu: 34 }, // brainstem
    { c: [-35, -84, -42], r: [13, 13, 13], hu: 1150 }, { c: [35, -84, -42], r: [13, 13, 13], hu: 1150 }, // orbital rims
    { c: [-35, -84, -42], r: [11.5, 11.5, 11.5], hu: -80 }, { c: [35, -84, -42], r: [11.5, 11.5, 11.5], hu: -80 }, // orbital fat
    { c: [-35, -87, -42], r: [11, 11, 11], hu: 12 }, { c: [35, -87, -42], r: [11, 11, 11], hu: 12 }, // globes
    { c: [-35, -97, -42], r: [4, 2, 4], hu: 110 }, { c: [35, -97, -42], r: [4, 2, 4], hu: 110 }, // lenses
    { c: [0, -82, -5], r: [18, 8, 10], hu: -950 }, // frontal sinus
    { c: [-48, 30, -60], r: [10, 12, 9], hu: -700 }, { c: [48, 30, -60], r: [10, 12, 9], hu: -700 }, // mastoid air cells
    // pathology for teaching
    ...(prior ? [] : [
      { c: [34, 22, 28], r: [11, 13, 10], hu: 72 }, // intraparenchymal haemorrhage (left parietal), new since the prior
      { c: [34, 22, 28], r: [16, 18, 15], hu: 22, shell: 0.25 }, // oedema rim
    ] as Obj[]),
    prior ? { c: [-40, -38, 12], r: [10, 13, 11], hu: 24 } : { c: [-40, -38, 12], r: [14, 18, 16], hu: 16 }, // infarct (right frontal): evolving
    { c: [-8, 30, 30], r: [3, 3, 3], hu: 320 }, // calcification
  ];
  return o;
}

function torsoObjects(): Obj[] {
  const o: Obj[] = [
    { c: [0, 0, 0], r: [165, 115, 1], hu: -100, cyl: true }, // subcutaneous fat
    { c: [0, 5, 0], r: [152, 104, 1], hu: 45, cyl: true }, // muscle/soft tissue
  ];
  // ribs: elliptical shells at intervals
  for (let z = -50; z <= 125; z += 22) o.push({ c: [0, 4, 0], r: [146, 98, 1], hu: 700, cyl: true, shell: 0.06, zr: [z, z + 8], tilt: -0.35 });
  // clavicles
  o.push({ c: [-70, -60, 128], r: [60, 8, 7], hu: 800 }, { c: [70, -60, 128], r: [60, 8, 7], hu: 800 });
  o.push(
    { c: [0, 5, 0], r: [138, 92, 1], hu: 30, cyl: true, zr: [-130, 135] }, // inner soft tissue
    { c: [-72, 8, 45], r: [58, 78, 105], hu: -860 }, { c: [72, 8, 45], r: [56, 76, 100], hu: -860 }, // lungs (R is -x)
    { c: [18, -18, 20], r: [55, 48, 52], hu: 45 }, // heart
    { c: [22, -14, 16], r: [26, 24, 30], hu: 260 }, // LV contrast pool
    { c: [-8, -30, 30], r: [20, 18, 24], hu: 240 }, // RV
    { c: [20, 40, 0], r: [13, 13, 1], hu: 270, cyl: true, zr: [-130, 75] }, // descending aorta
    { c: [8, -6, 95], r: [15, 15, 20], hu: 270 }, // aortic arch region
    { c: [-12, 0, 0], r: [11, 11, 1], hu: 200, cyl: true, zr: [-130, 30] }, // IVC
    { c: [0, 72, 0], r: [21, 19, 1], hu: 900, cyl: true }, // vertebral cortex
    { c: [0, 72, 0], r: [18, 16, 1], hu: 300, cyl: true }, // vertebral body marrow
    { c: [0, 104, 0], r: [5, 14, 1], hu: 700, cyl: true }, // spinous process
    { c: [0, 96, 0], r: [8, 7, 1], hu: 25, cyl: true }, // spinal canal
    { c: [0, -95, 0], r: [16, 7, 1], hu: 700, cyl: true, zr: [-20, 120] }, // sternum
    { c: [-55, 0, -85], r: [88, 82, 55], hu: 62 }, // liver
    { c: [-70, 10, -80], r: [16, 16, 16], hu: 18 }, // liver cyst / lesion
    { c: [70, 30, -80], r: [30, 45, 40], hu: 50 }, // spleen
    { c: [40, -40, -95], r: [45, 35, 35], hu: -300 }, // stomach gas/fluid
    { c: [-88, 14, 70], r: [7, 7, 7], hu: 40 }, // lung nodule (right upper lobe)
  );
  // discs
  for (let z = -120; z <= 130; z += 30) o.push({ c: [0, 72, 0], r: [20, 18, 1], hu: 80, cyl: true, zr: [z, z + 5] });
  // pulmonary vessels
  for (let i = 0; i < 60; i++) {
    const side = i % 2 ? 1 : -1;
    const r = 3 + rnd() * 3;
    o.push({ c: [side * (40 + rnd() * 50), -30 + rnd() * 70, -20 + rnd() * 120], r: [r, r, r * (2 + rnd() * 3)], hu: 40 });
  }
  return o;
}

function base(ds: DataSet, s: { study: string; series: string; fr: string; name: string; id: string; desc: string; sdesc: string; num: number; mod: string; body: string; date: string }) {
  setStr(ds, T.SpecificCharacterSet, 'CS', 'ISO_IR 100');
  setStr(ds, T.StudyInstanceUID, 'UI', s.study); setStr(ds, T.SeriesInstanceUID, 'UI', s.series);
  setStr(ds, T.FrameOfReferenceUID, 'UI', s.fr);
  setStr(ds, T.PatientName, 'PN', s.name); setStr(ds, T.PatientID, 'LO', s.id);
  setStr(ds, T.PatientBirthDate, 'DA', '19700101'); setStr(ds, T.PatientSex, 'CS', 'O'); setStr(ds, T.PatientAge, 'AS', '055Y');
  setStr(ds, T.StudyDate, 'DA', s.date); setStr(ds, T.StudyTime, 'TM', '093000'); setStr(ds, T.SeriesDate, 'DA', s.date);
  setStr(ds, T.StudyDescription, 'LO', s.desc); setStr(ds, T.SeriesDescription, 'LO', s.sdesc);
  setStr(ds, T.AccessionNumber, 'SH', 'DEMO' + s.num); setStr(ds, T.StudyID, 'SH', '1');
  setStr(ds, T.SeriesNumber, 'IS', String(s.num)); setStr(ds, T.Modality, 'CS', s.mod);
  setStr(ds, T.Manufacturer, 'LO', 'Lightbox Phantom'); setStr(ds, T.InstitutionName, 'LO', 'Lightbox Teaching');
  setStr(ds, T.ReferringPhysicianName, 'PN', 'TEACHING^DEMO');
  setStr(ds, T.BodyPartExamined, 'CS', s.body);
}

async function ctSeries(objs: Obj[], nx: number, nz: number, px: number, dz: number, meta: Parameters<typeof base>[1], wc: number, ww: number, noise: number, yieldFn: () => Promise<void>): Promise<DicomFile[]> {
  const ny = nx;
  const vol = new Int16Array(nx * ny * nz).fill(-1000);
  paint(vol, nx, ny, nz, px, dz, objs);
  const out: DicomFile[] = [];
  const fov = nx * px;
  for (let z = 0; z < nz; z++) {
    const ds = new DataSet();
    base(ds, meta);
    setStr(ds, T.SOPClassUID, 'UI', '1.2.840.10008.5.1.4.1.1.2');
    setStr(ds, T.SOPInstanceUID, 'UI', uid());
    setStr(ds, T.ImageType, 'CS', 'DERIVED\\SECONDARY\\AXIAL');
    setStr(ds, T.InstanceNumber, 'IS', String(z + 1));
    const zpos = ((nz - 1) / 2 - z) * dz;
    setStr(ds, T.ImagePositionPatient, 'DS', `${(-fov / 2 + px / 2).toFixed(3)}\\${(-fov / 2 + px / 2).toFixed(3)}\\${zpos.toFixed(3)}`);
    setStr(ds, T.ImageOrientationPatient, 'DS', '1\\0\\0\\0\\1\\0');
    setStr(ds, T.SliceLocation, 'DS', zpos.toFixed(3));
    setStr(ds, T.SliceThickness, 'DS', String(dz)); setStr(ds, T.KVP, 'DS', '120');
    setStr(ds, T.PixelSpacing, 'DS', `${px}\\${px}`);
    setNum(ds, T.SamplesPerPixel, 'US', [1]); setStr(ds, T.PhotometricInterpretation, 'CS', 'MONOCHROME2');
    setNum(ds, T.Rows, 'US', [ny]); setNum(ds, T.Columns, 'US', [nx]);
    setNum(ds, T.BitsAllocated, 'US', [16]); setNum(ds, T.BitsStored, 'US', [12]); setNum(ds, T.HighBit, 'US', [11]); setNum(ds, T.PixelRepresentation, 'US', [0]);
    setStr(ds, T.WindowCenter, 'DS', String(wc)); setStr(ds, T.WindowWidth, 'DS', String(ww));
    setStr(ds, T.RescaleIntercept, 'DS', '-1024'); setStr(ds, T.RescaleSlope, 'DS', '1'); setStr(ds, T.RescaleType, 'LO', 'HU');
    const pix = new Uint16Array(nx * ny);
    const off = z * nx * ny;
    // partial-volume blur (3x3 in plane, light mix with neighbouring slices)
    const sm = new Float32Array(nx * ny);
    for (let yy = 0; yy < ny; yy++) for (let xx = 0; xx < nx; xx++) {
      let acc = 0, w = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = xx + dx, Y = yy + dy; if (X < 0 || Y < 0 || X >= nx || Y >= ny) continue;
        const k = dx === 0 && dy === 0 ? 4 : dx === 0 || dy === 0 ? 2 : 1;
        acc += vol[off + Y * nx + X] * k; w += k;
      }
      let v = acc / w;
      const up = z > 0 ? vol[off - nx * ny + yy * nx + xx] : v, dn = z < nz - 1 ? vol[off + nx * ny + yy * nx + xx] : v;
      sm[yy * nx + xx] = v * 0.7 + (up + dn) * 0.15;
    }
    for (let i = 0; i < pix.length; i++) {
      const hu = sm[i];
      const n = hu > -900 ? (rnd() + rnd() + rnd() - 1.5) * noise : (rnd() - 0.5) * 4;
      pix[i] = Math.max(0, Math.min(4095, Math.round(hu + 1024 + n)));
    }
    ds.set({ tag: T.PixelData, vr: 'OW', bytes: new Uint8Array(pix.buffer) });
    out.push(parseDicom(writeDicom(ds, '1.2.840.10008.1.2.1'), `demo-${meta.num}-${z + 1}.dcm`));
    if (z % 6 === 0) await yieldFn();
  }
  (out as any).volume = vol;
  return out;
}

export async function makeDemo(progress: (f: number, label: string) => void): Promise<DicomFile[]> {
  seed = 12345;
  const today = new Date();
  const date = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`;
  const y = () => new Promise<void>((r) => setTimeout(r));
  const files: DicomFile[] = [];
  progress(0.02, 'Building head phantom');
  const head = { study: uid(), series: uid(), fr: uid(), name: 'DEMO^HEAD PHANTOM', id: 'DEMO-001', desc: 'CT Head (teaching phantom)', sdesc: 'Axial 1.25 mm', num: 2, mod: 'CT', body: 'HEAD', date };
  let i = 0;
  files.push(...await ctSeries(headObjects(), 256, 150, 0.9, 1.25, head, 40, 80, 5, async () => { progress(0.02 + 0.45 * (++i / 25), 'Building head phantom'); await y(); }));
  // an earlier, thicker-slice head CT of the same patient, for comparison
  const d0 = new Date(today.getTime() - 92 * 864e5);
  const pdate = `${d0.getFullYear()}${String(d0.getMonth() + 1).padStart(2, '0')}${String(d0.getDate()).padStart(2, '0')}`;
  const prior = { ...head, study: uid(), series: uid(), fr: uid(), desc: 'CT Head (teaching phantom, prior)', sdesc: 'Axial 5 mm', num: 2, date: pdate };
  files.push(...await ctSeries(headObjects(true), 256, 38, 0.9, 5, prior, 40, 80, 4, async () => { await y(); }));
  progress(0.5, 'Building chest phantom');
  const chest = { study: uid(), series: uid(), fr: uid(), name: 'DEMO^CHEST PHANTOM', id: 'DEMO-002', desc: 'CT Chest/Abdomen (teaching phantom)', sdesc: 'Axial 2.5 mm contrast', num: 3, mod: 'CT', body: 'CHEST', date };
  i = 0;
  const torso = await ctSeries(torsoObjects(), 320, 110, 1.1, 2.5, chest, 40, 400, 8, async () => { progress(0.5 + 0.4 * (++i / 19), 'Building chest phantom'); await y(); });
  files.push(...torso);
  progress(0.92, 'Simulating chest X-ray');
  files.push(drr((torso as any).volume, 320, 110, 1.1, 2.5, { ...chest, series: uid(), sdesc: 'Chest PA (simulated)', num: 1, mod: 'DX', fr: uid() }));
  progress(1, 'Done');
  return files;
}

/** Digitally reconstructed radiograph by projecting the torso volume front-to-back. */
function drr(vol: Int16Array, n: number, nz: number, px: number, dz: number, meta: Parameters<typeof base>[1]): DicomFile {
  const W = n, H = Math.round(((nz - 1) * dz) / px);
  const L = new Float32Array(W * H);
  let lo = Infinity, hi = -Infinity;
  for (let r = 0; r < H; r++) {
    const fz = (r * px) / dz, z0 = Math.min(nz - 1, Math.floor(fz)), z1 = Math.min(nz - 1, z0 + 1), t = fz - z0;
    for (let x = 0; x < W; x++) {
      let s = 0;
      for (let y = 0; y < n; y++) {
        const a = vol[(z0 * n + y) * n + x], b = vol[(z1 * n + y) * n + x];
        const hu = a + (b - a) * t;
        s += hu > -1000 ? (hu + 1000) / 1000 * (hu > 200 ? 1 + (hu - 200) / 700 : 1) : 0;
      }
      const v = s * px;
      L[r * W + (W - 1 - x)] = v; // PA view: patient right on viewer's left
      if (v < lo) lo = v; if (v > hi) hi = v;
    }
  }
  const img = new Uint16Array(W * H);
  for (let i = 0; i < img.length; i++) img[i] = Math.round(((L[i] - lo) / (hi - lo || 1)) * 4000 + 40 + (rnd() - 0.5) * 30);
  const ds = new DataSet();
  base(ds, meta);
  setStr(ds, T.SOPClassUID, 'UI', '1.2.840.10008.5.1.4.1.1.1.1');
  setStr(ds, T.SOPInstanceUID, 'UI', uid());
  setStr(ds, T.InstanceNumber, 'IS', '1');
  setStr(ds, 0x00200020, 'CS', 'L\\F');
  setStr(ds, T.ImagerPixelSpacing, 'DS', `${px}\\${px}`);
  setStr(ds, T.PixelSpacing, 'DS', `${px}\\${px}`);
  setNum(ds, T.SamplesPerPixel, 'US', [1]); setStr(ds, T.PhotometricInterpretation, 'CS', 'MONOCHROME2');
  setNum(ds, T.Rows, 'US', [H]); setNum(ds, T.Columns, 'US', [W]);
  setNum(ds, T.BitsAllocated, 'US', [16]); setNum(ds, T.BitsStored, 'US', [12]); setNum(ds, T.HighBit, 'US', [11]); setNum(ds, T.PixelRepresentation, 'US', [0]);
  setStr(ds, T.WindowCenter, 'DS', '2300'); setStr(ds, T.WindowWidth, 'DS', '3000');
  ds.set({ tag: T.PixelData, vr: 'OW', bytes: new Uint8Array(img.buffer) });
  return parseDicom(writeDicom(ds, '1.2.840.10008.1.2.1'), 'demo-cxr.dcm');
}
