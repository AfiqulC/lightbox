// DICOM Segmentation (SEG) objects: expert or AI outlines of organs and lesions, drawn over the images
// they belong to. Frames are placed in patient space, so cropped or partial segmentations line up too.
import { Series } from './model';
import { T } from './dicom/dict';
import { decodeFrame } from './dicom/pixels';
import { DataSet } from './dicom/parser';
import { V3, cross, dot, norm, sub } from './math';

export interface SegFrame {
  seg: number; origin: V3; row: V3; col: V3; sp: [number, number]; rows: number; cols: number;
  mask: Uint8Array; canvas?: HTMLCanvasElement; canvasKey?: string;
}
export interface Segment { num: number; label: string; color: [number, number, number]; visible: boolean; ml: number; frames: SegFrame[] }
export interface Segmentation {
  uid: string; series: Series; frameOfRef: string; refSeries: Set<string>;
  label: string; segments: Segment[]; normal: V3; thickness: number;
}

/** Everything currently loaded, by series uid. */
export const segs = new Map<string, Segmentation>();
export const segState = { fill: true, show: true, version: 0, listeners: new Set<() => void>() };
export function segChanged() { segState.version++; segState.listeners.forEach((f) => f()); }

const PALETTE: [number, number, number][] = [[255, 196, 0], [80, 200, 255], [255, 90, 120], [120, 230, 120], [200, 140, 255], [255, 150, 60], [90, 255, 220], [240, 240, 120]];

function lab2rgb(L16: number, a16: number, b16: number): [number, number, number] {
  // DICOM stores CIELab scaled to 0..65535
  const L = (L16 / 65535) * 100, a = (a16 / 65535) * 255 - 128, b = (b16 / 65535) * 255 - 128;
  let y = (L + 16) / 116, x = a / 500 + y, z = y - b / 200;
  const f = (t: number) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
  x = 0.95047 * f(x); y = f(y); z = 1.08883 * f(z);
  let r = x * 3.2406 + y * -1.5372 + z * -0.4986, g = x * -0.9689 + y * 1.8758 + z * 0.0415, bl = x * 0.0557 + y * -0.204 + z * 1.057;
  const gam = (c: number) => Math.round(255 * Math.max(0, Math.min(1, c > 0.0031308 ? 1.055 * c ** (1 / 2.4) - 0.055 : 12.92 * c)));
  return [gam(r), gam(g), gam(bl)];
}

export const isSegSeries = (ds: DataSet) => ds.str(T.Modality) === 'SEG' || ds.str(T.SOPClassUID) === '1.2.840.10008.5.1.4.1.1.66.4';

export async function loadSeg(s: Series): Promise<Segmentation> {
  const have = segs.get(s.uid); if (have) return have;
  const inst = s.instances[0];
  const ds = inst.ds;
  const nFrames = Math.max(1, ds.num(T.NumberOfFrames, 1));
  const fractional = ds.str(0x00620001).toUpperCase() === 'FRACTIONAL';
  const maxFrac = ds.num(0x00620010, 255);
  const shared = ds.seq(T.SharedFunctionalGroups)[0];
  const per = ds.seq(T.PerFrameFunctionalGroups);
  const sp0 = shared?.seq(T.PixelMeasuresSequence)[0];
  const io0 = shared?.seq(T.PlaneOrientationSequence)[0]?.nums(T.ImageOrientationPatient);
  const segments: Segment[] = ds.seq(0x00620002).map((it, i) => {
    const lab = it.nums(0x0062000d);
    return {
      num: it.num(0x00620004, i + 1), label: it.str(0x00620005) || `Segment ${i + 1}`,
      color: lab.length === 3 ? lab2rgb(lab[0], lab[1], lab[2]) : PALETTE[i % PALETTE.length],
      visible: true, ml: 0, frames: [],
    };
  });
  let thickness = sp0?.num(0x00180088) || sp0?.num(T.SliceThickness) || 1;
  let normal: V3 = [0, 0, 1];
  for (let f = 0; f < nFrames; f++) {
    const g = per[f];
    const segNum = g?.seq(0x0062000a)[0]?.num(0x0062000b, 1) ?? 1;
    const pos = g?.seq(T.PlanePositionSequence)[0]?.nums(T.ImagePositionPatient);
    const io = g?.seq(T.PlaneOrientationSequence)[0]?.nums(T.ImageOrientationPatient) ?? io0;
    const pm = g?.seq(T.PixelMeasuresSequence)[0] ?? sp0;
    const ps = pm?.nums(T.PixelSpacing) ?? [1, 1];
    if (!pos || !io || io.length < 6) continue;
    const fr = await decodeFrame(ds, inst.file.ts, f);
    const n = fr.w * fr.h, mask = new Uint8Array(n);
    let any = false;
    const thr = fractional ? maxFrac / 2 : 0;
    for (let i = 0; i < n; i++) if (fr.data[i] > thr) { mask[i] = 1; any = true; }
    if (!any) continue;
    const row = norm([io[0], io[1], io[2]]), col = norm([io[3], io[4], io[5]]);
    normal = norm(cross(row, col));
    const seg = segments.find((x) => x.num === segNum) ?? segments[0];
    if (!seg) continue;
    seg.frames.push({ seg: segNum, origin: [pos[0], pos[1], pos[2]], row, col, sp: [ps[1], ps[0]], rows: fr.h, cols: fr.w, mask });
  }
  // slice spacing from frame positions if not given
  for (const seg of segments) {
    const zs = [...new Set(seg.frames.map((f) => Math.round(dot(f.origin, normal) * 100) / 100))].sort((a, b) => a - b);
    if (zs.length > 1 && !sp0?.num(0x00180088)) { const d = Math.min(...zs.slice(1).map((z, i) => z - zs[i]).filter((x) => x > 0.01)); if (isFinite(d)) thickness = d; }
  }
  for (const seg of segments) {
    let vox = 0;
    const seen = new Set<string>();
    for (const f of seg.frames) {
      const k = `${Math.round(dot(f.origin, normal) * 10)}`; if (seen.has(k)) continue; seen.add(k);
      for (let i = 0; i < f.mask.length; i++) vox += f.mask[i];
    }
    const f0 = seg.frames[0];
    seg.ml = f0 ? (vox * f0.sp[0] * f0.sp[1] * thickness) / 1000 : 0;
  }
  const refSeries = new Set<string>();
  for (const r of ds.seq(0x00081115)) { const u = r.str(T.SeriesInstanceUID); if (u) refSeries.add(u); }
  const out: Segmentation = {
    uid: s.uid, series: s, frameOfRef: ds.str(T.FrameOfReferenceUID) || s.frameOfRef, refSeries,
    label: s.desc || 'Segmentation', segments: segments.filter((x) => x.frames.length), normal, thickness,
  };
  segs.set(s.uid, out);
  segChanged();
  return out;
}

