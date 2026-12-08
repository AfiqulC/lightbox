// A single viewing pane: stack or MPR plane, with window/level, transforms,
// overlays, reference lines and measurement tools.
import { Image, Series, getFrame, isDecoded, cacheEvents } from './model';
import { V3, add, cross, dot, len, madd, mul, norm, orientLabel, rotate, sub } from './math';
import { app, Tool, matchPreset } from './state';
import { resample, volumeCenter, toVoxel, Volume } from './volume';
import { Ann, AnnKind, POINTS_NEEDED, annotations, newId } from './annotations';
import { T } from './dicom/dict';
import { segsFor, frameCanvas, segState } from './seg';

/** Colour maps applied to greyscale images (index 0–255 -> RGB). */
export const CMAPS: Record<string, [number, number, number, number][] | null> = {
  Grey: null,
  'Hot iron': [[0, 0, 0, 0], [0.33, 1, 0, 0], [0.66, 1, 1, 0], [1, 1, 1, 1]],
  PET: [[0, 0, 0, 0], [0.15, 0.35, 0, 0.55], [0.35, 0, 0.2, 1], [0.5, 0, 0.85, 0.3], [0.68, 1, 1, 0], [0.85, 1, 0.15, 0], [1, 1, 1, 1]],
  Rainbow: [[0, 0, 0, 0.5], [0.12, 0, 0, 1], [0.37, 0, 1, 1], [0.62, 1, 1, 0], [0.87, 1, 0, 0], [1, 0.5, 0, 0]],
  Bone: [[0, 0, 0, 0], [0.375, 0.32, 0.32, 0.45], [0.75, 0.65, 0.78, 0.78], [1, 1, 1, 1]],
};
const lutCache = new Map<string, Uint32Array>();
function cmapLut(name: string): Uint32Array | null {
  const stops = CMAPS[name];
  if (!stops) return null;
  let l = lutCache.get(name);
  if (l) return l;
  l = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 1; while (k < stops.length - 1 && stops[k][0] < t) k++;
    const a = stops[k - 1], b = stops[k], f = (t - a[0]) / Math.max(1e-6, b[0] - a[0]);
    const c = [1, 2, 3].map((j) => Math.round(255 * Math.max(0, Math.min(1, a[j] + (b[j] - a[j]) * f))));
    l[i] = 0xff000000 | (c[2] << 16) | (c[1] << 8) | c[0];
  }
  lutCache.set(name, l);
  return l;
}
/** Per-series pixel calibration for images without patient geometry (mm per stored mm/px). */
export const calibration = new Map<string, number>();

export interface DisplayImage {
  key: string;
  w: number; h: number; color: boolean;
  data: ArrayLike<number>;
  slope: number; intercept: number;
  min: number; max: number; // modality units
  sx: number; sy: number; calibrated: boolean; spacingNote: string;
  geo?: { origin: V3; u: V3; v: V3; n: V3 };
  fr: string; // frame of reference
  tol: number; // half-thickness for showing annotations
  mono1: boolean;
  wc: number; ww: number;
  series: Series;
  imgKey: string;
  image?: Image;
}

const AXIS_NAME = ['Axial', 'Coronal', 'Sagittal'];
export const AXIS_COLOR = ['#5aa9ff', '#4cd98b', '#ff7a6b'];
const ANN = '#ffd84d', ANN_SEL = '#ffffff';

let uid = 0;

export class Viewport {
  id = ++uid;
  root = document.createElement('div');
  canvas = document.createElement('canvas');
  g = this.canvas.getContext('2d')!;
  corners: Record<string, HTMLDivElement> = {};
  marks: Record<string, HTMLDivElement> = {};
  mode: 'empty' | 'stack' | 'mpr' | 'doc' | 'vr' = 'empty';
  series?: Series;
  index = 0;
  axis: 0 | 1 | 2 = 0;
  img?: DisplayImage;
  /** PET (or any second volume) blended over this image in colour. */
  fusion: { vol: Volume; alpha: number; max: number } | null = null;
  private fus = document.createElement('canvas'); private fusKey = '';
  ww = 400; wc = 40; wlSet = false;
  cmap = 'Grey';
  zoom = 1; panX = 0; panY = 0; rot = 0; flipH = false; flipV = false; invert = false;
  off = document.createElement('canvas');
  offKey = '';
  cineTimer = 0;
  fps = app.cineFps;
  selected: string | null = null;
  draft: Ann | null = null;
  private draftOpen = false;
  private draftWaiting = false;
  loading = false;
  error = '';
  docEl?: HTMLElement;
  extra?: { el: HTMLElement; destroy(): void; resize(): void };
  private token = 0;
  private dpr = 1;
  private hover: [number, number] | null = null;
  private loupe: [number, number] | null = null;
  onactivate: (vp: Viewport) => void = () => {};
  onmaximize: (vp: Viewport) => void = () => {};
  onchange: (vp: Viewport) => void = () => {};
  ontext: (vp: Viewport, x: number, y: number, done: (t: string) => void, opts?: { placeholder?: string; number?: boolean; value?: string }) => void = () => {};
  isKey: (vp: Viewport) => boolean = () => false;
  onkey: (vp: Viewport) => void = () => {};
  oncalibrated: (vp: Viewport) => void = () => {};
  oncontext: (vp: Viewport, clientX: number, clientY: number, annId: string | null) => void = () => {};
  onseriesmenu: (vp: Viewport, anchor: HTMLElement) => void = () => {};
  oncine: (vp: Viewport) => void = () => {};
  ongrow: (vp: Viewport, p: V3) => void = () => {};
  // viewport chrome
  head = el('div', 'vp-head');
  seriesBtn = el('button', 'vh-series') as HTMLButtonElement;
  maxBtn = el('button', 'vh-btn') as HTMLButtonElement;
  keyBtn = el('button', 'vh-btn vh-key') as HTMLButtonElement;
  sbar = el('div', 'sbar');
  sbTicks = el('canvas', 'sb-ticks') as HTMLCanvasElement;
  sbThumb = el('div', 'sb-thumb');
  spin = el('div', 'vp-spin');
  cineBar = el('div', 'cine-bar');
  private tickKey = '';
  cineShown = false;
  private preloadFor = '';
  private preloadToken = 0;

  constructor() {
    this.root.className = 'vp';
    this.root.tabIndex = -1;
    this.root.appendChild(this.canvas);
    for (const c of ['tl', 'tr', 'bl', 'br']) {
      const d = document.createElement('div'); d.className = 'corner ' + c; this.root.appendChild(d); this.corners[c] = d;
    }
    for (const c of ['top', 'bottom', 'left', 'right']) {
      const d = document.createElement('div'); d.className = 'mark ' + c; this.root.appendChild(d); this.marks[c] = d;
    }
    this.buildChrome();
    const ro = new ResizeObserver(() => { this.resize(); });
    ro.observe(this.root);
    this.bind();
  }

