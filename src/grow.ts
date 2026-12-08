// Semi-automatic lesion volume: click inside a lesion and the region of similar density
// connected to that point is filled in 3D (region growing). No AI model: simple, explainable,
// and adjustable with a tolerance and a maximum size.
//
// Steps: (1) smooth a box around the click to calm noise; (2) flood-fill voxels within
// mean ± tolerance; (3) cut thin bridges into neighbouring tissue (erode, keep the part
// touching the click, dilate back); (4) pick the tolerance automatically, just before the
// region balloons into a neighbouring organ.
import { V3, cross, norm } from './math';
import { Volume, toPatient, toVoxel } from './volume';
import { Segmentation, Segment, SegFrame } from './seg';

export interface GrowResult {
  seed: V3; mean: number; tol: number; maxRadius: number;
  voxels: number; ml: number; longAxial: number; height: number; capped: boolean;
  seg: Segmentation;
}

export const MAX_RADIUS_MM = 80;
/** Bridges narrower than about twice this are cut. */
const OPEN_MM = 2;

/** A smoothed box of the volume around the click, reused while the user adjusts the sliders. */
export interface GrowContext {
  vol: Volume; seed: V3; c: V3; maxR: number;
  x0: number; y0: number; z0: number; bw: number; bh: number; bd: number;
  sm: Float32Array; mean: number; si: number; spread: number;
}

export function growContext(vol: Volume, p: V3, maxRadius: number): GrowContext | null {
  const [nx, ny, nz] = vol.dims, D = vol.data, sxy = nx * ny;
  const c = toVoxel(vol, p).map(Math.round) as V3;
  if (c[0] < 0 || c[1] < 0 || c[2] < 0 || c[0] >= nx || c[1] >= ny || c[2] >= nz) return null;
  const maxR = Math.max(5, Math.min(MAX_RADIUS_MM, maxRadius));
  const rx = Math.ceil(maxR / vol.sp[0]), ry = Math.ceil(maxR / vol.sp[1]), rz = Math.ceil(maxR / vol.sp[2]);
  const x0 = Math.max(0, c[0] - rx), x1 = Math.min(nx - 1, c[0] + rx);
  const y0 = Math.max(0, c[1] - ry), y1 = Math.min(ny - 1, c[1] + ry);
  const z0 = Math.max(0, c[2] - rz), z1 = Math.min(nz - 1, c[2] + rz);
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1, bd = z1 - z0 + 1, bxy = bw * bh;
  // box filter: about 1.5 mm in-plane, and across neighbouring slices when they are thin
  const rs = Math.max(1, Math.round(1.5 / Math.min(vol.sp[0], vol.sp[1])));
  const rzS = vol.sp[2] <= 2.5 ? 1 : 0;
  const tmp = new Float32Array(bw * bh * bd), sm = new Float32Array(bw * bh * bd);
  for (let z = 0; z < bd; z++) {
    const zz = z + z0;
    for (let y = 0; y < bh; y++) {
      const yy = y + y0, row = zz * sxy + yy * nx;
      for (let x = 0; x < bw; x++) {
        let s = 0, n = 0;
        for (let i = -rs; i <= rs; i++) { const xx = x + x0 + i; if (xx < 0 || xx >= nx) continue; s += D[row + xx]; n++; }
        tmp[z * bxy + y * bw + x] = s / n;
      }
    }
  }
  for (let z = 0; z < bd; z++) for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    let s = 0, n = 0;
    for (let k = -rzS; k <= rzS; k++) {
      const zz = z + k; if (zz < 0 || zz >= bd) continue;
      for (let j = -rs; j <= rs; j++) { const yy = y + j; if (yy < 0 || yy >= bh) continue; s += tmp[zz * bxy + yy * bw + x]; n++; }
    }
    sm[z * bxy + y * bw + x] = s / n;
  }
  const si = (c[2] - z0) * bxy + (c[1] - y0) * bw + (c[0] - x0);
  // typical value around the click: median of the smoothed values in a 4 mm disc, and their spread
  const vals: number[] = [];
  const dr = Math.max(1, Math.round(4 / Math.min(vol.sp[0], vol.sp[1]))), zc = c[2] - z0, yc = c[1] - y0, xc = c[0] - x0;
  for (let j = -dr; j <= dr; j++) for (let i = -dr; i <= dr; i++) {
    if (i * i + j * j > dr * dr) continue;
    const x = xc + i, y = yc + j; if (x < 0 || y < 0 || x >= bw || y >= bh) continue;
    vals.push(sm[zc * bxy + y * bw + x]);
  }
  vals.sort((a, b) => a - b);
  const mean = vals[vals.length >> 1] ?? sm[si];
  const q1 = vals[Math.floor(vals.length * 0.25)] ?? mean, q3 = vals[Math.floor(vals.length * 0.75)] ?? mean;
  return { vol, seed: p, c, maxR, x0, y0, z0, bw, bh, bd, sm, mean, si, spread: Math.abs(q3 - q1) };
}

