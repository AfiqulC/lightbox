// Study / series / image model built from parsed files.
import { DataSet, DicomFile, parseDicom } from './dicom/parser';
import { T } from './dicom/dict';
import { decodeFrame, Frame, pixelInfo } from './dicom/pixels';
import { V3, cross, dot, norm, sub } from './math';

export interface Instance {
  file: DicomFile;
  ds: DataSet;
  sop: string;
  sopClass: string;
  number: number;
  frames: number;
  source?: File | null; // original file, for re-export
}

export interface Geometry {
  origin: V3; // patient position of centre of pixel (0,0)
  row: V3; // direction of increasing column index
  col: V3; // direction of increasing row index
  spacing: [number, number]; // [between columns (x), between rows (y)]
  normal: V3;
}

export interface Image {
  id: string;
  inst: Instance;
  frame: number;
  rows: number;
  cols: number;
  geo?: Geometry;
  spacing?: [number, number];
  spacingIsCalibrated: boolean;
  slope: number;
  intercept: number;
  wc?: number;
  ww?: number;
  thickness?: number;
  location?: number;
  color: boolean;
  mono1: boolean;
  units?: string; // 'HU', 'SUV'…
}

export interface Series {
  uid: string;
  study: Study;
  number: number;
  desc: string;
  modality: string;
  instances: Instance[];
  images: Image[];
  kind: 'image' | 'sr' | 'pdf' | 'seg' | 'other';
  frameOfRef: string;
  thumb?: string;
}

export interface Study {
  uid: string;
  patientName: string;
  patientId: string;
  birthDate: string;
  sex: string;
  age: string;
  date: string;
  time: string;
  desc: string;
  accession: string;
  series: Series[];
  demo?: boolean;
}

export class Library {
  studies: Study[] = [];
  private sops = new Set<string>();
  onchange: () => void = () => {};

  addFile(f: DicomFile, source: File | null = null): 'added' | 'duplicate' | 'skipped' {
    const ds = f.ds;
    const sop = ds.str(T.SOPInstanceUID) || f.meta.str(T.MediaStorageSOPInstanceUID) || `${f.name}-${Math.random()}`;
    if (this.sops.has(sop)) return 'duplicate';
    // DICOMDIR is an index, not an object to view
    if (f.meta.str(T.MediaStorageSOPClassUID) === '1.2.840.10008.1.3.10') return 'skipped';
    this.sops.add(sop);
    const studyUid = ds.str(T.StudyInstanceUID) || 'unknown-study';
    let study = this.studies.find((s) => s.uid === studyUid);
    if (!study) {
      study = {
        uid: studyUid, patientName: fmtPN(ds.str(T.PatientName)), patientId: ds.str(T.PatientID),
        birthDate: ds.str(T.PatientBirthDate), sex: ds.str(T.PatientSex), age: ds.str(T.PatientAge),
        date: ds.str(T.StudyDate), time: ds.str(T.StudyTime), desc: ds.str(T.StudyDescription),
        accession: ds.str(T.AccessionNumber), series: [],
      };
      this.studies.push(study);
    }
    const seriesUid = ds.str(T.SeriesInstanceUID) || 'unknown-series';
    let series = study.series.find((s) => s.uid === seriesUid);
    if (!series) {
      const sopClass = ds.str(T.SOPClassUID);
      series = {
        uid: seriesUid, study, number: ds.num(T.SeriesNumber, 0), desc: ds.str(T.SeriesDescription),
        modality: ds.str(T.Modality) || '?', instances: [], images: [], frameOfRef: ds.str(T.FrameOfReferenceUID),
        kind: ds.str(T.Modality) === 'SEG' || sopClass === '1.2.840.10008.5.1.4.1.1.66.4' ? 'seg' : ds.has(T.PixelData) || ds.has(T.FloatPixelData) ? 'image' : sopClass.startsWith('1.2.840.10008.5.1.4.1.1.88') ? 'sr' : ds.has(T.EncapsulatedDocument) ? 'pdf' : 'other',
      };
      study.series.push(series);
      study.series.sort((a, b) => a.number - b.number);
    }
    const inst: Instance = {
      file: f, ds, sop, sopClass: ds.str(T.SOPClassUID), number: ds.num(T.InstanceNumber, 0),
      frames: Math.max(1, ds.num(T.NumberOfFrames, 1)), source,
    };
    series.instances.push(inst);
    if (series.kind === 'image') {
      for (let i = 0; i < inst.frames; i++) series.images.push(makeImage(inst, i));
      sortImages(series);
    }
    return 'added';
  }

