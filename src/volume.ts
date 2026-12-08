// 3D volume built from a sorted series, plus plane resampling for MPR.
import { Image, Series, getFrame } from './model';
import { V3, add, cross, dot, inv3, len, madd, mul, norm, sub } from './math';

export interface Volume {
  dims: [number, number, number]; // x (cols), y (rows), z (slices)
  data: Int16Array | Float32Array; // modality values (rescale applied)
  origin: V3;
  ax: [V3, V3, V3]; // unit axes for i, j, k
  sp: [number, number, number]; // spacing along i, j, k (mm)
  kv: V3; // patient step per slice (may be tilted)
  inv: [V3, V3, V3]; // rows of inverse of [ax0*sp0, ax1*sp1, ax2*sp2]
  min: number;
  max: number;
  wc: number;
  ww: number;
  series: Series;
  warnings: string[];
}

export function canBuildVolume(s: Series): string | null {
  const imgs = s.images;
  if (imgs.length < 3) return 'Need at least 3 slices to reformat';
  if (imgs.some((i) => i.color)) return 'Colour images cannot be reformatted';
  const g0 = imgs[0].geo;
  if (!g0) return 'Images have no position information';
  if (imgs.some((i) => !i.geo || i.rows !== imgs[0].rows || i.cols !== imgs[0].cols)) return 'Slices differ in size or lack positions';
  if (imgs.some((i) => Math.abs(dot(i.geo!.normal, g0.normal)) < 0.999)) return 'Slices are not parallel';
  return null;
}

export async function buildVolume(s: Series, progress?: (f: number) => void): Promise<Volume> {
  const err = canBuildVolume(s);
  if (err) throw new Error(err);
  // de-duplicate identical positions (e.g. repeated acquisitions)
  const imgs: Image[] = [];
  const g0 = s.images[0].geo!;
  let lastD = NaN;
  for (const im of s.images) {
    const d = dot(im.geo!.origin, g0.normal);
    if (Math.abs(d - lastD) < 1e-3) continue;
    imgs.push(im); lastD = d;
  }
  const nx = imgs[0].cols, ny = imgs[0].rows, nz = imgs.length;
  const first = imgs[0].geo!, last = imgs[nz - 1].geo!;
  const kvec = mul(sub(last.origin, first.origin), 1 / (nz - 1));
  const kSp = len(kvec);
  const warnings: string[] = [];
  // check spacing uniformity
  for (let i = 1; i < nz; i++) {
    const d = len(sub(imgs[i].geo!.origin, imgs[i - 1].geo!.origin));
    if (Math.abs(d - kSp) > Math.max(0.05 * kSp, 0.05)) { warnings.push('Slice spacing is uneven; reformats may be distorted'); break; }
  }
  const kAx = norm(kvec);
  if (Math.abs(dot(kAx, first.normal)) < 0.995) warnings.push('Gantry tilt detected; reformat follows true slice positions');
  const allInt = imgs.every((i) => Number.isInteger(i.slope) && Number.isInteger(i.intercept));
  let data: Int16Array | Float32Array = allInt ? new Int16Array(nx * ny * nz) : new Float32Array(nx * ny * nz);
  let min = Infinity, max = -Infinity;
  const plane = nx * ny;
  for (let z = 0; z < nz; z++) {
    const im = imgs[z];
    const f = await getFrame(im);
    const src = f.data;
    const off = z * plane;
    for (let i = 0; i < plane; i++) {
      const v = src[i] * im.slope + im.intercept;
      data[off + i] = v;
    }
    if (progress && (z % 8 === 0)) progress(z / nz);
  }
  // range check for Int16
  for (let i = 0; i < data.length; i++) { const v = data[i]; if (v < min) min = v; if (v > max) max = v; }
  if (allInt && (min < -32768 || max > 32767)) {
    // values clipped: rebuild as float
    const fdata = new Float32Array(nx * ny * nz);
    for (let z = 0; z < nz; z++) {
      const im = imgs[z]; const f = await getFrame(im);
      for (let i = 0; i < plane; i++) fdata[z * plane + i] = f.data[i] * im.slope + im.intercept;
    }
    data = fdata;
  }
  const ax: [V3, V3, V3] = [first.row, first.col, kAx];
  const sp: [number, number, number] = [first.spacing[0], first.spacing[1], kSp];
  const inv = inv3(mul(ax[0], sp[0]), mul(ax[1], sp[1]), mul(kvec, 1));
  const wc = imgs[0].wc ?? (min + max) / 2;
  const ww = imgs[0].ww ?? Math.max(1, max - min);
  return { dims: [nx, ny, nz], data, origin: first.origin, ax, sp, kv: kvec, inv, min, max, wc, ww, series: s, warnings };
}

export function volumeCenter(v: Volume): V3 {
  return toPatient(v, [(v.dims[0] - 1) / 2, (v.dims[1] - 1) / 2, (v.dims[2] - 1) / 2]);
}
export function toPatient(v: Volume, ijk: V3): V3 {
  let p = v.origin;
  p = madd(p, v.ax[0], ijk[0] * v.sp[0]);
  p = madd(p, v.ax[1], ijk[1] * v.sp[1]);
  return madd(p, v.kv, ijk[2]);
}
export function toVoxel(v: Volume, p: V3): V3 {
  const d = sub(p, v.origin);
  return [dot(v.inv[0], d), dot(v.inv[1], d), dot(v.inv[2], d)];
}