/** Segmentations that belong on this image series. */
export function segsFor(series: Series): Segmentation[] {
  const out: Segmentation[] = [];
  for (const sg of segs.values()) {
    if (sg.series.study !== series.study && sg.frameOfRef !== series.frameOfRef) continue;
    if (sg.refSeries.size ? sg.refSeries.has(series.uid) : sg.frameOfRef === series.frameOfRef) out.push(sg);
  }
  return out;
}

/** Coloured mask for one frame: translucent fill with a solid edge. */
export function frameCanvas(f: SegFrame, color: [number, number, number], fill: boolean): HTMLCanvasElement {
  const key = `${color.join()}|${fill}`;
  if (f.canvas && f.canvasKey === key) return f.canvas;
  const c = f.canvas ?? document.createElement('canvas');
  c.width = f.cols; c.height = f.rows;
  const g = c.getContext('2d')!;
  const id = g.createImageData(f.cols, f.rows), o = new Uint32Array(id.data.buffer);
  const [r, gg, b] = color, rgb = (b << 16) | (gg << 8) | r;
  const W = f.cols, H = f.rows, m = f.mask;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; if (!m[i]) continue;
    const edge = x === 0 || y === 0 || x === W - 1 || y === H - 1 || !m[i - 1] || !m[i + 1] || !m[i - W] || !m[i + W];
    if (edge) o[i] = (0xff << 24 >>> 0) | rgb; else if (fill) o[i] = (0x48 << 24) | rgb;
  }
  g.putImageData(id, 0, 0);
  f.canvas = c; f.canvasKey = key;
  return c;
}

/** Is patient point p inside (or within tolMm of) this segment? Returns distance in mm (0 = inside), or Infinity. */
export function distanceTo(seg: Segment, p: V3, slabMm: number, tolMm = 12): number {
  let best = Infinity;
  for (const f of seg.frames) {
    const n = norm(cross(f.row, f.col));
    const dz = Math.abs(dot(sub(p, f.origin), n));
    if (dz > slabMm) continue;
    const d = sub(p, f.origin);
    const cx = dot(d, f.row) / f.sp[0], cy = dot(d, f.col) / f.sp[1];
    const rx = Math.ceil(tolMm / f.sp[0]), ry = Math.ceil(tolMm / f.sp[1]);
    const x0 = Math.round(cx), y0 = Math.round(cy);
    for (let y = Math.max(0, y0 - ry); y <= Math.min(f.rows - 1, y0 + ry); y++) {
      for (let x = Math.max(0, x0 - rx); x <= Math.min(f.cols - 1, x0 + rx); x++) {
        if (!f.mask[y * f.cols + x]) continue;
        const dd = Math.hypot((x - cx) * f.sp[0], (y - cy) * f.sp[1], dz > (f.sp[0] + f.sp[1]) ? dz : 0);
        if (dd < best) best = dd;
      }
    }
  }
  return best < 1 ? 0 : best;
}

/** Centre of a segment in patient space (for jumping to it). */
export function segCentre(seg: Segment): V3 | null {
  let sx = 0, sy = 0, sz = 0, n = 0;
  for (const f of seg.frames) for (let y = 0; y < f.rows; y += 2) for (let x = 0; x < f.cols; x += 2) {
    if (!f.mask[y * f.cols + x]) continue;
    sx += f.origin[0] + f.row[0] * x * f.sp[0] + f.col[0] * y * f.sp[1];
    sy += f.origin[1] + f.row[1] * x * f.sp[0] + f.col[1] * y * f.sp[1];
    sz += f.origin[2] + f.row[2] * x * f.sp[0] + f.col[2] * y * f.sp[1]; n++;
  }
  return n ? [sx / n, sy / n, sz / n] : null;
}