  removeStudy(uid: string) {
    const s = this.studies.find((x) => x.uid === uid);
    if (!s) return;
    for (const se of s.series) for (const i of se.instances) this.sops.delete(i.sop);
    this.studies = this.studies.filter((x) => x !== s);
  }

  get allSeries() { return this.studies.flatMap((s) => s.series); }
}

export function fmtPN(pn: string) {
  if (!pn) return '';
  const [fam, giv, mid, pre, suf] = pn.split('=')[0].split('^');
  return [pre, giv, mid, fam && fam.toUpperCase(), suf].filter(Boolean).join(' ').trim();
}

function frameGroup(ds: DataSet, frame: number, seqTag: number): DataSet | undefined {
  const per = ds.seq(T.PerFrameFunctionalGroups)[frame];
  const fromPer = per?.seq(seqTag)[0];
  if (fromPer) return fromPer;
  return ds.seq(T.SharedFunctionalGroups)[0]?.seq(seqTag)[0];
}

export function makeImage(inst: Instance, frame: number): Image {
  const ds = inst.ds;
  const info = pixelInfo(ds);
  let ipp = ds.nums(T.ImagePositionPatient);
  let iop = ds.nums(T.ImageOrientationPatient);
  let ps = ds.nums(T.PixelSpacing);
  let thick = ds.num(T.SliceThickness);
  let slope = ds.num(T.RescaleSlope, 1), intercept = ds.num(T.RescaleIntercept, 0);
  let wc = ds.num(T.WindowCenter), ww = ds.num(T.WindowWidth);
  if (ds.has(T.PerFrameFunctionalGroups) || ds.has(T.SharedFunctionalGroups)) {
    const pp = frameGroup(ds, frame, T.PlanePositionSequence);
    if (pp) ipp = pp.nums(T.ImagePositionPatient);
    const po = frameGroup(ds, frame, T.PlaneOrientationSequence);
    if (po) iop = po.nums(T.ImageOrientationPatient);
    const pm = frameGroup(ds, frame, T.PixelMeasuresSequence);
    if (pm) { ps = pm.nums(T.PixelSpacing); if (pm.has(T.SliceThickness)) thick = pm.num(T.SliceThickness); }
    const pv = frameGroup(ds, frame, T.PixelValueTransformationSequence);
    if (pv) { slope = pv.num(T.RescaleSlope, 1); intercept = pv.num(T.RescaleIntercept, 0); }
    const voi = frameGroup(ds, frame, T.FrameVOILUTSequence);
    if (voi) { wc = voi.num(T.WindowCenter); ww = voi.num(T.WindowWidth); }
  }
  let calibrated = ps.length >= 2;
  if (!calibrated) {
    const ips = ds.nums(T.ImagerPixelSpacing);
    if (ips.length >= 2) ps = ips;
  }
  if (!calibrated) {
    // ultrasound: calibration lives in the Sequence of Ultrasound Regions (physical units 3 = cm)
    let best = 0;
    for (const r of ds.seq(0x00186011)) {
      if (r.num(0x00186012, 1) !== 1 || r.num(0x00186024) !== 3 || r.num(0x00186026) !== 3) continue;
      const dx = r.num(0x0018602c), dy = r.num(0x0018602e);
      const area = Math.abs((r.num(0x0018601c) - r.num(0x00186018)) * (r.num(0x0018601e) - r.num(0x0018601a)));
      if (dx > 0 && dy > 0 && area > best) { best = area; ps = [dy * 10, dx * 10]; calibrated = true; }
    }
  }
  if (!isFinite(slope) || slope === 0) slope = 1;
  if (!isFinite(intercept)) intercept = 0;
  const spacing: [number, number] | undefined = ps.length >= 2 ? [ps[1], ps[0]] : undefined;
  let units: string | undefined = ds.str(T.Modality) === 'CT' ? 'HU' : undefined;
  const suv = suvFactor(ds);
  if (suv) {
    slope *= suv; intercept *= suv; units = 'SUV';
    if (isFinite(wc) && isFinite(ww)) { wc *= suv; ww *= suv; }
    if (!(ww > 0) || !isFinite(ww) || ww > 50) { ww = 7; wc = 3.5; }
  }
  let geo: Geometry | undefined;
  if (ipp.length === 3 && iop.length === 6 && spacing) {
    const row: V3 = norm([iop[0], iop[1], iop[2]]);
    const col: V3 = norm([iop[3], iop[4], iop[5]]);
    geo = { origin: [ipp[0], ipp[1], ipp[2]], row, col, spacing, normal: norm(cross(row, col)) };
  }
  // For multiframe without per-frame positions (e.g. US cine), keep no geometry beyond spacing
  return {
    id: `${inst.sop}#${frame}`, inst, frame, rows: info.rows, cols: info.cols, geo, spacing,
    spacingIsCalibrated: calibrated, slope, intercept,
    wc: isFinite(wc) ? wc : undefined, ww: isFinite(ww) && ww > 0 ? ww : undefined,
    thickness: isFinite(thick) ? thick : undefined,
    location: ds.has(T.SliceLocation) ? ds.num(T.SliceLocation) : undefined,
    color: info.spp > 1 || info.photometric === 'PALETTE COLOR', mono1: info.photometric === 'MONOCHROME1', units,
  };
}