  private buildChrome() {
    this.seriesBtn.type = 'button'; this.maxBtn.type = 'button';
    this.seriesBtn.title = 'Change series in this viewport';
    this.maxBtn.title = 'Maximise / restore (double-click)';
    this.maxBtn.setAttribute('aria-label', 'Maximise or restore viewport');
    this.maxBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
    this.seriesBtn.onclick = (e) => { e.stopPropagation(); this.onactivate(this); this.onseriesmenu(this, this.seriesBtn); };
    this.maxBtn.onclick = (e) => { e.stopPropagation(); this.onmaximize(this); };
    this.keyBtn.type = 'button';
    this.keyBtn.title = 'Star as key image (*)';
    this.keyBtn.setAttribute('aria-label', 'Star as key image');
    this.keyBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>';
    this.keyBtn.onclick = (e) => { e.stopPropagation(); this.onactivate(this); this.onkey(this); };
    this.head.append(this.seriesBtn, this.keyBtn, this.maxBtn);
    this.sbar.append(this.sbTicks, this.sbThumb);
    this.sbar.title = 'Drag to move through the images';
    this.sbTicks.width = 1;
    this.spin.innerHTML = '<i></i>';
    this.cineBar.innerHTML = '';
    const cb = (label: string, html: string, f: () => void) => { const b = el('button', '') as HTMLButtonElement; b.type = 'button'; b.title = label; b.setAttribute('aria-label', label); b.innerHTML = html; b.onclick = (e) => { e.stopPropagation(); f(); }; return b; };
    this.cineBar.append(
      cb('Slower', '<svg viewBox="0 0 24 24"><path d="M6 12h12"/></svg>', () => this.setFps(this.fps <= 5 ? Math.max(1, this.fps - 1) : this.fps - 5)),
      cb('Play / pause (Space)', '', () => { this.playCine(); this.oncine(this); }),
      el('span', 'fps'),
      cb('Faster', '<svg viewBox="0 0 24 24"><path d="M6 12h12M12 6v12"/></svg>', () => this.setFps(this.fps < 5 ? this.fps + 1 : Math.min(60, this.fps + 5))),
    );
    for (const x of [this.head, this.sbar, this.spin, this.cineBar]) this.root.appendChild(x);
    // slice scrollbar
    const fromY = (e: PointerEvent) => {
      const r = this.sbar.getBoundingClientRect();
      const f = Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(1, r.height)));
      const n = this.count; if (n < 2) return;
      const target = Math.round(f * (n - 1));
      if (this.mode === 'stack') this.setIndex(target);
      else if (this.mode === 'mpr') this.scrollBy(target - this.mprIndex());
    };
    this.sbar.addEventListener('pointerdown', (e) => { e.stopPropagation(); this.onactivate(this); this.sbar.setPointerCapture(e.pointerId); this.sbar.classList.add('drag'); fromY(e); });
    this.sbar.addEventListener('pointermove', (e) => { if (this.sbar.hasPointerCapture(e.pointerId)) fromY(e); });
    const end = (e: PointerEvent) => { this.sbar.classList.remove('drag'); if (this.sbar.hasPointerCapture(e.pointerId)) this.sbar.releasePointerCapture(e.pointerId); };
    this.sbar.addEventListener('pointerup', end); this.sbar.addEventListener('pointercancel', end);
    this.sbar.addEventListener('wheel', (e) => { e.preventDefault(); this.scrollBy(Math.sign(e.deltaY) * (app.wheelReverse ? -1 : 1)); }, { passive: false });
  }
  setFps(f: number) { this.fps = f; if (this.cineTimer) this.playCine(true); else this.draw(); }

  /** Viewport header, slice bar, loading and cine controls. */
  chrome() {
    const s = this.series;
    const nav = this.mode === 'stack' || this.mode === 'mpr';
    this.head.hidden = !s || this.mode === 'empty';
    if (s && !this.head.hidden) {
      const label = this.mode === 'mpr' ? `${AXIS_NAME[this.axis]} MPR` : this.mode === 'vr' ? '3D volume' : `${s.modality} · Se ${s.number}${s.desc ? ' · ' + s.desc : ''}`;
      if (this.seriesBtn.dataset.l !== label) {
        this.seriesBtn.dataset.l = label;
        this.seriesBtn.innerHTML = '<span></span><svg viewBox="0 0 24 24"><path d="M7 10l5 5 5-5"/></svg>';
        this.seriesBtn.firstChild!.textContent = label;
      }
    }
    this.keyBtn.hidden = !nav || !this.img;
    this.keyBtn.classList.toggle('on', !this.keyBtn.hidden && this.isKey(this));
    const n = nav ? this.count : 0;
    this.sbar.hidden = n < 2;
    if (n >= 2) {
      const i = this.mode === 'stack' ? this.index : this.mprIndex();
      const H = this.sbar.clientHeight;
      const th = Math.max(16, Math.min(H / 3, H / n));
      this.sbThumb.style.height = `${th}px`;
      this.sbThumb.style.transform = `translateY(${(Math.max(0, Math.min(n - 1, i)) / (n - 1)) * (H - th)}px)`;
      const key = this.mode === 'stack' ? `${s!.uid}|${n}|${cacheEvents.version}` : 'mpr';
      if (key !== this.tickKey) {
        this.tickKey = key;
        const c = this.sbTicks;
        if (this.mode === 'stack') {
          const m = Math.min(n, 2048);
          if (c.height !== m) c.height = m;
          const g = c.getContext('2d')!;
          const id = g.createImageData(1, m);
          for (let y = 0; y < m; y++) {
            const im = s!.images[Math.floor((y / m) * n)];
            const on = im && isDecoded(im.id);
            id.data[y * 4] = on ? 108 : 60; id.data[y * 4 + 1] = on ? 196 : 68; id.data[y * 4 + 2] = on ? 255 : 78; id.data[y * 4 + 3] = on ? 150 : 255;
          }
          g.putImageData(id, 0, 0);
        } else { c.height = 1; const g = c.getContext('2d')!; g.fillStyle = '#3c444e'; g.fillRect(0, 0, 1, 1); }
      }
    }
    this.spin.hidden = !(this.loading && this.mode === 'stack');
    const cine = !!this.cineTimer || this.cineShown;
    this.cineBar.hidden = !(this.mode === 'stack' && (cine));
    if (!this.cineBar.hidden) {
      (this.cineBar.querySelector('.fps') as HTMLElement).textContent = `${this.fps} fps`;
      const pb = this.cineBar.children[1] as HTMLElement;
      const want = this.cineTimer ? 'p' : 's';
      if (pb.dataset.s !== want) { pb.dataset.s = want; pb.innerHTML = this.cineTimer ? '<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z"/></svg>'; }
    }
  }

  // ---------- content ----------
  setSeries(s: Series, index?: number) {
    this.clearExtra();
    if (this.fusion && this.fusion.vol.series.frameOfRef !== s.frameOfRef) this.fusion = null;
    this.mode = s.kind === 'image' ? 'stack' : 'doc';
    this.series = s; this.cmap = 'Grey';
    this.index = index ?? Math.floor((s.images.length - 1) / 2);
    if (s.images.length < 20 && index == null) this.index = 0;
    this.wlSet = false; this.resetView(false);
    this.offKey = ''; this.img = undefined; this.error = '';
    this.fps = nativeFps(s) ?? 15;
    if (this.mode === 'doc') this.showDoc();
    this.render();
    this.onchange(this);
    if (app.syncScroll) setTimeout(relink);
  }
  setMpr(axis: 0 | 1 | 2) {
    this.clearExtra();
    this.mode = 'mpr'; this.axis = axis; this.series = app.mpr!.vol.series;
    this.wlSet = false; this.resetView(false); this.offKey = ''; this.img = undefined; this.error = '';
    this.render();
    this.onchange(this);
  }
  setExtra(x: { el: HTMLElement; destroy(): void; resize(): void }, series?: Series) {
    this.clearExtra();
    this.mode = 'vr'; this.extra = x; this.series = series;
    this.root.appendChild(x.el);
    this.render();
    this.onchange(this);
  }
  clear() { this.clearExtra(); this.mode = 'empty'; this.series = undefined; this.img = undefined; this.preloadFor = ''; this.render(); this.onchange(this); }
  private clearExtra() {
    this.stopCine(); this.cineShown = false;
    this.extra?.destroy(); this.extra?.el.remove(); this.extra = undefined;
    this.docEl?.remove(); this.docEl = undefined;
  }
  private showDoc() {
    const d = document.createElement('div');
    d.className = 'doc';
    this.root.appendChild(d);
    this.docEl = d;
    import('./docview').then((m) => m.renderDoc(d, this.series!));
  }

  get count() { return this.mode === 'stack' ? this.series!.images.length : this.mode === 'mpr' ? this.mprCount() : 0; }

  resetView(rerender = true) {
    this.zoom = 1; this.panX = 0; this.panY = 0; this.rot = 0; this.flipH = false; this.flipV = false; this.invert = false;
    this.autoFlip();
    if (rerender) { this.wlSet = false; this.offKey = ''; this.render(); }
  }

  /** Show stacks the radiological way (patient's left on screen right, anterior/head up) even when stored otherwise. */
  private autoFlip() {
    const g = this.mode === 'stack' ? this.series?.images[0]?.geo : undefined;
    if (!g) return;
    const { row, col, normal: n } = g;
    const ax = Math.abs(n[2]) > 0.7, cor = Math.abs(n[1]) > 0.7, sag = Math.abs(n[0]) > 0.7;
    if ((ax || cor) && row[0] < -0.5) this.flipH = true;
    if (sag && row[1] < -0.5) this.flipH = true;
    if (ax && col[1] < -0.5) this.flipV = true;
    if ((cor || sag) && col[2] > 0.5) this.flipV = true;
  }

  resize() {
    const r = this.root.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(r.width * this.dpr)), h = Math.max(1, Math.round(r.height * this.dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    this.extra?.resize();
    this.tickKey = '';
    this.draw();
  }

  // ---------- image acquisition ----------
  async render() {
    const t = ++this.token;
    if (this.mode === 'stack') {
      const s = this.series!;
      this.index = Math.max(0, Math.min(s.images.length - 1, this.index));
      const im = s.images[this.index];
      if (!im) { this.draw(); return; }
      this.loading = true;
      if (!isDecoded(im.id)) this.chrome();
      try {
        const f = await getFrame(im);
        if (t !== this.token) return;
        const geo = im.geo;
        const cal = calibration.get(s.uid);
        const sp: [number, number] = cal ? [(im.spacing?.[0] ?? 1) * cal, (im.spacing?.[1] ?? 1) * cal] : im.spacing ?? [1, 1];
        let min = 0, max = 255;
        if (!f.color) { const a = f.min * im.slope + im.intercept, b = f.max * im.slope + im.intercept; min = Math.min(a, b); max = Math.max(a, b); }
        // a stored window that is just the full bit range (common on X-rays) looks flat: use the pixel spread instead
        let iwc = im.wc, iww = im.ww;
        const fullRange = iww != null && iwc != null && iww >= 1024 && (iww & (iww - 1)) === 0 && Math.abs(iwc * 2 - iww) <= 2;
        if (!f.color && (fullRange || (iww == null && ['CR', 'DX', 'MG', 'RF', 'XA'].includes(s.modality)))) {
          const n = f.w * f.h, step = Math.max(1, Math.floor(n / 50000)), vals: number[] = [];
          for (let i = 0; i < n; i += step) vals.push(f.data[i] * im.slope + im.intercept);
          vals.sort((a, b) => a - b);
          const lo = vals[Math.floor(vals.length * 0.02)], hi = vals[Math.floor(vals.length * 0.995)];
          if (hi > lo) { iww = hi - lo; iwc = (hi + lo) / 2; }
        }
        this.img = {
          key: im.id, w: f.w, h: f.h, color: f.color, data: f.data, slope: im.slope, intercept: im.intercept,
          min, max, sx: sp[0], sy: sp[1], calibrated: !!im.spacing || !!cal,
          spacingNote: cal ? ' (cal.)' : !im.spacing ? 'px' : im.spacingIsCalibrated ? '' : ' (detector)',
          geo: geo ? { origin: geo.origin, u: geo.row, v: geo.col, n: geo.normal } : undefined,
          fr: s.frameOfRef, tol: Math.max(0.5, (im.thickness ?? 1) / 2), mono1: im.mono1,
          wc: f.color ? 127.5 : iwc ?? (min + max) / 2, ww: f.color ? 255 : iww ?? Math.max(1, max - min), series: s, imgKey: im.id, image: im,
        };
        this.error = '';
        this.prefetch();
        this.preloadAll();
      } catch (e: any) {
        if (t !== this.token) return;
        this.img = undefined; this.error = e?.message ?? String(e);
      }
      this.loading = false;
    } else if (this.mode === 'mpr') {
      this.img = this.mprImage();
    }
    if (this.img && !this.wlSet) {
      this.ww = this.img.ww; this.wc = this.img.wc;
      if (this.mode === 'mpr') { this.ww = app.mpr!.vol.ww; this.wc = app.mpr!.vol.wc; }
      this.wlSet = true; this.offKey = '';
    }
    this.draw();
  }

  /** Decode the whole series in the background, nearest images first, like a PACS pre-fetch. */
  private preloadAll() {
    const s = this.series!;
    if (this.preloadFor === s.uid) return;
    this.preloadFor = s.uid;
    const t = ++this.preloadToken;
    const first = s.images[0];
    const est = (first ? first.rows * first.cols * (first.color ? 3 : 2) : 0) * s.images.length;
    const reach = est > 6e8 ? 40 : Infinity;
    const order = s.images.map((im, i) => ({ im, d: Math.abs(i - this.index) })).filter((x) => x.d <= reach).sort((a, b) => a.d - b.d).map((x) => x.im);
    let i = 0;
    const step = async () => {
      if (t !== this.preloadToken || this.series !== s || this.mode !== 'stack') return;
      const batch = order.slice(i, i + 4); i += 4;
      if (!batch.length) return;
      await Promise.all(batch.map((im) => getFrame(im).catch(() => {})));
      setTimeout(step, 0);
    };
    setTimeout(step, 30);
  }
  private prefetch() {
    const s = this.series!;
    for (let d = 1; d <= 6; d++) for (const i of [this.index + d, this.index - d]) if (s.images[i]) getFrame(s.images[i]).catch(() => {});
  }

  // ---------- MPR ----------
  planeAxes(): { u: V3; v: V3; n: V3 } {
    const m = app.mpr!;
    const { u, v } = m.P[this.axis];
    return { u, v, n: norm(cross(u, v)) };
  }
  private mprCount() {
    const m = app.mpr!; const { n } = this.planeAxes();
    const step = Math.min(...m.vol.sp);
    const cs = [0, 1].flatMap((i) => [0, 1].flatMap((j) => [0, 1].map((k) => dot(sub(volCorner(m.vol, i, j, k), volumeCenter(m.vol)), n))));
    return Math.round((Math.max(...cs) - Math.min(...cs)) / step) + 1;
  }
  mprIndex() {
    const m = app.mpr!; const { n } = this.planeAxes();
    const step = Math.min(...m.vol.sp);
    const cs = [0, 1].flatMap((i) => [0, 1].flatMap((j) => [0, 1].map((k) => dot(sub(volCorner(m.vol, i, j, k), volumeCenter(m.vol)), n))));
    return Math.round((dot(sub(m.center, volumeCenter(m.vol)), n) - Math.min(...cs)) / step);
  }
  private mprImage(): DisplayImage {
    const m = app.mpr!;
    const { u, v, n } = this.planeAxes();
    const depth = dot(m.center, n).toFixed(2);
    const key = `mpr${this.axis}|${depth}|${u.map((x) => x.toFixed(4))}|${v.map((x) => x.toFixed(4))}|${m.slab}|${m.mode}`;
    if (this.img?.key === key) return this.img;
    const r = resample(m.vol, { center: m.center, u, v }, m.slab, m.mode);
    return {
      key, w: r.w, h: r.h, color: false, data: r.data, slope: 1, intercept: 0, min: m.vol.min, max: m.vol.max,
      sx: r.px, sy: r.px, calibrated: true, spacingNote: '', geo: { origin: r.origin, u, v, n },
      fr: m.vol.series.frameOfRef || 'mpr', tol: Math.max(r.px / 2, m.slab / 2, 0.5), mono1: false,
      wc: m.vol.wc, ww: m.vol.ww, series: m.vol.series, imgKey: key,
    };
  }

  // ---------- transforms ----------
  matrix(): DOMMatrix {
    const im = this.img!;
    const cw = this.canvas.width, ch = this.canvas.height;
    const rotated = this.rot % 180 !== 0;
    const iw = im.w * im.sx, ih = im.h * im.sy;
    const s0 = Math.min(cw / (rotated ? ih : iw), ch / (rotated ? iw : ih));
    const s = s0 * this.zoom;
    return new DOMMatrix()
      .translate(cw / 2 + this.panX * this.dpr, ch / 2 + this.panY * this.dpr)
      .rotate(this.rot)
      .scale(this.flipH ? -1 : 1, this.flipV ? -1 : 1)
      .scale(s * im.sx, s * im.sy)
      .translate(-im.w / 2, -im.h / 2);
  }
  /** canvas device px -> image drawing coords */
  toImage(cx: number, cy: number): [number, number] {
    const p = this.matrix().inverse().transformPoint(new DOMPoint(cx, cy));
    return [p.x, p.y];
  }
  toCanvas(x: number, y: number): [number, number] {
    const p = this.matrix().transformPoint(new DOMPoint(x, y));
    return [p.x, p.y];
  }
  imgToPatient(x: number, y: number): V3 {
    const im = this.img!;
    if (!im.geo) return [x, y, 0];
    return madd(madd(im.geo.origin, im.geo.u, (x - 0.5) * im.sx), im.geo.v, (y - 0.5) * im.sy);
  }
  patientToImg(p: V3): [number, number, number] {
    const im = this.img!;
    if (!im.geo) return [p[0], p[1], 0];
    const d = sub(p, im.geo.origin);
    return [dot(d, im.geo.u) / im.sx + 0.5, dot(d, im.geo.v) / im.sy + 0.5, dot(d, im.geo.n)];
  }
  annVisible(a: Ann): boolean {
    const im = this.img;
    if (!im || a.series !== im.series.uid) return false;
    if (a.imgKey) return a.imgKey === im.imgKey;
    if (!im.geo) return false;
    return a.pts.every((p) => Math.abs(this.patientToImg(p)[2]) <= im.tol + 1e-3);
  }

  // ---------- drawing ----------
  /** Current image at native resolution with the current window, no overlays. */
  plainImage(): HTMLCanvasElement {
    this.buildOffscreen();
    const c = document.createElement('canvas');
    c.width = this.off.width; c.height = this.off.height;
    c.getContext('2d')!.drawImage(this.off, 0, 0);
    return c;
  }
  private buildOffscreen() {
    const im = this.img!;
    const key = `${im.key}|${this.ww}|${this.wc}|${this.invert}|${this.cmap}`;
    if (key === this.offKey) return;
    this.offKey = key;
    if (this.off.width !== im.w || this.off.height !== im.h) { this.off.width = im.w; this.off.height = im.h; }
    const og = this.off.getContext('2d')!;
    const id = og.createImageData(im.w, im.h);
    const out = new Uint32Array(id.data.buffer);
    const n = im.w * im.h;
    const d = im.data;
    if (im.color) {
      const inv = this.invert;
      // window applies to colour too (as most viewers do)
      const lo = this.wc - this.ww / 2, sc = 255 / Math.max(1, this.ww);
      const identity = (this.ww === 255 && this.wc === 127.5) || !isFinite(this.ww) || !isFinite(this.wc);
      for (let i = 0; i < n; i++) {
        let r = d[i * 3], g = d[i * 3 + 1], b = d[i * 3 + 2];
        if (!identity) { r = clamp((r - lo) * sc); g = clamp((g - lo) * sc); b = clamp((b - lo) * sc); }
        if (inv) { r = 255 - r; g = 255 - g; b = 255 - b; }
        out[i] = 0xff000000 | (b << 16) | (g << 8) | r;
      }
    } else {
      const flip = im.mono1 !== this.invert;
      const ww = Math.max(1, this.ww), wc = this.wc;
      const f = (raw: number) => {
        const m = raw * im.slope + im.intercept;
        let y = ((m - (wc - 0.5)) / (ww - 1) + 0.5) * 255;
        y = y < 0 ? 0 : y > 255 ? 255 : y;
        return flip ? 255 - y : y;
      };
      const pal = cmapLut(this.cmap);
      const isInt = !(d instanceof Float32Array);
      let rmin = Infinity, rmax = -Infinity;
      if (isInt) { for (let i = 0; i < n; i++) { const v = d[i]; if (v < rmin) rmin = v; if (v > rmax) rmax = v; } }
      if (isInt && rmax - rmin < 1 << 20) {
        const lut = new Uint32Array(rmax - rmin + 1);
        for (let v = rmin; v <= rmax; v++) { const y = f(v) | 0; lut[v - rmin] = pal ? pal[y] : 0xff000000 | (y << 16) | (y << 8) | y; }
        for (let i = 0; i < n; i++) out[i] = lut[d[i] - rmin];
      } else {
        for (let i = 0; i < n; i++) { const y = f(d[i]) | 0; out[i] = pal ? pal[y] : 0xff000000 | (y << 16) | (y << 8) | y; }
      }
    }
    og.putImageData(id, 0, 0);
  }

  draw() {
    const g = this.g, cw = this.canvas.width, ch = this.canvas.height;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#000'; g.fillRect(0, 0, cw, ch);
    this.updateCorners();
    this.chrome();
    if (this === activeRef) app.emit('wl');
    if (this.mode === 'doc' || this.mode === 'vr' || this.mode === 'empty') return;
    if (!this.img) {
      g.fillStyle = '#9aa3ad'; g.font = `${13 * this.dpr}px Inter, system-ui, sans-serif`; g.textAlign = 'center';
      g.fillText(this.error ? `Cannot display: ${this.error}` : 'Loading…', cw / 2, ch / 2);
      return;
    }
    this.buildOffscreen();
    const M = this.matrix();
    g.setTransform(M);
    g.imageSmoothingEnabled = app.smooth;
    g.imageSmoothingQuality = 'high';
    g.drawImage(this.off, 0, 0);
    if (this.fusion) this.drawFusion(M);
    if (this.mode === 'stack') this.drawSegs(M);
    g.setTransform(1, 0, 0, 1, 0, 0);
    this.drawRefLines();
    this.drawAnnotations();
    this.drawScale();
    this.drawColorBar();
    if (this.loupe) this.drawLoupe();
  }

  /** Expert / AI outlines (DICOM SEG) on this slice. */
  private drawSegs(M: DOMMatrix) {
    const im = this.img!, s = this.series;
    if (!im.geo || !s) return;
    // your own lesion-volume outlines stay visible when expert outlines are hidden
    const list = segsFor(s).filter((sg) => segState.show || sg.uid.startsWith('grow:'));
    if (!list.length) return;
    const g = this.g, n = im.geo.n;
    const slab = Math.max(im.tol, 0.5);
    for (const sg of list) {
      if (Math.abs(dot(sg.normal, n)) < 0.99) continue;
      const tol = Math.max(slab, sg.thickness / 2) + 0.01;
      for (const seg of sg.segments) {
        if (!seg.visible) continue;
        for (const f of seg.frames) {
          if (Math.abs(dot(sub(f.origin, im.geo.origin), n)) > tol) continue;
          const a = dot(f.row, im.geo.u) * f.sp[0] / im.sx, b = dot(f.row, im.geo.v) * f.sp[0] / im.sy;
          const c = dot(f.col, im.geo.u) * f.sp[1] / im.sx, d = dot(f.col, im.geo.v) * f.sp[1] / im.sy;
          const p0: V3 = [f.origin[0] - (f.row[0] * f.sp[0] + f.col[0] * f.sp[1]) / 2, f.origin[1] - (f.row[1] * f.sp[0] + f.col[1] * f.sp[1]) / 2, f.origin[2] - (f.row[2] * f.sp[0] + f.col[2] * f.sp[1]) / 2];
          const [e, ff] = this.patientToImg(p0);
          g.setTransform(M.multiply(new DOMMatrix([a, b, c, d, e, ff])));
          g.imageSmoothingEnabled = false;
          g.drawImage(frameCanvas(f, seg.color, segState.fill), 0, 0);
        }
      }
    }
  }

  private drawFusion(M: DOMMatrix) {
    const im = this.img!, F = this.fusion!;
    if (!im.geo || im.color) return;
    const step = Math.max(1, Math.ceil(Math.max(im.w, im.h) / 320));
    const W = Math.ceil(im.w / step), H = Math.ceil(im.h / step);
    const key = `${im.key}|${F.vol.series.uid}|${F.alpha}|${F.max}|${step}`;
    if (key !== this.fusKey) {
      this.fusKey = key;
      if (this.fus.width !== W || this.fus.height !== H) { this.fus.width = W; this.fus.height = H; }
      const fg = this.fus.getContext('2d')!;
      const id = fg.createImageData(W, H), out = new Uint32Array(id.data.buffer);
      const vol = F.vol, [nx, ny, nz] = vol.dims, d = vol.data, pl = nx * ny;
      const lut = cmapLut('Hot iron')!;
      const { origin, u, v } = im.geo;
      for (let j = 0; j < H; j++) {
        for (let i = 0; i < W; i++) {
          const X = (i + 0.5) * step - 0.5, Y = (j + 0.5) * step - 0.5;
          const p: V3 = [origin[0] + u[0] * X * im.sx + v[0] * Y * im.sy, origin[1] + u[1] * X * im.sx + v[1] * Y * im.sy, origin[2] + u[2] * X * im.sx + v[2] * Y * im.sy];
          const [x, y, z] = toVoxel(vol, p);
          if (x < 0 || y < 0 || z < 0 || x > nx - 1 || y > ny - 1 || z > nz - 1) continue;
          const x0 = Math.min(nx - 2, x | 0), y0 = Math.min(ny - 2, y | 0), z0 = Math.min(Math.max(0, nz - 2), z | 0);
          const fx = x - x0, fy = y - y0, fz = nz > 1 ? z - z0 : 0, o = z0 * pl + y0 * nx + x0, o2 = nz > 1 ? pl : 0;
          const a = d[o] * (1 - fx) + d[o + 1] * fx, b = d[o + nx] * (1 - fx) + d[o + nx + 1] * fx;
          const c = d[o + o2] * (1 - fx) + d[o + o2 + 1] * fx, e = d[o + o2 + nx] * (1 - fx) + d[o + o2 + nx + 1] * fx;
          const val = ((a * (1 - fy) + b * fy) * (1 - fz) + (c * (1 - fy) + e * fy) * fz);
          const t = val / F.max;
          if (t <= 0.04) continue;
          const col = lut[Math.min(255, (t * 255) | 0)] & 0xffffff;
          const al = Math.round(255 * F.alpha * Math.min(1, t * 2.5));
          out[j * W + i] = (al << 24 >>> 0) | col;
        }
      }
      fg.putImageData(id, 0, 0);
    }
    const g = this.g;
    g.setTransform(M.scale(step, step));
    g.imageSmoothingEnabled = true;
    g.drawImage(this.fus, 0, 0);
  }

  private drawLoupe() {
    const [x, y] = this.loupe!;
    const r = 90 * this.dpr, z = 2.5;
    const g = this.g;
    g.save();
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.clip();
    g.fillStyle = '#000'; g.fillRect(x - r, y - r, r * 2, r * 2);
    const M = new DOMMatrix().translate(x, y).scale(z).translate(-x, -y).multiply(this.matrix());
    g.setTransform(M); g.imageSmoothingEnabled = false; g.drawImage(this.off, 0, 0);
    g.restore();
    g.strokeStyle = '#fff'; g.lineWidth = 1.5 * this.dpr; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
  }

  private drawColorBar() {
    const pal = this.img && !this.img.color ? cmapLut(this.cmap) : null;
    if (!pal || !app.overlays) return;
    const g = this.g, d = this.dpr;
    const x = 30 * d, h = Math.min(160 * d, this.canvas.height * 0.3), y0 = this.canvas.height / 2 - h / 2, w = 8 * d;
    for (let i = 0; i < h; i++) { const c = pal[Math.round(255 * (1 - i / h))]; g.fillStyle = `rgb(${c & 255},${(c >> 8) & 255},${(c >> 16) & 255})`; g.fillRect(x, y0 + i, w, 1.5); }
    g.strokeStyle = 'rgba(255,255,255,.5)'; g.lineWidth = 1; g.strokeRect(x, y0, w, h);
    g.fillStyle = '#cfd6dd'; g.font = `${10.5 * d}px Inter, system-ui, sans-serif`; g.textAlign = 'left';
    g.fillText(round(this.wc + this.ww / 2), x + w + 4 * d, y0 + 8 * d); g.fillText(round(this.wc - this.ww / 2), x + w + 4 * d, y0 + h);
  }
  private drawScale() {
    if (!app.overlays || !this.img?.calibrated) return;
    const M = this.matrix();
    const pxPerMm = Math.hypot(M.a, M.b) / this.img.sx;
    const target = this.canvas.width * 0.18 / pxPerMm;
    const nice = [1, 2, 5, 10, 20, 50, 100, 200, 500].find((v) => v >= target) ?? 500;
    const L = nice * pxPerMm;
    const g = this.g, d = this.dpr;
    const x = this.canvas.width - 26 * d, y0 = this.canvas.height / 2 - L / 2;
    g.strokeStyle = '#cfd6dd'; g.lineWidth = 1 * d;
    g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y0 + L);
    for (let i = 0; i <= 10; i++) { const tl = i % 5 === 0 ? 8 : 4; g.moveTo(x, y0 + (L * i) / 10); g.lineTo(x - tl * d, y0 + (L * i) / 10); }
    g.stroke();
    g.fillStyle = '#cfd6dd'; g.font = `${11 * d}px Inter, system-ui, sans-serif`; g.textAlign = 'right';
    g.fillText(nice >= 10 ? `${nice / 10} cm` : `${nice} mm`, x - 10 * d, y0 + L + 14 * d);
  }

  /** Lines where other panes' planes cut this one. */
  private drawRefLines() {
    const im = this.img!;
    if (!im.geo) return;
    const g = this.g, d = this.dpr;
    const others = viewports.filter((v) => v !== this && v.img?.geo && v.img.fr === im.fr && (v.mode === 'mpr' || v.mode === 'stack'));
    if (this.mode === 'mpr' && app.mpr) {
      // crosshair from the other MPR panes
      const c = this.patientToImg(app.mpr.center);
      const [cx, cy] = this.toCanvas(c[0], c[1]);
      for (const o of others) {
        if (o.mode !== 'mpr') continue;
        const dir = cross(o.planeAxes().n, im.geo.n);
        if (len(dir) < 1e-3) continue;
        const dd = norm(dir);
        const pi = this.patientToImg(add(app.mpr.center, mul(dd, 1)));
        let vx = this.toCanvas(pi[0], pi[1])[0] - cx, vy = this.toCanvas(pi[0], pi[1])[1] - cy;
        const l = Math.hypot(vx, vy) || 1; vx /= l; vy /= l;
        const gap = 18 * d, far = Math.hypot(this.canvas.width, this.canvas.height);
        g.strokeStyle = AXIS_COLOR[o.axis]; g.lineWidth = 1.2 * d;
        g.beginPath();
        g.moveTo(cx + vx * gap, cy + vy * gap); g.lineTo(cx + vx * far, cy + vy * far);
        g.moveTo(cx - vx * gap, cy - vy * gap); g.lineTo(cx - vx * far, cy - vy * far);
        g.stroke();
        // round handles: drag one to rotate this line
        if (app.tool === 'crosshair') {
          const R = this.handleR();
          g.fillStyle = '#0b0d0f'; g.lineWidth = 1.6 * d;
          for (const sgn of [1, -1]) { g.beginPath(); g.arc(cx + vx * R * sgn, cy + vy * R * sgn, 5 * d, 0, Math.PI * 2); g.fill(); g.stroke(); }
        }
        // slab boundaries
        if (app.mpr.slab > 0) {
          const nn = o.planeAxes().n;
          g.setLineDash([4 * d, 4 * d]);
          for (const s of [-1, 1]) {
            const q = this.patientToImg(madd(app.mpr.center, nn, (s * app.mpr.slab) / 2));
            const [qx, qy] = this.toCanvas(q[0], q[1]);
            g.beginPath(); g.moveTo(qx - vx * far, qy - vy * far); g.lineTo(qx + vx * far, qy + vy * far); g.stroke();
          }
          g.setLineDash([]);
        }
      }
      return;
    }
    if (!app.refLines) { this.drawCursor(); return; }
    for (const o of others) {
      if (o.mode !== 'stack') continue;
      const og = o.img!.geo!;
      if (Math.abs(dot(og.n, im.geo.n)) > 0.95) continue;
      const W = o.img!.w * o.img!.sx, H = o.img!.h * o.img!.sy;
      const P = [og.origin, madd(og.origin, og.u, W), madd(madd(og.origin, og.u, W), og.v, H), madd(og.origin, og.v, H)];
      const pts: [number, number][] = [];
      for (let i = 0; i < 4; i++) {
        const a = P[i], b = P[(i + 1) % 4];
        const da = dot(sub(a, im.geo.origin), im.geo.n), db = dot(sub(b, im.geo.origin), im.geo.n);
        if ((da <= 0 && db >= 0) || (da >= 0 && db <= 0)) {
          if (da === db) continue;
          const t = da / (da - db);
          const p = add(a, mul(sub(b, a), t));
          const q = this.patientToImg(p);
          pts.push(this.toCanvas(q[0], q[1]));
        }
      }
      if (pts.length >= 2) {
        g.strokeStyle = o === activeVp() ? '#ffd84d' : 'rgba(255,216,77,.55)'; g.lineWidth = 1.2 * d;
        g.beginPath(); g.moveTo(...pts[0]); g.lineTo(...pts[1]); g.stroke();
      }
    }
    this.drawCursor();
  }
  private drawCursor() {
    if (!cursor3d || !this.img?.geo || this.img.fr !== cursor3d.fr) return;
    const q = this.patientToImg(cursor3d.p);
    if (Math.abs(q[2]) > this.img.tol * 3) return;
    const [x, y] = this.toCanvas(q[0], q[1]); const d = this.dpr;
    const g = this.g; g.strokeStyle = '#ff5ad1'; g.lineWidth = 1.5 * d;
    g.beginPath(); g.moveTo(x - 10 * d, y); g.lineTo(x - 3 * d, y); g.moveTo(x + 3 * d, y); g.lineTo(x + 10 * d, y);
    g.moveTo(x, y - 10 * d); g.lineTo(x, y - 3 * d); g.moveTo(x, y + 3 * d); g.lineTo(x, y + 10 * d); g.stroke();
  }

  private drawAnnotations() {
    const list = annotations.list.filter((a) => this.annVisible(a));
    if (this.draft) list.push(this.draft);
    const g = this.g, d = this.dpr;
    g.lineJoin = 'round'; g.lineCap = 'round';
    g.font = `500 ${12.5 * d}px Inter, system-ui, sans-serif`;
    for (const a of list) {
      const P = a.pts.map((p) => { const q = this.patientToImg(p); return this.toCanvas(q[0], q[1]); });
      const sel = a.id === this.selected;
      g.strokeStyle = sel ? ANN_SEL : ANN; g.fillStyle = sel ? ANN_SEL : ANN; g.lineWidth = 1.6 * d;
      const lines: string[] = this.measure(a);
      if (a !== this.draft) a.stats = lines;
      g.beginPath();
      switch (a.kind) {
        case 'length': case 'arrow':
          if (P.length > 1) { g.moveTo(...P[0]); g.lineTo(...P[1]); }
          if (a.kind === 'arrow' && P.length > 1) arrowHead(g, P[1], P[0], 12 * d);
          break;
        case 'angle':
          g.moveTo(...P[0]); for (const p of P.slice(1)) g.lineTo(...p); break;
        case 'cobb':
          if (P.length > 1) { g.moveTo(...P[0]); g.lineTo(...P[1]); }
          if (P.length > 3) { g.moveTo(...P[2]); g.lineTo(...P[3]); }
          break;
        case 'ellipse': if (P.length > 1) this.ellipsePath(a); break;
        case 'rect': if (P.length > 1) this.rectPath(a); break;
        case 'probe': g.arc(P[0][0], P[0][1], 3 * d, 0, Math.PI * 2); break;
        case 'text': break;
        case 'freehand': if (P.length > 1) { g.moveTo(...P[0]); for (const p of P.slice(1)) g.lineTo(...p); if (a !== this.draft) g.closePath(); } break;
        case 'calibrate': if (P.length > 1) { g.moveTo(...P[0]); g.lineTo(...P[1]); } break;
      }
      g.stroke();
      if ((sel || a === this.draft) && a.kind !== 'freehand') for (const p of P) { g.beginPath(); g.arc(p[0], p[1], 3.5 * d, 0, Math.PI * 2); g.stroke(); }
      // label
      const text = a.kind === 'text' ? [a.text ?? ''] : a.kind === 'arrow' && a.text ? [a.text] : lines;
      if (text.length && text[0]) {
        const anchor = a.kind === 'freehand' ? [Math.max(...P.map((p) => p[0])) + 8 * d, Math.min(...P.map((p) => p[1]))]
          : a.kind === 'ellipse' || a.kind === 'rect' ? [Math.max(P[0][0], P[1]?.[0] ?? 0) + 8 * d, Math.min(P[0][1], P[1]?.[1] ?? P[0][1])]
          : a.kind === 'arrow' ? [P[1]?.[0] ?? P[0][0], (P[1]?.[1] ?? P[0][1]) + 16 * d]
          : [P[P.length - 1][0] + 8 * d, P[P.length - 1][1] - 6 * d];
        g.textAlign = 'left';
        text.forEach((t, i) => halo(g, t, anchor[0], anchor[1] + i * 15 * d, sel ? ANN_SEL : ANN, d));
      }
    }
  }
  private ellipsePath(a: Ann) {
    const q = a.pts.map((p) => this.patientToImg(p));
    const cx = (q[0][0] + q[1][0]) / 2, cy = (q[0][1] + q[1][1]) / 2;
    const rx = Math.abs(q[1][0] - q[0][0]) / 2, ry = Math.abs(q[1][1] - q[0][1]) / 2;
    const g = this.g;
    for (let i = 0; i <= 64; i++) {
      const t = (i / 64) * Math.PI * 2;
      const [x, y] = this.toCanvas(cx + rx * Math.cos(t), cy + ry * Math.sin(t));
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    }
  }
  private rectPath(a: Ann) {
    const q = a.pts.map((p) => this.patientToImg(p));
    const c = [[q[0][0], q[0][1]], [q[1][0], q[0][1]], [q[1][0], q[1][1]], [q[0][0], q[1][1]]].map(([x, y]) => this.toCanvas(x, y));
    this.g.moveTo(...c[0]); c.slice(1).forEach((p) => this.g.lineTo(...p)); this.g.closePath();
  }

  /** Measurement readout lines for an annotation on the current image. */
  measure(a: Ann): string[] {
    const im = this.img!;
    const unitMm = im.calibrated;
    const u = (im.image ?? im.series.images[0])?.units ? ' ' + (im.image ?? im.series.images[0])!.units : im.series.modality === 'CT' ? ' HU' : '';
    const dist = (p: V3, q: V3) => {
      if (a.imgKey) { const dx = (q[0] - p[0]) * im.sx, dy = (q[1] - p[1]) * im.sy; return Math.hypot(dx, dy); }
      return len(sub(q, p));
    };
    const fmtL = (mm: number) => unitMm ? (mm >= 100 ? `${(mm / 10).toFixed(1)} cm` : `${mm.toFixed(1)} mm`) + im.spacingNote : `${mm.toFixed(0)} px`;
    switch (a.kind) {
      case 'length': case 'calibrate': return a.pts.length > 1 ? [fmtL(dist(a.pts[0], a.pts[1]))] : [];
      case 'freehand': {
        if (a.pts.length < 3) return [];
        const q = a.pts.map((p) => this.patientToImg(p));
        let A = 0, per = 0;
        for (let i = 0; i < q.length; i++) {
          const j = (i + 1) % q.length;
          A += q[i][0] * q[j][1] - q[j][0] * q[i][1];
          per += Math.hypot((q[j][0] - q[i][0]) * im.sx, (q[j][1] - q[i][1]) * im.sy);
        }
        const areaPx = Math.abs(A) / 2, area = areaPx * im.sx * im.sy;
        const out = [unitMm ? (area >= 100 ? `Area ${(area / 100).toFixed(2)} cm²` : `Area ${area.toFixed(1)} mm²`) : `Area ${areaPx.toFixed(0)} px²`];
        if (!im.color) {
          const poly = q.map((p) => [p[0], p[1]] as [number, number]);
          const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
          let n = 0, sm = 0, s2 = 0, mn = Infinity, mx = -Infinity;
          for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(im.h - 1, Math.ceil(Math.max(...ys))); y++)
            for (let x = Math.max(0, Math.floor(Math.min(...xs))); x <= Math.min(im.w - 1, Math.ceil(Math.max(...xs))); x++) {
              if (!inPoly(x + 0.5, y + 0.5, poly)) continue;
              const v = im.data[y * im.w + x] * im.slope + im.intercept;
              n++; sm += v; s2 += v * v; if (v < mn) mn = v; if (v > mx) mx = v;
            }
          if (n) { const mean = sm / n, sd = Math.sqrt(Math.max(0, s2 / n - mean * mean)); out.push(`Mean ${round(mean)}${u}  SD ${round(sd)}`, `Min ${round(mn)}  Max ${round(mx)}`); }
        }
        if (unitMm) out.push(`Perimeter ${per >= 100 ? (per / 10).toFixed(1) + ' cm' : per.toFixed(1) + ' mm'}`);
        return out;
      }
      case 'angle': {
        if (a.pts.length < 3) return [];
        const v1 = sub(a.pts[0], a.pts[1]), v2 = sub(a.pts[2], a.pts[1]);
        return [`${(Math.acos(Math.max(-1, Math.min(1, dot(v1, v2) / (len(v1) * len(v2) || 1)))) * 180 / Math.PI).toFixed(1)}°`];
      }
      case 'cobb': {
        if (a.pts.length < 4) return [];
        const v1 = sub(a.pts[1], a.pts[0]), v2 = sub(a.pts[3], a.pts[2]);
        let ang = Math.acos(Math.max(-1, Math.min(1, dot(v1, v2) / (len(v1) * len(v2) || 1)))) * 180 / Math.PI;
        if (ang > 90) ang = 180 - ang;
        return [`Cobb ${ang.toFixed(1)}°`];
      }
      case 'probe': {
        const q = this.patientToImg(a.pts[0]);
        const v = this.valueAt(q[0], q[1]);
        return v == null ? [] : [typeof v === 'string' ? v : `${round(v)}${u}`];
      }
      case 'ellipse': case 'rect': {
        if (a.pts.length < 2) return [];
        const q = a.pts.map((p) => this.patientToImg(p));
        const x0 = Math.min(q[0][0], q[1][0]), x1 = Math.max(q[0][0], q[1][0]);
        const y0 = Math.min(q[0][1], q[1][1]), y1 = Math.max(q[0][1], q[1][1]);
        const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) / 2, ry = (y1 - y0) / 2;
        let n = 0, s = 0, s2 = 0, mn = Infinity, mx = -Infinity;
        if (!im.color) {
          for (let y = Math.max(0, Math.ceil(y0 - 0.5)); y <= Math.min(im.h - 1, Math.floor(y1 - 0.5)); y++) {
            for (let x = Math.max(0, Math.ceil(x0 - 0.5)); x <= Math.min(im.w - 1, Math.floor(x1 - 0.5)); x++) {
              if (a.kind === 'ellipse' && rx > 0 && ry > 0) { const ex = (x + 0.5 - cx) / rx, ey = (y + 0.5 - cy) / ry; if (ex * ex + ey * ey > 1) continue; }
              const v = im.data[y * im.w + x] * im.slope + im.intercept;
              n++; s += v; s2 += v * v; if (v < mn) mn = v; if (v > mx) mx = v;
            }
          }
        }
        const areaPx = a.kind === 'ellipse' ? Math.PI * rx * ry : (x1 - x0) * (y1 - y0);
        const area = areaPx * im.sx * im.sy;
        const out = [unitMm ? (area >= 100 ? `Area ${(area / 100).toFixed(2)} cm²` : `Area ${area.toFixed(1)} mm²`) : `Area ${areaPx.toFixed(0)} px²`];
        if (n) {
          const mean = s / n, sd = Math.sqrt(Math.max(0, s2 / n - mean * mean));
          out.push(`Mean ${round(mean)}${u}  SD ${round(sd)}`, `Min ${round(mn)}  Max ${round(mx)}`);
        }
        return out;
      }
      default: return [];
    }
  }

  valueAt(x: number, y: number): number | string | null {
    const im = this.img;
    if (!im) return null;
    const ix = Math.floor(x), iy = Math.floor(y);
    if (ix < 0 || iy < 0 || ix >= im.w || iy >= im.h) return null;
    const i = iy * im.w + ix;
    if (im.color) return `R ${im.data[i * 3]} G ${im.data[i * 3 + 1]} B ${im.data[i * 3 + 2]}`;
    return im.data[i] * im.slope + im.intercept;
  }

  private updateCorners() {
    const C = this.corners;
    const show = app.overlays && (this.mode === 'stack' || this.mode === 'mpr' || this.mode === 'vr');
    this.root.classList.toggle('no-ov', !show);
    const s = this.series;
    if (!s || this.mode === 'empty') { for (const k in C) C[k].textContent = ''; for (const k in this.marks) this.marks[k].textContent = ''; return; }
    const st = s.study;
    if (app.hidePHI) C.tl.textContent = ['Teaching mode', [st.age && st.age.replace(/^0+/, ''), st.sex].filter(Boolean).join('  ')].filter(Boolean).join('\n');
    else C.tl.textContent = [st.patientName, st.patientId && `ID ${st.patientId}`, [fmtDate(st.birthDate), st.age && st.age.replace(/^0+/, ''), st.sex].filter(Boolean).join('  '), st.accession && `Acc ${st.accession}`].filter(Boolean).join('\n');
    const sub = this.mode === 'mpr' ? `${AXIS_NAME[this.axis]} MPR${app.mpr!.slab ? ` · ${app.mpr!.mode.toUpperCase()} ${app.mpr!.slab} mm` : ''}` : this.mode === 'vr' ? '3D volume' : '';
    C.tr.textContent = [st.desc, app.hidePHI ? '' : `${fmtDate(st.date)} ${fmtTime(st.time)}`.trim(), `${s.modality} · Se ${s.number} ${s.desc}`.trim(), sub].filter(Boolean).join('\n');
    if (this.mode === 'vr') { C.bl.textContent = 'Drag to rotate · wheel to zoom'; C.br.textContent = ''; for (const k in this.marks) this.marks[k].textContent = ''; return; }
    const im = this.img;
    const lines: string[] = [];
    if (this.mode === 'stack') {
      lines.push(`Im ${this.index + 1} / ${s.images.length}`);
      const ii = im?.image;
      if (ii?.location != null) lines.push(`Loc ${ii.location.toFixed(1)} mm`);
      if (ii?.thickness) lines.push(`Thk ${ii.thickness.toFixed(1)} mm`);
      const ds = ii?.inst.ds;
      if (ds) {
        const f = (v: number, d = 0) => (isFinite(v) ? v.toFixed(d) : '');
        if (s.modality === 'CT') { const kv = f(ds.num(T.KVP)), ma = f(ds.num(0x00181151)); if (kv || ma) lines.push([kv && `${kv} kV`, ma && `${ma} mA`].filter(Boolean).join('  ')); }
        else if (s.modality === 'MR') { const tr = f(ds.num(0x00180080)), te = f(ds.num(0x00180081)); if (tr || te) lines.push([tr && `TR ${tr}`, te && `TE ${te}`].filter(Boolean).join('  ')); }
      }
    } else if (this.mode === 'mpr') {
      lines.push(`Sl ${this.mprIndex() + 1} / ${this.mprCount()}`);
    }
    if (this.hover && im) {
      const [x, y] = this.hover;
      const v = this.valueAt(x, y);
      if (v != null) lines.push(`(${Math.floor(x)}, ${Math.floor(y)}) ${typeof v === 'number' ? round(v) + ((this.img?.image ?? s.images[0])?.units ? ' ' + (this.img?.image ?? s.images[0])!.units : s.modality === 'CT' ? ' HU' : '') : v}`);
    }
    if (this.fusion) lines.push(`Fused: ${this.fusion.vol.series.modality} 0–${this.fusion.max}${(this.fusion.vol.series.images[0]?.units === 'SUV') ? ' SUV' : ''} · ${Math.round(this.fusion.alpha * 100)}%`);
    if (this.mode === 'stack') for (const sg of segsFor(s).filter((x) => segState.show || x.uid.startsWith('grow:'))) for (const seg of sg.segments) if (seg.visible) lines.push(`■ ${seg.label}${seg.ml >= 0.05 ? ` · ${seg.ml < 10 ? seg.ml.toFixed(1) : Math.round(seg.ml)} ml` : ''}`);
    if (this.cineTimer) lines.push(`Cine ${this.fps} fps`);
    C.bl.textContent = lines.join('\n');
    const pre = im && !im.color && s.modality === 'CT' ? matchPreset(this.ww, this.wc)?.name : '';
    C.br.textContent = im ? [pre || '', !im.color && this.cmap !== 'Grey' ? this.cmap : '', `W ${round(this.ww)}  L ${round(this.wc)}`, `Zoom ${(this.zoomFactor() * 100).toFixed(0)}%`, im.color ? 'Colour' : ''].filter(Boolean).join('\n') : '';
    // orientation markers
    if (im?.geo && app.overlays) {
      const M = this.matrix().inverse();
      const dir = (dx: number, dy: number): V3 => {
        const a = M.transformPoint(new DOMPoint(0, 0)), b = M.transformPoint(new DOMPoint(dx, dy));
        return norm(add(mul(im.geo!.u, (b.x - a.x) * im.sx), mul(im.geo!.v, (b.y - a.y) * im.sy)));
      };
      const r = dir(1, 0), dn = dir(0, 1);
      this.marks.right.textContent = orientLabel(r); this.marks.left.textContent = orientLabel(mul(r, -1));
      this.marks.bottom.textContent = orientLabel(dn); this.marks.top.textContent = orientLabel(mul(dn, -1));
    } else for (const k in this.marks) this.marks[k].textContent = '';
  }
  zoomFactor() {
    if (!this.img) return 1;
    const M = this.matrix();
    return Math.hypot(M.a, M.b) / this.img.sx / this.dpr;
  }

  // ---------- navigation ----------
  scrollBy(n: number) {
    if (this.mode === 'stack') {
      const c = this.series!.images.length;
      const i = Math.max(0, Math.min(c - 1, this.index + n));
      if (i === this.index) return;
      this.index = i; this.render(); this.afterScroll();
    } else if (this.mode === 'mpr') {
      const m = app.mpr!; const { n: nn } = this.planeAxes();
      const step = Math.max(Math.min(...m.vol.sp), 0.1);
      const next = madd(m.center, nn, n * step);
      const vx = toVoxel(m.vol, next);
      if (vx.some((v, i) => v < -0.5 || v > m.vol.dims[i] - 0.5)) return;
      m.center = next; m.version++;
      app.emit('mpr');
    }
  }
  setIndex(i: number) { if (this.mode === 'stack') { this.index = Math.max(0, Math.min(this.series!.images.length - 1, i)); this.render(); this.afterScroll(); } }
  private afterScroll() {
    if (app.syncScroll) syncFrom(this);
    redrawOthers(this);
    this.onchange(this);
  }

  playCine(on = !this.cineTimer) {
    this.stopCine();
    if (!on || this.mode !== 'stack') { this.draw(); return; }
    const tick = () => {
      const c = this.series!.images.length;
      this.index = (this.index + 1) % c; this.render(); redrawOthers(this);
    };
    this.cineShown = true;
    this.cineTimer = window.setInterval(tick, 1000 / this.fps);
    this.draw();
  }
  stopCine() { if (this.cineTimer) { clearInterval(this.cineTimer); this.cineTimer = 0; } }

  // ---------- interaction ----------
  private bind() {
    const c = this.canvas;
    const pts = new Map<number, { x: number; y: number }>();
    let drag: null | { ctx?: boolean; moved?: number; kind: string; x: number; y: number; ww: number; wc: number; zoom: number; panX: number; panY: number; acc: number; ann?: Ann; handle?: number; startP?: V3; orig?: V3[]; ang?: V3; n?: V3; c0?: V3 } = null;
    let pinch: { d: number; zoom: number; mx: number; my: number; panX: number; panY: number } | null = null;
    const pos = (e: PointerEvent | WheelEvent | MouseEvent) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * this.dpr, (e.clientY - r.top) * this.dpr] as [number, number]; };

    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('dblclick', () => this.onmaximize(this));
    c.addEventListener('pointerdown', (e) => {
      this.onactivate(this);
      try { c.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: this.zoom, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, panX: this.panX, panY: this.panY };
        if (drag?.ann && this.draft) this.draft = null;
        drag = null; return;
      }
      if (!this.img) return;
      const [x, y] = pos(e);
      if (e.button === 0 && !e.shiftKey && !e.ctrlKey && !e.metaKey && this.mode === 'stack' && (app.pick || app.tool === 'grow')) {
        const [ix, iy] = this.toImage(x, y);
        const p = this.imgToPatient(ix, iy);
        if (app.pick) app.pick(this, p); else this.ongrow(this, p);
        return;
      }
      let kind: string = app.tool;
      if (e.button === 1 || (e.button === 0 && e.shiftKey)) kind = 'pan';
      else if (e.button === 2) kind = app.tool === 'wl' ? 'zoom' : 'wl';
      else if (e.button === 0 && (e.ctrlKey || e.metaKey)) kind = 'zoom';
      drag = { kind, x, y, ww: this.ww, wc: this.wc, zoom: this.zoom, panX: this.panX, panY: this.panY, acc: 0, ctx: e.button === 2 || (e.button === 0 && e.ctrlKey && !e.metaKey), moved: 0 };
      if (drag.ctx) return;
      if (isAnnTool(kind)) this.annDown(drag, x, y, kind as AnnKind);
      else if (kind === 'crosshair') this.crossDown(drag, x, y);
      else if (kind === 'magnify') { this.loupe = [x, y]; this.draw(); }
      else if (kind === 'wl' || kind === 'zoom' || kind === 'pan' || kind === 'scroll') {
        // a click on an annotation selects it even with navigation tools
        const hit = this.hitTest(x, y);
        if (hit) { this.selected = hit.ann.id; drag.kind = 'moveAnn'; drag.ann = hit.ann; drag.handle = hit.handle; drag.orig = hit.ann.pts.map((p) => [...p] as V3); annotations.snapshot(); this.draw(); }
        else if (this.selected) { this.selected = null; this.draw(); }
      }
    });
    c.addEventListener('pointermove', (e) => {
      if (pts.has(e.pointerId)) pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pts.size >= 2) {
        const [a, b] = [...pts.values()];
        const dd = Math.hypot(a.x - b.x, a.y - b.y);
        this.zoom = Math.max(0.1, Math.min(40, pinch.zoom * dd / pinch.d));
        this.panX = pinch.panX + ((a.x + b.x) / 2 - pinch.mx);
        this.panY = pinch.panY + ((a.y + b.y) / 2 - pinch.my);
        this.draw(); return;
      }
      const [x, y] = pos(e);
      if (this.img) { this.hover = this.toImage(x, y); }
      if (!drag) {
        const hc = this.mprHover(x, y);
        if (c.style.cursor !== hc) c.style.cursor = hc;
        if (this.draft && this.draft.pts.length) { this.updateDraftHover(x, y); }
        else this.draw();
        return;
      }
      const dx = (x - drag.x) / this.dpr, dy = (y - drag.y) / this.dpr;
      drag.moved = Math.max(drag.moved ?? 0, Math.hypot(dx, dy));
      if (drag.ctx && drag.moved < 4) return;
      switch (drag.kind) {
        case 'wl': {
          const range = this.img ? Math.max(1, this.img.max - this.img.min) : 1000;
          const k = Math.max(0.1, range / 1200);
          this.ww = Math.max(1, drag.ww + dx * k * 2); this.wc = drag.wc + dy * k;
          if (app.syncWL) for (const v of viewports) if (v !== this && v.img && !v.img.color && v.series?.modality === this.series?.modality) { v.ww = this.ww; v.wc = this.wc; v.draw(); }
          this.draw(); break;
        }
        case 'pan': this.panX = drag.panX + dx; this.panY = drag.panY + dy; this.draw(); break;
        case 'zoom': this.zoom = Math.max(0.1, Math.min(40, drag.zoom * Math.exp(-dy / 150))); this.draw(); break;
        case 'scroll': {
          // fingers move further than a mouse: on touch, a full-height swipe covers about half the stack
          const touch = e.pointerType === 'touch';
          const hCss = this.canvas.height / this.dpr;
          // dy is the distance from where the drag began; drag.acc counts the slices already moved
          const step = (touch ? Math.max(7, (hCss * 2) / Math.max(10, this.count)) : Math.max(2, 300 / Math.max(10, this.count))) / app.dragSpeed;
          const want = Math.trunc(dy / step);
          if (want !== drag.acc) { this.scrollBy(want - drag.acc); drag.acc = want; }
          break;
        }
        case 'magnify': this.loupe = [x, y]; this.draw(); break;
        case 'crosshair': case 'rotate': case 'slide': this.crossMove(drag, x, y); break;
        default: this.annMove(drag, x, y); break;
      }
    });
    const up = (e: PointerEvent) => {
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      if (!drag) return;
      const [x, y] = pos(e);
      if (drag.ctx && (drag.moved ?? 0) < 4) {
        const hit = this.hitTest(x, y);
        if (hit) { this.selected = hit.ann.id; this.draw(); }
        drag = null;
        this.oncontext(this, e.clientX, e.clientY, hit?.ann.id ?? null);
        return;
      }
      if (drag.kind === 'magnify') { this.loupe = null; this.draw(); }
      else if (isAnnTool(drag.kind) || drag.kind === 'moveAnn') this.annUp(drag, x, y);
      drag = null;
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('pointerleave', () => { this.hover = null; this.updateCorners(); });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (!this.img) return;
      if (e.ctrlKey || e.metaKey) {
        const [x, y] = pos(e);
        const f = Math.exp(-e.deltaY / 400);
        const nz = Math.max(0.1, Math.min(40, this.zoom * f));
        // zoom about pointer
        const cx = this.canvas.width / 2 + this.panX * this.dpr, cy = this.canvas.height / 2 + this.panY * this.dpr;
        const r = nz / this.zoom;
        this.panX += ((x - cx) * (1 - r)) / this.dpr; this.panY += ((y - cy) * (1 - r)) / this.dpr;
        this.zoom = nz; this.draw();
      } else {
        wheelAcc += (e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY) * (app.wheelReverse ? -1 : 1);
        const step = 40;
        if (Math.abs(wheelAcc) >= step || Math.abs(e.deltaY) >= 50) { this.scrollBy(Math.sign(wheelAcc) * Math.max(1, Math.floor(Math.abs(wheelAcc) / step))); wheelAcc = 0; }
      }
    }, { passive: false });
  }

  // --- annotation creation/editing ---
  private hitTest(x: number, y: number): { ann: Ann; handle: number } | null {
    const r = 9 * this.dpr;
    for (const a of [...annotations.list].reverse()) {
      if (!this.annVisible(a)) continue;
      const P = a.pts.map((p) => { const q = this.patientToImg(p); return this.toCanvas(q[0], q[1]); });
      if (a.kind !== 'freehand') for (let i = 0; i < P.length; i++) if (Math.hypot(P[i][0] - x, P[i][1] - y) < r) return { ann: a, handle: i };
      // body hit: segments
      const segs: [number, number][] = a.kind === 'cobb' ? [[0, 1], [2, 3]] : a.kind === 'angle' ? [[0, 1], [1, 2]] : a.kind === 'length' || a.kind === 'arrow' ? [[0, 1]] : [];
      for (const [i, j] of segs) if (P[j] && segDist(x, y, P[i], P[j]) < r) return { ann: a, handle: -1 };
      if ((a.kind === 'ellipse' || a.kind === 'rect') && P.length > 1) {
        const x0 = Math.min(P[0][0], P[1][0]), x1 = Math.max(P[0][0], P[1][0]), y0 = Math.min(P[0][1], P[1][1]), y1 = Math.max(P[0][1], P[1][1]);
        if (x > x0 && x < x1 && y > y0 && y < y1) return { ann: a, handle: -1 };
      }
      if (a.kind === 'text' && Math.hypot(P[0][0] - x, P[0][1] - y) < 40 * this.dpr) return { ann: a, handle: 0 };
      if (a.kind === 'freehand' && inPoly(x, y, P)) return { ann: a, handle: -1 };
    }
    return null;
  }
  /** Patient point under a screen (client) position, for menus. */
  pointAtClient(clientX: number, clientY: number): V3 | null {
    if (!this.img?.geo) return null;
    const r = this.canvas.getBoundingClientRect();
    return this.pointAt((clientX - r.left) * this.dpr, (clientY - r.top) * this.dpr);
  }
  private pointAt(x: number, y: number): V3 {
    const [ix, iy] = this.toImage(x, y);
    return this.imgToPatient(ix, iy);
  }
  private annDown(drag: any, x: number, y: number, kind: AnnKind) {
    const hit = this.hitTest(x, y);
    if (hit && !this.draft) {
      this.selected = hit.ann.id; drag.kind = 'moveAnn'; drag.ann = hit.ann; drag.handle = hit.handle;
      drag.startP = this.pointAt(x, y); drag.orig = hit.ann.pts.map((p: V3) => [...p]);
      annotations.snapshot(); this.draw(); return;
    }
    const p = this.pointAt(x, y);
    if (this.draft && this.draft.kind === kind) {
      const pts = this.draft.pts;
      if (kind === 'cobb' && pts.length === 2 && !this.draftOpen) pts.push(p, p);
      else pts[pts.length - 1] = p;
      this.draftOpen = false;
      drag.ann = this.draft; this.draw(); return;
    }
    const im = this.img!;
    if (kind === 'calibrate' && im.geo) { this.oncalibrated(this); return; }
    this.draft = { id: newId(), kind, pts: [p, p], series: im.series.uid, imgKey: im.geo ? undefined : im.imgKey };
    if (kind === 'probe' || kind === 'text' || kind === 'freehand') this.draft.pts = [p];
    this.draftOpen = false; this.draftWaiting = false;
    drag.ann = this.draft; this.selected = this.draft.id;
    this.draw();
  }
  private annMove(drag: any, x: number, y: number) {
    const p = this.pointAt(x, y);
    if (drag.kind === 'moveAnn') {
      const a: Ann = drag.ann;
      if (drag.handle >= 0) a.pts[drag.handle] = p;
      else if (drag.startP) { const d = sub(p, drag.startP); a.pts = drag.orig.map((q: V3) => add(q, d)); }
      else { drag.startP = p; }
      redrawAll(); return;
    }
    if (!this.draft) return;
    const pts = this.draft.pts;
    if (this.draft.kind === 'freehand') {
      const q = this.patientToImg(pts[pts.length - 1]), [lx, ly] = this.toCanvas(q[0], q[1]);
      if (Math.hypot(lx - x, ly - y) > 3 * this.dpr) pts.push(p);
      this.draw(); return;
    }
    pts[pts.length - 1] = p;
    this.draw();
  }
  private updateDraftHover(x: number, y: number) {
    const d = this.draft!;
    if (this.draftOpen) d.pts[d.pts.length - 1] = this.pointAt(x, y);
    this.draw();
  }
  private annUp(drag: any, x: number, y: number) {
    if (drag.kind === 'moveAnn') { annotations.emit(); return; }
    const d = this.draft;
    if (!d) return;
    const need = POINTS_NEEDED[d.kind];
    const P = d.pts.map((p) => { const q = this.patientToImg(p); return this.toCanvas(q[0], q[1]); });
    const tiny = P.length > 1 && Math.hypot(P[P.length - 1][0] - P[P.length - 2][0], P[P.length - 1][1] - P[P.length - 2][1]) < 4 * this.dpr;
    void need;
    if (d.kind === 'text') {
      this.draft = null;
      this.ontext(this, x / this.dpr, y / this.dpr, (t) => { if (t) { d.text = t; annotations.add(d); } this.draw(); });
      return;
    }
    if (d.kind === 'probe') { this.draft = null; annotations.add(d); return; }
    if (d.kind === 'freehand') { this.draft = null; if (d.pts.length >= 3) annotations.add(d); else this.draw(); return; }
    if (tiny) {
      if (this.draftWaiting) { this.draft = null; this.draw(); return; } // second click on same spot: cancel
      this.draftOpen = true; this.draftWaiting = true; return;
    }
    this.draftWaiting = false;
    if (d.pts.length < need) {
      if (d.kind === 'cobb') { this.draftOpen = false; this.draw(); return; }
      d.pts.push(d.pts[d.pts.length - 1]); this.draftOpen = true; this.draw(); return;
    }
    if (d.kind === 'calibrate') { this.finishCalibrate(d, x, y); return; }
    this.draft = null;
    annotations.add(d);
  }
  private finishCalibrate(d: Ann, x: number, y: number) {
    const im = this.img!;
    const q0 = d.pts[0], q1 = d.pts[1];
    const cur = Math.hypot((q1[0] - q0[0]) * im.sx, (q1[1] - q0[1]) * im.sy);
    this.draw();
    this.ontext(this, x / this.dpr, y / this.dpr, (t) => {
      this.draft = null;
      const k = parseFloat(t.replace(',', '.'));
      if (isFinite(k) && k > 0 && cur > 0) {
        const s = im.series.uid;
        calibration.set(s, (calibration.get(s) ?? 1) * (k / cur));
        this.offKey = ''; this.render();
        this.oncalibrated(this);
      } else this.draw();
    }, { placeholder: 'Known length in mm', number: true });
  }
  cancelDraft() { if (this.draft) { this.draft = null; this.draftOpen = false; this.draftWaiting = false; this.draw(); } }

  // --- crosshair (MPR centre / 3D cursor) ---
  /** Distance (canvas px) from the crosshair centre to the rotate handles. */
  private handleR() { return Math.min(this.canvas.width, this.canvas.height) * 0.3; }
  private crossDown(drag: any, x: number, y: number) {
    if (this.mode === 'mpr' && app.mpr) {
      const hit = this.mprLineAt(x, y);
      if (hit?.handle) { drag.kind = 'rotate'; drag.ang = sub(this.pointAt(x, y), app.mpr.center); return; }
      if (hit) { drag.kind = 'slide'; drag.n = hit.vp.planeAxes().n; drag.startP = this.pointAt(x, y); drag.c0 = app.mpr.center; return; }
    }
    this.crossMove(drag, x, y);
  }
  /** The other pane whose line (or rotate handle) is under canvas point x, y. */
  private mprLineAt(x: number, y: number): { vp: Viewport; handle: boolean } | null {
    const m = app.mpr!;
    const a = this.patientToImg(m.center), A = this.toCanvas(a[0], a[1]);
    const R = this.handleR(), tol = 9 * this.dpr;
    let best: { vp: Viewport; handle: boolean } | null = null, bd = Infinity;
    for (const o of viewports) {
      if (o === this || o.mode !== 'mpr') continue;
      const dir = cross(o.planeAxes().n, this.img!.geo!.n);
      if (len(dir) < 1e-3) continue;
      const b = this.patientToImg(add(m.center, mul(norm(dir), 100)));
      const B = this.toCanvas(b[0], b[1]);
      const vx = B[0] - A[0], vy = B[1] - A[1], l = Math.hypot(vx, vy) || 1;
      for (const sgn of [1, -1]) {
        const hd = Math.hypot(x - (A[0] + (vx / l) * R * sgn), y - (A[1] + (vy / l) * R * sgn));
        if (hd < tol + 4 * this.dpr && hd < bd) { bd = hd; best = { vp: o, handle: true }; }
      }
      const along = Math.abs((x - A[0]) * vx + (y - A[1]) * vy) / l;
      const dist = Math.abs((x - A[0]) * vy - (y - A[1]) * vx) / l;
      if (dist < tol && along > 18 * this.dpr && dist + 2 < bd) { bd = dist + 2; best = { vp: o, handle: false }; }
    }
    return best;
  }
  /** Cursor hint over MPR lines (crosshair tool). */
  mprHover(x: number, y: number): string {
    if (this.mode !== 'mpr' || !app.mpr || app.tool !== 'crosshair' || !this.img?.geo) return '';
    const hit = this.mprLineAt(x, y);
    return hit ? (hit.handle ? 'grab' : 'move') : '';
  }
  private crossMove(drag: any, x: number, y: number) {
    const p = this.pointAt(x, y);
    if (this.mode === 'mpr' && app.mpr) {
      const m = app.mpr;
      if (drag.kind === 'rotate') {
        const n = this.img!.geo!.n;
        const b = sub(p, m.center);
        const a: V3 = drag.ang;
        const ang = Math.atan2(dot(cross(a, b), n), dot(a, b));
        if (Math.abs(ang) > 1e-4) {
          // turn the other panes about this pane's normal: their lines rotate here, this image stays still
          m.P = m.P.map((pl, i) => i === this.axis ? pl : { u: norm(rotate(pl.u, n, ang)), v: norm(rotate(pl.v, n, ang)) });
          drag.ang = b; m.version++; app.emit('mpr');
        }
        return;
      }
      if (drag.kind === 'slide') {
        // slide one line sideways: move the centre along that pane's normal only
        const t = dot(sub(p, drag.startP), drag.n);
        m.center = madd(drag.c0, drag.n, t); m.version++; app.emit('mpr');
        return;
      }
      m.center = p; m.version++; app.emit('mpr');
      return;
    }
    if (!this.img?.geo) return;
    cursor3d = { p, fr: this.img.fr };
    for (const v of viewports) {
      if (v === this || v.mode !== 'stack' || v.series?.frameOfRef !== this.img.fr) continue;
      v.jumpTo(p);
    }
    redrawAll();
  }
  /** Position of the current slice along the series' own normal (mm), for linked scrolling. */
  stackPos(): number | null {
    if (this.mode !== 'stack') return null;
    const n0 = this.series!.images[0]?.geo?.normal, im = this.series!.images[this.index];
    if (!n0 || !im?.geo) return null;
    return dot(im.geo.origin, n0);
  }
  jumpToPos(t: number) {
    if (this.mode !== 'stack') return;
    const n0 = this.series!.images[0]?.geo?.normal;
    if (!n0) return;
    let best = -1, bd = Infinity;
    this.series!.images.forEach((im, i) => { if (!im.geo) return; const d = Math.abs(dot(im.geo.origin, n0) - t); if (d < bd) { bd = d; best = i; } });
    if (best >= 0 && best !== this.index) { this.index = best; this.render(); this.onchange(this); }
  }
  /** Move a stack to the slice closest to patient point p. */
  jumpTo(p: V3) {
    if (this.mode !== 'stack') return;
    let best = -1, bd = Infinity;
    this.series!.images.forEach((im, i) => {
      if (!im.geo) return;
      const d = Math.abs(dot(sub(p, im.geo.origin), im.geo.normal));
      if (d < bd) { bd = d; best = i; }
    });
    if (best >= 0 && best !== this.index) { this.index = best; this.render(); this.onchange(this); }
  }
}