export function corners(v: Volume): V3[] {
  const [nx, ny, nz] = v.dims;
  const out: V3[] = [];
  for (const i of [0, nx - 1]) for (const j of [0, ny - 1]) for (const k of [0, nz - 1]) out.push(toPatient(v, [i, j, k]));
  return out;
}

export interface Plane {
  center: V3; // a point on the plane (crosshair centre)
  u: V3; // screen-right direction
  v: V3; // screen-down direction
}

export interface Resampled {
  w: number; h: number; data: Float32Array; origin: V3; u: V3; v: V3; px: number; min: number; max: number;
}

export type SlabMode = 'avg' | 'mip' | 'minip';

/** Resample a plane through the volume. The plane image covers the whole volume extent. */
export function resample(vol: Volume, pl: Plane, slab = 0, mode: SlabMode = 'mip', maxDim = 768): Resampled {
  const n = norm(cross(pl.u, pl.v));
  const cs = corners(vol);
  const vc = volumeCenter(vol);
  // project volume centre onto the plane so the image frame is stable as centre moves in-plane
  const pc = madd(vc, n, dot(sub(pl.center, vc), n));
  let umin = Infinity, umax = -Infinity, vmin = Infinity, vmax = -Infinity;
  for (const c of cs) {
    const d = sub(c, pc);
    const a = dot(d, pl.u), b = dot(d, pl.v);
    umin = Math.min(umin, a); umax = Math.max(umax, a); vmin = Math.min(vmin, b); vmax = Math.max(vmax, b);
  }
  let px = Math.min(vol.sp[0], vol.sp[1], vol.sp[2]);
  let w = Math.ceil((umax - umin) / px) + 1, h = Math.ceil((vmax - vmin) / px) + 1;
  const big = Math.max(w, h);
  if (big > maxDim) { px *= big / maxDim; w = Math.ceil((umax - umin) / px) + 1; h = Math.ceil((vmax - vmin) / px) + 1; }
  const origin = madd(madd(pc, pl.u, umin), pl.v, vmin);
  const out = new Float32Array(w * h);
  const [nx, ny, nz] = vol.dims;
  const D = vol.data;
  const sxy = nx * ny;
  // voxel-space steps
  const o = toVoxel(vol, origin);
  const du = sub(toVoxel(vol, add(origin, mul(pl.u, px))), o);
  const dv = sub(toVoxel(vol, add(origin, mul(pl.v, px))), o);
  const dn = sub(toVoxel(vol, add(origin, n)), o); // per mm along normal
  const steps = slab > 0 ? Math.max(1, Math.round(slab / Math.min(...vol.sp))) : 1;
  const slabStep = steps > 1 ? slab / (steps - 1) : 0;
  const bg = vol.min;
  let mn = Infinity, mx = -Infinity;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const bx = o[0] + du[0] * x + dv[0] * y, by = o[1] + du[1] * x + dv[1] * y, bz = o[2] + du[2] * x + dv[2] * y;
      let acc = mode === 'minip' ? Infinity : mode === 'mip' ? -Infinity : 0;
      let cnt = 0;
      for (let s = 0; s < steps; s++) {
        const t = steps > 1 ? -slab / 2 + s * slabStep : 0;
        const fx = bx + dn[0] * t, fy = by + dn[1] * t, fz = bz + dn[2] * t;
        if (fx < 0 || fy < 0 || fz < 0 || fx > nx - 1 || fy > ny - 1 || fz > nz - 1) continue;
        const x0 = fx | 0, y0 = fy | 0, z0 = fz | 0;
        const x1 = x0 + 1 < nx ? x0 + 1 : x0, y1 = y0 + 1 < ny ? y0 + 1 : y0, z1 = z0 + 1 < nz ? z0 + 1 : z0;
        const ax = fx - x0, ay = fy - y0, az = fz - z0;
        const i000 = z0 * sxy + y0 * nx + x0;
        const c00 = D[i000] + (D[z0 * sxy + y0 * nx + x1] - D[i000]) * ax;
        const c10 = D[z0 * sxy + y1 * nx + x0] + (D[z0 * sxy + y1 * nx + x1] - D[z0 * sxy + y1 * nx + x0]) * ax;
        const c01 = D[z1 * sxy + y0 * nx + x0] + (D[z1 * sxy + y0 * nx + x1] - D[z1 * sxy + y0 * nx + x0]) * ax;
        const c11 = D[z1 * sxy + y1 * nx + x0] + (D[z1 * sxy + y1 * nx + x1] - D[z1 * sxy + y1 * nx + x0]) * ax;
        const c0 = c00 + (c10 - c00) * ay, c1 = c01 + (c11 - c01) * ay;
        const val = c0 + (c1 - c0) * az;
        if (mode === 'mip') { if (val > acc) acc = val; }
        else if (mode === 'minip') { if (val < acc) acc = val; }
        else acc += val;
        cnt++;
      }
      let v = cnt === 0 ? bg : mode === 'avg' ? acc / cnt : acc;
      out[y * w + x] = v;
      if (v < mn) mn = v; if (v > mx) mx = v;
    }
  }
  return { w, h, data: out, origin, u: pl.u, v: pl.v, px, min: mn, max: mx };
}
