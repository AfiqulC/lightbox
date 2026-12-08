export type V3 = [number, number, number];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V3): V3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const madd = (a: V3, b: V3, s: number): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];

/** Rotate vector v around unit axis k by angle a (Rodrigues). */
export function rotate(v: V3, k: V3, a: number): V3 {
  const c = Math.cos(a), s = Math.sin(a);
  const kv = cross(k, v), d = dot(k, v);
  return [v[0] * c + kv[0] * s + k[0] * d * (1 - c), v[1] * c + kv[1] * s + k[1] * d * (1 - c), v[2] * c + kv[2] * s + k[2] * d * (1 - c)];
}

/** 3x3 matrix (columns a,b,c) inverse, returned as row vectors. */
export function inv3(a: V3, b: V3, c: V3): [V3, V3, V3] {
  const r0 = cross(b, c), r1 = cross(c, a), r2 = cross(a, b);
  const det = dot(a, r0);
  return [mul(r0, 1 / det), mul(r1, 1 / det), mul(r2, 1 / det)];
}

/** Patient-orientation letter(s) for a direction (LPS). */
export function orientLabel(v: V3): string {
  const labels: [number, string, string][] = [[0, 'L', 'R'], [1, 'P', 'A'], [2, 'H', 'F']];
  const ranked = labels.map(([i, pos, neg]) => ({ m: Math.abs(v[i]), l: v[i] > 0 ? pos : neg })).sort((x, y) => y.m - x.m);
  return ranked.filter((r) => r.m > 0.25).slice(0, 2).map((r) => r.l).join('');
}