/** Flood-fill within mean ± tol, then cut thin bridges. Returns the mask (1 = in) and whether it filled the search area. */
function grow(ctx: GrowContext, tol: number): { mask: Uint8Array; count: number; capped: boolean } {
  const { vol, c, x0, y0, z0, bw, bh, bd, sm, si, maxR } = ctx, bxy = bw * bh;
  const lo = ctx.mean - tol, hi = ctx.mean + tol, r2 = maxR * maxR;
  const raw = new Uint8Array(bw * bh * bd); // 1 in, 2 out
  const stack = new Int32Array(raw.length + 8);
  let sp = 0, count = 1, capped = false;
  raw[si] = 1; stack[sp++] = si;
  const [s0, s1, s2] = vol.sp;
  while (sp > 0) {
    const idx = stack[--sp];
    const lz = (idx / bxy) | 0, rem = idx - lz * bxy, ly = (rem / bw) | 0, lx = rem - ly * bw;
    for (let n = 0; n < 6; n++) {
      let ax = lx, ay = ly, az = lz;
      if (n === 0) ax--; else if (n === 1) ax++; else if (n === 2) ay--; else if (n === 3) ay++; else if (n === 4) az--; else az++;
      if (ax < 0 || ay < 0 || az < 0 || ax >= bw || ay >= bh || az >= bd) { capped = true; continue; }
      const j = az * bxy + ay * bw + ax;
      if (raw[j]) continue;
      const dx = (ax + x0 - c[0]) * s0, dy = (ay + y0 - c[1]) * s1, dz = (az + z0 - c[2]) * s2;
      if (dx * dx + dy * dy + dz * dz > r2) { raw[j] = 2; capped = true; continue; }
      const v = sm[j];
      if (v < lo || v > hi) { raw[j] = 2; continue; }
      raw[j] = 1; count++; stack[sp++] = j;
    }
  }
  const inside = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) inside[i] = raw[i] === 1 ? 1 : 0;
  // opening: erode in-plane r times, keep the core touching the click, dilate back within the region
  const r = Math.max(1, Math.round(OPEN_MM / Math.min(s0, s1)));
  let er = inside;
  for (let it = 0; it < r; it++) {
    const nx2 = new Uint8Array(er.length);
    for (let z = 0; z < bd; z++) for (let y = 1; y < bh - 1; y++) for (let x = 1; x < bw - 1; x++) {
      const i = z * bxy + y * bw + x;
      if (er[i] && er[i - 1] && er[i + 1] && er[i - bw] && er[i + bw]) nx2[i] = 1;
    }
    er = nx2;
  }
  let start = er[si] ? si : -1;
  if (start < 0) {
    // nearest surviving core voxel (small lesions may erode away right at the click)
    let best = Infinity;
    const sz = (si / bxy) | 0, sy = ((si - sz * bxy) / bw) | 0, sx = si - sz * bxy - sy * bw, w = 2 * r + 1;
    for (let z = Math.max(0, sz - 1); z <= Math.min(bd - 1, sz + 1); z++) for (let y = Math.max(0, sy - w); y <= Math.min(bh - 1, sy + w); y++) for (let x = Math.max(0, sx - w); x <= Math.min(bw - 1, sx + w); x++) {
      const i = z * bxy + y * bw + x; if (!er[i]) continue;
      const d = (x - sx) ** 2 + (y - sy) ** 2 + 4 * (z - sz) ** 2; if (d < best) { best = d; start = i; }
    }
  }
  if (start < 0) return { mask: inside, count, capped }; // too small to open: keep the raw fill
  const core = new Uint8Array(er.length);
  let n = 0; core[start] = 1; stack[n++] = start;
  while (n > 0) {
    const i = stack[--n];
    const z = (i / bxy) | 0, rem = i - z * bxy, y = (rem / bw) | 0, x = rem - y * bw;
    if (x > 0 && er[i - 1] && !core[i - 1]) { core[i - 1] = 1; stack[n++] = i - 1; }
    if (x < bw - 1 && er[i + 1] && !core[i + 1]) { core[i + 1] = 1; stack[n++] = i + 1; }
    if (y > 0 && er[i - bw] && !core[i - bw]) { core[i - bw] = 1; stack[n++] = i - bw; }
    if (y < bh - 1 && er[i + bw] && !core[i + bw]) { core[i + bw] = 1; stack[n++] = i + bw; }
    if (z > 0 && er[i - bxy] && !core[i - bxy]) { core[i - bxy] = 1; stack[n++] = i - bxy; }
    if (z < bd - 1 && er[i + bxy] && !core[i + bxy]) { core[i + bxy] = 1; stack[n++] = i + bxy; }
  }
  let cur = core;
  for (let it = 0; it < r; it++) {
    const nx2 = cur.slice();
    for (let z = 0; z < bd; z++) for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const i = z * bxy + y * bw + x;
      if (cur[i] || !inside[i]) continue;
      if ((x > 0 && cur[i - 1]) || (x < bw - 1 && cur[i + 1]) || (y > 0 && cur[i - bw]) || (y < bh - 1 && cur[i + bw])) nx2[i] = 1;
    }
    cur = nx2;
  }
  let kept = 0, maxD = 0;
  for (let i = 0; i < cur.length; i++) if (cur[i]) {
    kept++;
    const z = (i / bxy) | 0, rem = i - z * bxy, y = (rem / bw) | 0, x = rem - y * bw;
    const d = ((x + x0 - c[0]) * s0) ** 2 + ((y + y0 - c[1]) * s1) ** 2 + ((z + z0 - c[2]) * s2) ** 2;
    if (d > maxD) maxD = d;
  }
  return { mask: cur, count: kept, capped: Math.sqrt(maxD) > maxR - 2 * Math.max(s0, s1, s2) };
}