// ---------- module helpers ----------
export const viewports: Viewport[] = [];
let activeRef: Viewport | null = null;
export const activeVp = () => activeRef;
export const setActiveVp = (v: Viewport | null) => { activeRef = v; };
let cursor3d: { p: V3; fr: string } | null = null;
/** Recorded frame rate of a cine loop (ultrasound, angiography), if the file gives one. */
function nativeFps(s: Series): number | null {
  if (s.instances.length !== 1 || s.images.length < 2) return null;
  const ds = s.instances[0].ds;
  const ft = ds.num(T.FrameTime), cr = ds.num(0x00180040), rd = ds.num(0x00082144);
  const f = ft > 0 ? 1000 / ft : cr > 0 ? cr : rd > 0 ? rd : NaN;
  return isFinite(f) ? Math.max(1, Math.min(60, Math.round(f))) : null;
}
let wheelAcc = 0;

export function redrawAll() { for (const v of viewports) v.draw(); }
function redrawOthers(vp: Viewport) { for (const v of viewports) if (v !== vp) v.draw(); }

let anchors: Map<Viewport, number> | null = null;
/** Remember where each stack is now, so linked scrolling keeps these offsets (studies without a shared frame of reference). */
export function relink() {
  anchors = new Map();
  for (const v of viewports) { const p = v.stackPos(); if (p != null) anchors.set(v, p); }
}
function syncFrom(vp: Viewport) {
  if (vp.mode !== 'stack') return;
  const s = vp.series!, im = s.images[vp.index], n0 = s.images[0]?.geo?.normal;
  if (!im?.geo || !n0) return;
  const g = im.geo;
  const c = madd(madd(g.origin, g.row, (im.cols * g.spacing[0]) / 2), g.col, (im.rows * g.spacing[1]) / 2);
  for (const v of viewports) {
    if (v === vp || v.mode !== 'stack') continue;
    const vn = v.series!.images[0]?.geo?.normal;
    if (!vn || Math.abs(dot(vn, n0)) < 0.95) continue;
    if (s.frameOfRef && v.series!.frameOfRef === s.frameOfRef) { v.jumpTo(c); continue; }
    const pa = vp.stackPos(), a0 = anchors?.get(vp), b0 = anchors?.get(v);
    if (pa == null || a0 == null || b0 == null) continue;
    v.jumpToPos(b0 + Math.sign(dot(vn, n0)) * (pa - a0));
  }
}