const secs = (t: string) => { const m = /^(\d{2})(\d{2})?(\d{2})?(\.\d+)?/.exec(t.trim()); return m ? +m[1] * 3600 + +(m[2] ?? 0) * 60 + +(m[3] ?? 0) + +(m[4] ?? 0) : NaN; };
/** Body-weight SUV factor for PET in Bq/ml, or 0 when the header lacks what is needed. */
export function suvFactor(ds: DataSet): number {
  if (ds.str(T.Modality) !== 'PT' || ds.str(0x00541001).toUpperCase() !== 'BQML') return 0;
  const kg = ds.num(0x00101030);
  const rp = ds.seq(0x00540016)[0];
  if (!rp || !(kg > 0)) return 0;
  const dose = rp.num(0x00181074), half = rp.num(0x00181075);
  if (!(dose > 0) || !(half > 0)) return 0;
  let decayed = dose;
  const dc = ds.str(0x00541102).toUpperCase();
  if (dc === 'START' || dc === '') {
    const t0 = secs(rp.str(0x00181078).slice(8) || rp.str(0x00181072)), t1 = secs(ds.str(0x00080031) || ds.str(0x00080032));
    if (isFinite(t0) && isFinite(t1)) { let dt = t1 - t0; if (dt < 0) dt += 86400; decayed = dose * Math.pow(2, -dt / half); }
  }
  const f = (kg * 1000) / decayed;
  return isFinite(f) && f > 0 ? f : 0;
}

export function sortImages(s: Series) {
  const imgs = s.images;
  const g0 = imgs[0]?.geo;
  const sameOrient = g0 && imgs.every((i) => i.geo && Math.abs(dot(i.geo.normal, g0.normal)) > 0.99);
  if (sameOrient && imgs.length > 1) {
    imgs.sort((a, b) => dot(a.geo!.origin, g0!.normal) - dot(b.geo!.origin, g0!.normal) || a.inst.number - b.inst.number || a.frame - b.frame);
    // Radiology convention: head first (superior at top of stack) for axial
    if (Math.abs(g0!.normal[2]) > 0.7 && imgs[0].geo!.origin[2] < imgs[imgs.length - 1].geo!.origin[2]) imgs.reverse();
  } else {
    imgs.sort((a, b) => a.inst.number - b.inst.number || a.frame - b.frame);
  }
}

// ---------- frame cache ----------
const cache = new Map<string, Promise<Frame>>();
const order: string[] = [];
let cachedBytes = 0;
const sizes = new Map<string, number>();
const MAX_CACHE = 1.5e9;

export function getFrame(img: Image): Promise<Frame> {
  let p = cache.get(img.id);
  if (p) return p;
  p = decodeFrame(img.inst.ds, img.inst.file.ts, img.frame);
  cache.set(img.id, p);
  order.push(img.id);
  p.then((f) => {
    const n = f.data.byteLength; sizes.set(img.id, n); cachedBytes += n;
    cacheEvents.version++; cacheEvents.notify();
    while (cachedBytes > MAX_CACHE && order.length > 1) {
      const k = order.shift()!; cache.delete(k); cachedBytes -= sizes.get(k) ?? 0; sizes.delete(k);
    }
  }, () => { cache.delete(img.id); });
  return p;
}
/** True when the frame is decoded and in memory. */
export const isDecoded = (id: string) => sizes.has(id);
export const cacheEvents = { version: 0, notify: () => {} };
export function dropFromCache(prefix: string) {
  for (const k of [...cache.keys()]) if (k.startsWith(prefix)) { cache.delete(k); cachedBytes -= sizes.get(k) ?? 0; sizes.delete(k); }
}

export async function readFileBytes(file: Blob): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer());
}

export function tryParse(bytes: Uint8Array, name: string): DicomFile | null {
  try { return parseDicom(bytes, name); } catch { return null; }
}

export const sliceSub = sub;