/**
 * Pick the tolerance automatically: grow with steadily larger tolerances and stop just before
 * the region suddenly balloons (it has broken through into a neighbouring organ) or fills the search area.
 */
export function autoTolerance(ctx: GrowContext): number {
  const { vol } = ctx;
  const ct = vol.series.modality === 'CT';
  const range = vol.max - vol.min;
  const voxMl = (vol.sp[0] * vol.sp[1] * vol.sp[2]) / 1000;
  let t = Math.max(ct ? 10 : 0.015 * range, ctx.spread);
  const ceil = ct ? 250 : 0.4 * range;
  const steps: { t: number; ml: number; capped: boolean }[] = [];
  while (t <= ceil) {
    const r = grow(ctx, t);
    steps.push({ t, ml: r.count * voxMl, capped: r.capped });
    if (r.capped) break;
    t *= 1.2;
  }
  if (steps.length === 1 && steps[0].capped) {
    // spills over even at the start: tighten until it stays put
    for (let tt = steps[0].t / 1.25; tt >= (ct ? 4 : 0.005 * range); tt /= 1.25) if (!grow(ctx, tt).capped) return tt;
    return steps[0].t;
  }
  for (let k = 0; k < steps.length; k++) {
    const s = steps[k], prev = steps[k - 1];
    if (s.capped) return prev ? prev.t : s.t;
    if (prev && prev.ml >= 0.05 && s.ml > 1.5 * prev.ml + 0.05) return prev.t;
  }
  return steps[steps.length - 1].t;
}

/** The outline for a tolerance, as a segmentation drawn like the expert ones. */
export function regionGrow(ctx: GrowContext, tol: number, label: string, color: [number, number, number]): GrowResult {
  const { vol, x0, y0, z0, bw, bh, bd } = ctx, bxy = bw * bh;
  const { mask, count, capped } = grow(ctx, tol);
  const frames: SegFrame[] = [];
  let longAxial = 0, kmin = Infinity, kmax = -Infinity;
  const row = vol.ax[0], col = vol.ax[1];
  for (let z = 0; z < bd; z++) {
    let mx0 = Infinity, my0 = Infinity, mx1 = -1, my1 = -1;
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if (mask[z * bxy + y * bw + x]) { if (x < mx0) mx0 = x; if (x > mx1) mx1 = x; if (y < my0) my0 = y; if (y > my1) my1 = y; }
    if (mx1 < 0) continue;
    kmin = Math.min(kmin, z); kmax = Math.max(kmax, z);
    const w = mx1 - mx0 + 1, h = my1 - my0 + 1, m = new Uint8Array(w * h);
    const g = (xx: number, yy: number) => xx >= 0 && yy >= 0 && xx < w && yy < h && mask[z * bxy + (yy + my0) * bw + (xx + mx0)] === 1;
    const edge: [number, number][] = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!g(x, y)) continue;
      m[y * w + x] = 1;
      if (!g(x - 1, y) || !g(x + 1, y) || !g(x, y - 1) || !g(x, y + 1)) edge.push([x * vol.sp[0], y * vol.sp[1]]);
    }
    // longest in-plane diameter (sampled edge points keep this quick)
    const step = Math.max(1, Math.floor(edge.length / 400));
    for (let a = 0; a < edge.length; a += step) for (let b = a + step; b < edge.length; b += step) {
      const d = Math.hypot(edge[a][0] - edge[b][0], edge[a][1] - edge[b][1]); if (d > longAxial) longAxial = d;
    }
    frames.push({ seg: 1, origin: toPatient(vol, [mx0 + x0, my0 + y0, z + z0]), row, col, sp: [vol.sp[0], vol.sp[1]], rows: h, cols: w, mask: m });
  }
  const ml = (count * vol.sp[0] * vol.sp[1] * vol.sp[2]) / 1000;
  const segment: Segment = { num: 1, label, color, visible: true, ml, frames };
  const s = vol.series;
  const seg: Segmentation = {
    uid: `grow:${s.uid}:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`, series: s, frameOfRef: s.frameOfRef, refSeries: new Set([s.uid]),
    label, segments: [segment], normal: norm(cross(row, col)), thickness: vol.sp[2],
  };
  return {
    seed: ctx.seed, mean: ctx.mean, tol, maxRadius: ctx.maxR, voxels: count, ml, capped,
    longAxial: count ? longAxial + Math.min(vol.sp[0], vol.sp[1]) : 0,
    height: isFinite(kmin) ? (kmax - kmin + 1) * vol.sp[2] : 0,
    seg,
  };
}