function volCorner(vol: any, i: number, j: number, k: number): V3 {
  const [nx, ny, nz] = vol.dims;
  let p: V3 = vol.origin;
  p = madd(p, vol.ax[0], i * (nx - 1) * vol.sp[0]);
  p = madd(p, vol.ax[1], j * (ny - 1) * vol.sp[1]);
  return madd(p, vol.kv, k * (nz - 1));
}

function el(tag: string, cls: string) { const e = document.createElement(tag); if (cls) e.className = cls; return e; }
const isAnnTool = (t: string): t is AnnKind => ['length', 'angle', 'cobb', 'ellipse', 'rect', 'probe', 'arrow', 'text', 'freehand', 'calibrate'].includes(t);
function inPoly(x: number, y: number, P: [number, number][]) {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    if ((P[i][1] > y) !== (P[j][1] > y) && x < ((P[j][0] - P[i][0]) * (y - P[i][1])) / (P[j][1] - P[i][1] || 1e-9) + P[i][0]) c = !c;
  }
  return c;
}
const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);
function round(v: number) { return Math.abs(v) >= 100 || Number.isInteger(v) ? Math.round(v).toString() : v.toFixed(1); }
function segDist(x: number, y: number, a: [number, number], b: [number, number]) {
  const vx = b[0] - a[0], vy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * vx + (y - a[1]) * vy) / (vx * vx + vy * vy || 1)));
  return Math.hypot(x - (a[0] + vx * t), y - (a[1] + vy * t));
}
function arrowHead(g: CanvasRenderingContext2D, from: [number, number], to: [number, number], s: number) {
  const ang = Math.atan2(to[1] - from[1], to[0] - from[0]);
  g.moveTo(to[0], to[1]); g.lineTo(to[0] - s * Math.cos(ang - 0.45), to[1] - s * Math.sin(ang - 0.45));
  g.moveTo(to[0], to[1]); g.lineTo(to[0] - s * Math.cos(ang + 0.45), to[1] - s * Math.sin(ang + 0.45));
}
function halo(g: CanvasRenderingContext2D, t: string, x: number, y: number, color: string, d: number) {
  g.lineWidth = 3 * d; g.strokeStyle = 'rgba(0,0,0,.85)'; g.strokeText(t, x, y);
  g.fillStyle = color; g.fillText(t, x, y);
}
export function fmtDate(d: string) {
  if (!/^\d{8}$/.test(d)) return d;
  const m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+d.slice(4, 6) - 1] ?? '';
  return `${+d.slice(6, 8)} ${m} ${d.slice(0, 4)}`;
}
export function fmtTime(t: string) { return /^\d{4}/.test(t) ? `${t.slice(0, 2)}:${t.slice(2, 4)}` : ''; }
