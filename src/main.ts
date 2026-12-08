import './styles.css';
import { unzip } from 'fflate';
import { Library, Series, Image, getFrame, tryParse, fmtPN } from './model';
import { Viewport, viewports, activeVp, setActiveVp, redrawAll, fmtDate } from './viewport';
import { app, PRESETS, Tool } from './state';
import { icon } from './icons';
import { h, menu, menuItem, closeMenu, showToast, isTyping } from './ui';
import { annotations, KIND_LABEL } from './annotations';
import { tagDialog, anonDialog, exportDialog, helpDialog } from './dialogs';
import { buildVolume, canBuildVolume, volumeCenter, Volume } from './volume';
import { saveFile, setToast, desktopInstall } from './platform';
import { VRView } from './vr';
import { DicomFile } from './dicom/parser';

setToast(showToast);
const lib = new Library();
const $ = (id: string) => document.getElementById(id)!;
const grid = $('grid');
let rows = 1, cols = 1;
let saved: { rows: number; cols: number } | null = null; // for maximise
let mprSaved: { rows: number; cols: number; series?: Series; index: number }[] | null = null;

// ---------------- viewports & layout ----------------
function makeViewport() {
  const v = new Viewport();
  v.onactivate = (x) => activate(x);
  v.onmaximize = (x) => toggleMax(x);
  v.onchange = () => { updateEmptyHints(); if (v === activeVp()) { renderMeasures(); markShown(); loadNotes(); } else markShown(); };
  v.ontext = textPrompt;
  v.root.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('text/x-series')) { e.preventDefault(); v.root.classList.add('drop-target'); } });
  v.root.addEventListener('dragleave', () => v.root.classList.remove('drop-target'));
  v.root.addEventListener('drop', (e) => {
    const uid = e.dataTransfer?.getData('text/x-series');
    v.root.classList.remove('drop-target');
    if (!uid) return;
    e.preventDefault(); e.stopPropagation();
    const s = lib.allSeries.find((x) => x.uid === uid);
    if (s) { exitMprIfNeeded(); v.setSeries(s); activate(v); }
  });
  return v;
}

function setLayout(r: number, c: number) {
  rows = r; cols = c;
  const n = r * c;
  while (viewports.length < n) viewports.push(makeViewport());
  grid.style.gridTemplateRows = `repeat(${r}, minmax(0,1fr))`;
  grid.style.gridTemplateColumns = `repeat(${c}, minmax(0,1fr))`;
  grid.textContent = '';
  viewports.forEach((v, i) => { if (i < n) grid.appendChild(v.root); else v.stopCine(); });
  if (!activeVp() || viewports.indexOf(activeVp()!) >= n) activate(viewports[0]);
  requestAnimationFrame(() => viewports.slice(0, n).forEach((v) => v.resize()));
  updateEmptyHints();
}
const visible = () => viewports.slice(0, rows * cols);

function activate(v: Viewport) {
  if (activeVp() === v) return;
  activeVp()?.root.classList.remove('active');
  setActiveVp(v);
  v.root.classList.add('active');
  renderMeasures(); markShown(); loadNotes(); updateToolbar();
}

function toggleMax(v: Viewport) {
  if (app.mpr) return;
  if (saved) {
    const s = saved; saved = null;
    const from = (v as any)._maxFrom ?? 0;
    if (viewports[0] === v) { viewports.splice(0, 1); viewports.splice(from, 0, v); }
    setLayout(s.rows, s.cols);
  } else if (rows * cols > 1) {
    saved = { rows, cols };
    const i = viewports.indexOf(v);
    (v as any)._maxFrom = i;
    viewports.splice(i, 1); viewports.unshift(v);
    setLayout(1, 1);
  }
}

function updateEmptyHints() {
  for (const v of visible()) {
    let hint = v.root.querySelector('.hint') as HTMLElement | null;
    if (v.mode === 'empty') {
      if (!hint) { hint = h('div', { class: 'hint' }); v.root.appendChild(hint); }
      hint.textContent = lib.studies.length ? 'Drag a series here, or click one in the list' : 'Open or drop DICOM files to begin';
    } else hint?.remove();
  }
}

// ---------------- toolbar ----------------
interface TB { id: string; label: string; icon: string; tip: string; tool?: Tool; run?: (b: HTMLElement) => void; }
const TOOLS: (TB | '|')[] = [
  { id: 'wl', label: 'Window', icon: 'wl', tip: 'Window / level (W)', tool: 'wl' },
  { id: 'pan', label: 'Pan', icon: 'pan', tip: 'Pan (P)', tool: 'pan' },
  { id: 'zoom', label: 'Zoom', icon: 'zoom', tip: 'Zoom (Z)', tool: 'zoom' },
  { id: 'scroll', label: 'Scroll', icon: 'scroll', tip: 'Scroll slices (S)', tool: 'scroll' },
  { id: 'magnify', label: 'Loupe', icon: 'magnify', tip: 'Magnifier (M)', tool: 'magnify' },
  '|',
  { id: 'length', label: 'Length', icon: 'length', tip: 'Length (L)', tool: 'length' },
  { id: 'angle', label: 'Angle', icon: 'angle', tip: 'Angle (A)', tool: 'angle' },
  { id: 'ellipse', label: 'Ellipse', icon: 'ellipse', tip: 'Ellipse ROI: area, mean, SD (E)', tool: 'ellipse' },
  { id: 'rect', label: 'Rectangle', icon: 'rect', tip: 'Rectangle ROI (R)', tool: 'rect' },
  { id: 'more', label: 'More', icon: 'probe', tip: 'Cobb angle, probe, arrow, text', run: (b) => moreMenu(b) },
  { id: 'crosshair', label: 'Crosshair', icon: 'crosshair', tip: 'Crosshair: link a point across views; rotate MPR planes (X)', tool: 'crosshair' },
  '|',
  { id: 'presets', label: 'Presets', icon: 'presets', tip: 'Window presets (1–9, 0)', run: (b) => presetsMenu(b) },
  { id: 'invert', label: 'Invert', icon: 'invert', tip: 'Invert (I)', run: () => withVp((v) => { v.invert = !v.invert; v.draw(); }) },
  { id: 'orient', label: 'Orient', icon: 'rotate', tip: 'Rotate and flip', run: (b) => orientMenu(b) },
  { id: 'reset', label: 'Reset', icon: 'reset', tip: 'Reset view (F)', run: () => withVp((v) => v.resetView()) },
  { id: 'cine', label: 'Cine', icon: 'play', tip: 'Play / stop cine (Space)', run: (b) => cineMenu(b) },
  '|',
  { id: 'layout', label: 'Layout', icon: 'layout', tip: 'Viewport layout', run: (b) => layoutMenu(b) },
  { id: 'mpr', label: 'MPR', icon: 'mpr', tip: 'Multiplanar reformat: axial, coronal, sagittal + 3D', run: () => toggleMpr() },
  { id: 'vr', label: '3D', icon: 'vr', tip: '3D volume rendering in the active viewport', run: () => show3D() },
  '|',
  { id: 'tags', label: 'Tags', icon: 'tags', tip: 'DICOM tag browser (T)', run: () => { const i = activeImage(); if (i) tagDialog(i.inst); else { const s = activeVp()?.series; if (s) tagDialog(s.instances[0]); else showToast('Show an image first'); } } },
  { id: 'anon', label: 'Anonymise', icon: 'anon', tip: 'Anonymise and export DICOM', run: () => anonDialog(lib, activeVp()?.series, activeVp(), (f) => loadBuffers(f.map((x) => ({ name: x.path, bytes: x.bytes })), 'Anonymised copy')) },
  { id: 'export', label: 'Export', icon: 'export', tip: 'Save images, video, DICOM or measurements', run: () => exportDialog(activeVp()) },
  '|',
  { id: 'undo', label: 'Undo', icon: 'undo', tip: 'Undo measurement change (Ctrl+Z)', run: () => annotations.undo() },
  { id: 'settings', label: 'Options', icon: 'settings', tip: 'Display and sync options', run: (b) => settingsMenu(b) },
  { id: 'help', label: 'Help', icon: 'help', tip: 'Shortcuts', run: () => helpDialog() },
];
const toolsEl = $('tools');
const tbButtons = new Map<string, HTMLButtonElement>();
for (const t of TOOLS) {
  if (t === '|') { toolsEl.appendChild(h('div', { class: 'sep' })); continue; }
  const b = h('button', { class: 'tb', id: 'tb-' + t.id, title: t.tip, 'aria-label': t.tip, html: icon(t.icon) + `<span>${t.label}</span>` }) as HTMLButtonElement;
  b.onclick = () => { if (t.tool) setTool(t.tool); else t.run?.(b); };
  if (t.tool) b.setAttribute('aria-pressed', 'false');
  tbButtons.set(t.id, b);
  toolsEl.appendChild(b);
}
// MPR slab controls (shown while in MPR)
const slabEl = h('div', { class: 'slab', hidden: true, role: 'group', 'aria-label': 'MPR slab' },
  h('span', {}, 'Slab thickness'),
  h('select', { id: 'slab-mm', 'aria-label': 'Slab thickness', onchange: (e: Event) => { if (app.mpr) { app.mpr.slab = +(e.target as HTMLSelectElement).value; app.mpr.version++; app.emit('mpr'); } } },
    ...[0, 2, 5, 10, 20, 40].map((v) => h('option', { value: String(v) }, v ? `${v} mm` : 'Thin'))),
  h('select', { id: 'slab-mode', 'aria-label': 'Slab mode', onchange: (e: Event) => { if (app.mpr) { app.mpr.mode = (e.target as HTMLSelectElement).value as any; app.mpr.version++; app.emit('mpr'); } } },
    h('option', { value: 'mip' }, 'MIP'), h('option', { value: 'minip' }, 'MinIP'), h('option', { value: 'avg' }, 'Average')));
$('main').appendChild(slabEl);
slabEl.append(h('button', { class: 'btn', onclick: () => exitMpr() }, 'Exit MPR'));

function setTool(t: Tool) {
  app.tool = t;
  for (const v of viewports) v.cancelDraft();
  updateToolbar();
}
function updateToolbar() {
  for (const t of TOOLS) if (t !== '|' && t.tool) { const b = tbButtons.get(t.id)!; const on = app.tool === t.tool; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
  tbButtons.get('mpr')!.classList.toggle('on', !!app.mpr);
  const mt = MORE.find((t) => t.tool === app.tool);
  const mb = tbButtons.get('more')!;
  mb.classList.toggle('on', !!mt);
  mb.innerHTML = icon(mt?.icon ?? 'probe') + `<span>${mt ? mt.label.split(' ')[0] : 'More'}</span>`;
  const v = activeVp();
  const cine = tbButtons.get('cine')!;
  cine.innerHTML = icon(v?.cineTimer ? 'pause' : 'play') + '<span>Cine</span>';
  slabEl.hidden = !app.mpr;
}
const withVp = (f: (v: Viewport) => void) => { const v = activeVp(); if (v && (v.mode === 'stack' || v.mode === 'mpr')) f(v); };
const activeImage = (): Image | undefined => { const v = activeVp(); return v?.mode === 'stack' ? v.series?.images[v.index] : undefined; };

const MORE: { tool: Tool; label: string; icon: string; key?: string }[] = [
  { tool: 'cobb', label: 'Cobb angle', icon: 'cobb', key: 'C' }, { tool: 'probe', label: 'Probe value', icon: 'probe', key: 'V' },
  { tool: 'arrow', label: 'Arrow', icon: 'arrow' }, { tool: 'text', label: 'Text label', icon: 'text' },
];
function moreMenu(b: HTMLElement) {
  menu(b, (m) => { for (const t of MORE) m.append(menuItem(t.label, () => setTool(t.tool), { key: t.key, on: app.tool === t.tool })); });
}
function orientMenu(b: HTMLElement) {
  menu(b, (m) => m.append(
    menuItem('Rotate right', () => withVp((v) => { v.rot = (v.rot + 90) % 360; v.draw(); }), { key: ']' }),
    menuItem('Rotate left', () => withVp((v) => { v.rot = (v.rot + 270) % 360; v.draw(); }), { key: '[' }),
    menuItem('Flip horizontal', () => withVp((v) => { v.flipH = !v.flipH; v.draw(); }), { key: 'H' }),
    menuItem('Flip vertical', () => withVp((v) => { v.flipV = !v.flipV; v.draw(); }), { key: 'J' }),
  ));
}
function presetsMenu(b: HTMLElement) {
  menu(b, (m) => {
    m.append(menuItem('Default (from file)', () => applyPreset('0'), { key: '0' }), menuItem('Full range', () => applyPreset('9'), { key: '9' }), h('hr'));
    for (const p of PRESETS) m.append(menuItem(`${p.name}  ${p.ww}/${p.wc}`, () => applyPreset(p.key), { key: p.key }));
  });
}
function applyPreset(k: string) {
  withVp((v) => {
    if (!v.img) return;
    if (k === '0') { v.ww = v.img.ww; v.wc = v.img.wc; if (v.mode === 'mpr') { v.ww = app.mpr!.vol.ww; v.wc = app.mpr!.vol.wc; } }
    else if (k === '9') { v.ww = Math.max(1, v.img.max - v.img.min); v.wc = (v.img.max + v.img.min) / 2; }
    else { const p = PRESETS.find((x) => x.key === k); if (!p) return; v.ww = p.ww; v.wc = p.wc; }
    if (app.syncWL || v.mode === 'mpr') for (const o of visible()) if (o !== v && o.img && !o.img.color && o.series?.modality === v.series?.modality) { o.ww = v.ww; o.wc = v.wc; o.draw(); }
    v.draw();
  });
}
function cineMenu(b: HTMLElement) {
  const v = activeVp();
  if (!v || v.mode !== 'stack') { showToast('Cine plays image stacks'); return; }
  menu(b, (m) => {
    m.append(menuItem(v.cineTimer ? 'Stop' : 'Play', () => { v.playCine(); updateToolbar(); }, { key: 'Space' }), h('hr'));
    for (const f of [5, 10, 15, 24, 30, 60]) m.append(menuItem(`${f} frames / s`, () => { v.fps = f; if (v.cineTimer) v.playCine(true); v.draw(); }, { on: v.fps === f }));
  });
}
function layoutMenu(b: HTMLElement) {
  menu(b, (m) => {
    const pick = h('div', { class: 'layout-pick' });
    for (const [r, c] of [[1, 1], [1, 2], [2, 1], [2, 2], [1, 3], [2, 3], [3, 2], [3, 3], [1, 4]]) {
      const btn = h('button', { title: `${r} × ${c}`, 'aria-label': `${r} by ${c}`, style: { gridTemplateColumns: `repeat(${c},1fr)`, gridTemplateRows: `repeat(${r},1fr)` } });
      for (let i = 0; i < r * c; i++) btn.appendChild(h('i'));
      btn.onclick = () => { closeMenu(); exitMprIfNeeded(); saved = null; setLayout(r, c); fillEmpty(); };
      pick.appendChild(btn);
    }
    m.append(pick);
  });
}
function settingsMenu(b: HTMLElement) {
  const t = (label: string, key: 'refLines' | 'syncScroll' | 'syncWL' | 'overlays' | 'smooth', kbd?: string) =>
    menuItem(label, () => { (app as any)[key] = !app[key]; redrawAll(); }, { on: app[key], key: kbd });
  menu(b, (m) => m.append(
    t('Reference lines', 'refLines'), t('Link scrolling (same position)', 'syncScroll'), t('Link window / level', 'syncWL'),
    t('Overlay text', 'overlays', 'O'), t('Smooth interpolation', 'smooth'), h('hr'),
    menuItem('Delete measurements on this series', () => { const s = activeVp()?.series; if (s) annotations.clearSeries(s.uid); }),
    menuItem('Delete all measurements', () => annotations.clearSeries()),
    h('hr'),
    menuItem('Load demo studies', () => loadDemo()),
  ));
}

// ---------------- MPR & 3D ----------------
const volCache = new Map<string, Promise<Volume>>();
function getVolume(s: Series): Promise<Volume> {
  let p = volCache.get(s.uid);
  if (!p) {
    const t = h('span');
    showProgress(0, 'Building volume…');
    p = buildVolume(s, (f) => showProgress(f, 'Building volume…'));
    p.then(() => hideProgress(), () => hideProgress());
    volCache.set(s.uid, p);
    while (volCache.size > 2) volCache.delete(volCache.keys().next().value!);
    p.catch(() => volCache.delete(s.uid));
    void t;
  }
  return p;
}
async function toggleMpr() {
  if (app.mpr) { exitMpr(); return; }
  const v = activeVp();
  const s = v?.series;
  if (!s || (v!.mode !== 'stack')) { showToast('Show a CT or MR series first'); return; }
  const why = canBuildVolume(s);
  if (why) { showToast(why, 'err'); return; }
  let vol: Volume;
  try { vol = await getVolume(s); } catch (e: any) { showToast(e.message, 'err'); return; }
  for (const w of vol.warnings) showToast(w);
  mprSaved = visible().map((x) => ({ rows, cols, series: x.mode === 'stack' ? x.series : undefined, index: x.index }));
  const center = v!.img?.geo ? v!.imgToPatient(v!.img.w / 2, v!.img.h / 2) : volumeCenter(vol);
  // keep the slice the user was looking at
  const c = volumeCenter(vol);
  app.mpr = { vol, center: [c[0], c[1], center[2]], X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1], slab: 0, mode: 'mip', version: 0 };
  ($('slab-mm') as HTMLSelectElement).value = '0';
  saved = null;
  setLayout(2, 2);
  viewports[0].setMpr(0); viewports[1].setMpr(1); viewports[2].setMpr(2);
  const vr = new VRView(vol);
  viewports[3].setExtra(vr, s);
  activate(viewports[0]);
  setTool('crosshair');
  updateToolbar();
}
function exitMpr() {
  const sv = mprSaved; mprSaved = null;
  for (const v of viewports) if (v.mode === 'mpr' || v.mode === 'vr') v.clear();
  app.mpr = null;
  if (sv?.length) {
    setLayout(sv[0].rows, sv[0].cols);
    sv.forEach((x, i) => { if (x.series) viewports[i].setSeries(x.series, x.index); else viewports[i].clear(); });
  }
  if (app.tool === 'crosshair') setTool('wl');
  updateToolbar(); updateEmptyHints();
}
function exitMprIfNeeded() { if (app.mpr) exitMpr(); }
async function show3D() {
  const v = activeVp();
  const s = v?.series;
  if (!v || !s || s.kind !== 'image') { showToast('Show a CT or MR series first'); return; }
  if (v.mode === 'vr') return;
  const why = canBuildVolume(s);
  if (why) { showToast(why, 'err'); return; }
  try {
    const vol = await getVolume(s);
    v.setExtra(new VRView(vol), s);
  } catch (e: any) { showToast(e.message, 'err'); }
}
app.listeners.add((w) => { if (w === 'mpr') for (const v of visible()) { if (v.mode === 'mpr') v.render(); } });

// ---------------- study browser ----------------
const studiesEl = $('studies');
const thumbs = new Map<string, HTMLCanvasElement>();
function renderStudies() {
  studiesEl.textContent = '';
  if (!lib.studies.length) {
    studiesEl.append(h('div', { class: 'empty-studies' },
      h('b', {}, 'No studies open'),
      h('span', {}, 'Open DICOM files or a folder, drop them anywhere on this window, or try the demo studies.'),
      h('button', { class: 'btn', onclick: () => loadDemo() }, 'Load demo studies')));
    updateEmptyHints();
    return;
  }
  for (const st of lib.studies) {
    const g = h('div', { class: 'series-grid' });
    for (const s of st.series) {
      const n = s.kind === 'image' ? s.images.length : s.instances.length;
      const b = h('button', { class: 'se', draggable: 'true', title: `${s.modality} ${s.desc || ''} – ${n} image(s)`, 'data-uid': s.uid },
        thumbFor(s), h('span', { class: 'n' }, String(n)),
        h('span', { class: 'cap' }, h('b', {}, s.modality), ' ', s.desc || `Series ${s.number}`));
      b.onclick = () => { exitMprIfNeeded(); const v = activeVp() ?? viewports[0]; v.setSeries(s); updateEmptyHints(); closeSide(); };
      b.ondragstart = (e) => { e.dataTransfer!.setData('text/x-series', s.uid); e.dataTransfer!.effectAllowed = 'copy'; };
      g.appendChild(b);
    }
    const x = h('button', { class: 'x', title: 'Close study', 'aria-label': 'Close study' }, '×');
    x.onclick = () => closeStudy(st.uid, !!st.demo);
    studiesEl.append(h('div', { class: 'study', 'data-uid': st.uid },
      h('div', { class: 'study-h' }, h('b', {}, fmtPN(st.patientName) || 'Unnamed patient'), x,
        h('span', { class: 'muted' }, [st.patientId, fmtDate(st.birthDate), st.sex].filter(Boolean).join(' · ') || '—'),
        h('span', { class: 'muted' }, [fmtDate(st.date), st.desc].filter(Boolean).join(' · ') || 'Study')),
      g));
  }
  markShown(); updateEmptyHints();
}
function thumbFor(s: Series): HTMLElement {
  const c = thumbs.get(s.uid);
  if (c) return c;
  if (s.kind !== 'image') return h('div', { class: 'ph' }, s.kind === 'sr' ? 'Report' : s.kind === 'pdf' ? 'PDF' : s.modality);
  const cv = h('canvas', { width: 128, height: 128 }) as HTMLCanvasElement;
  thumbs.set(s.uid, cv);
  const im = s.images[Math.floor(s.images.length / 2)];
  getFrame(im).then((f) => {
    const g = cv.getContext('2d')!;
    const tmp = h('canvas', { width: f.w, height: f.h }) as HTMLCanvasElement;
    const tg = tmp.getContext('2d')!;
    const id = tg.createImageData(f.w, f.h);
    const n = f.w * f.h;
    if (f.color) { for (let i = 0; i < n; i++) { id.data[i * 4] = f.data[i * 3]; id.data[i * 4 + 1] = f.data[i * 3 + 1]; id.data[i * 4 + 2] = f.data[i * 3 + 2]; id.data[i * 4 + 3] = 255; } }
    else {
      const lo = f.min * im.slope + im.intercept, hi = f.max * im.slope + im.intercept;
      const ww = im.ww ?? Math.max(1, hi - lo), wc = im.wc ?? (hi + lo) / 2;
      for (let i = 0; i < n; i++) {
        let y = ((f.data[i] * im.slope + im.intercept - wc) / ww + 0.5) * 255;
        y = y < 0 ? 0 : y > 255 ? 255 : y; if (im.mono1) y = 255 - y;
        id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = y; id.data[i * 4 + 3] = 255;
      }
    }
    tg.putImageData(id, 0, 0);
    const sx = im.spacing?.[0] ?? 1, sy = im.spacing?.[1] ?? 1;
    const W = f.w * sx, H = f.h * sy, k = 128 / Math.max(W, H);
    g.fillStyle = '#000'; g.fillRect(0, 0, 128, 128);
    g.imageSmoothingQuality = 'high';
    g.drawImage(tmp, (128 - W * k) / 2, (128 - H * k) / 2, W * k, H * k);
  }).catch(() => { const g = cv.getContext('2d')!; g.fillStyle = '#9aa4ae'; g.font = '12px Inter'; g.textAlign = 'center'; g.fillText('Unsupported', 64, 64); });
  return cv;
}
function markShown() {
  const shown = new Set(visible().map((v) => v.series?.uid).filter(Boolean));
  studiesEl.querySelectorAll<HTMLElement>('.se').forEach((b) => b.classList.toggle('shown', shown.has(b.dataset.uid!)));
  const act = activeVp()?.series?.study.uid;
  studiesEl.querySelectorAll<HTMLElement>('.study').forEach((b) => b.classList.toggle('active', b.dataset.uid === act));
}
function closeStudy(uid: string, demo: boolean) {
  exitMprIfNeeded();
  for (const v of viewports) if (v.series?.study.uid === uid) v.clear();
  const st = lib.studies.find((s) => s.uid === uid);
  st?.series.forEach((s) => { thumbs.delete(s.uid); volCache.delete(s.uid); annotations.list = annotations.list.filter((a) => a.series !== s.uid); });
  lib.removeStudy(uid);
  if (demo) try { localStorage.setItem('lb.noDemo', '1'); } catch { /* ignore */ }
  renderStudies(); renderMeasures();
}

// ---------------- measurements panel ----------------
const measuresEl = $('measures');
function renderMeasures() {
  measuresEl.textContent = '';
  const v = activeVp();
  const s = v?.series;
  const list = annotations.list.filter((a) => !s || a.series === s.uid);
  if (!list.length) {
    measuresEl.append(h('p', { class: 'muted small' }, 'No measurements on this series yet. Pick Length, Angle, Ellipse or another tool and drag on the image.'));
    return;
  }
  for (const a of list) {
    const del = h('button', { 'aria-label': 'Delete measurement', title: 'Delete' }, '×');
    del.onclick = (e) => { e.stopPropagation(); annotations.remove(a.id); };
    const row = h('div', { class: 'mrow' + (v?.selected === a.id ? ' sel' : ''), role: 'button', tabindex: '0' }, h('b', {}, KIND_LABEL[a.kind]), del,
      h('span', { class: 'v' }, a.kind === 'text' || a.kind === 'arrow' ? a.text ?? '' : (a.stats ?? []).join('\n') || 'Scroll to its slice to compute'));
    row.onclick = () => {
      if (!v) return;
      v.selected = a.id;
      if (!a.imgKey && v.mode === 'stack') v.jumpTo(a.pts[0]);
      if (a.imgKey && v.mode === 'stack') { const i = v.series!.images.findIndex((x) => x.id === a.imgKey); if (i >= 0) v.setIndex(i); }
      v.draw(); renderMeasures();
    };
    measuresEl.append(row);
  }
}
annotations.on(() => { redrawAll(); setTimeout(renderMeasures, 30); });

// ---------------- notes ----------------
const notes = $('notes') as HTMLTextAreaElement;
function loadNotes() {
  const st = activeVp()?.series?.study;
  $('notes-for').textContent = st ? `Notes for ${fmtPN(st.patientName) || 'this study'}, saved in this browser.` : 'Show a study to write notes about it.';
  notes.disabled = !st;
  try { notes.value = st ? localStorage.getItem('lb.notes.' + st.uid) ?? '' : ''; } catch { notes.value = ''; }
}
notes.oninput = () => { const st = activeVp()?.series?.study; if (st) try { localStorage.setItem('lb.notes.' + st.uid, notes.value); } catch { /* storage unavailable */ } };
$('notes-save').onclick = () => saveFile('notes.txt', notes.value, 'text/plain');

// ---------------- tabs & side drawer ----------------
document.querySelectorAll<HTMLElement>('.tab').forEach((t) => t.onclick = () => {
  document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('on', x === t));
  document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('on', p.id === 'pane-' + t.dataset.tab));
  if (t.dataset.tab === 'measures') renderMeasures();
});
const side = $('side');
$('btn-side').innerHTML = icon('menu');
$('btn-side').onclick = () => side.classList.toggle('open');
const closeSide = () => side.classList.remove('open');

// ---------------- text annotation input ----------------
function textPrompt(v: Viewport, x: number, y: number, done: (t: string) => void) {
  const inp = h('input', { class: 'inp', placeholder: 'Label', 'aria-label': 'Label text', style: { width: '200px' } }) as HTMLInputElement;
  const pop = h('div', { class: 'text-pop', style: { left: `${Math.min(x, v.root.clientWidth - 280)}px`, top: `${Math.min(y, v.root.clientHeight - 60)}px` } }, inp,
    h('button', { class: 'btn primary', onclick: () => finish(inp.value) }, 'Add'));
  const finish = (t: string) => { pop.remove(); done(t.trim()); };
  inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') finish(inp.value); if (e.key === 'Escape') finish(''); };
  v.root.appendChild(pop);
  setTimeout(() => inp.focus());
}

// ---------------- loading ----------------
const prog = $('progress');
function showProgress(f: number, label: string) { prog.hidden = false; (prog.querySelector('i') as HTMLElement).style.width = `${Math.round(f * 100)}%`; prog.querySelector('span')!.textContent = label; }
function hideProgress() { prog.hidden = true; }

interface Buf { name: string; bytes: Uint8Array; file?: File }
async function expand(items: Buf[]): Promise<Buf[]> {
  const out: Buf[] = [];
  for (const it of items) {
    const b = it.bytes;
    if (b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) {
      const entries = await new Promise<Record<string, Uint8Array>>((res, rej) => unzip(b, (err, d) => (err ? rej(err) : res(d))));
      out.push(...await expand(Object.entries(entries).filter(([n, d]) => !n.endsWith('/') && d.byteLength > 0 && !n.includes('__MACOSX')).map(([n, d]) => ({ name: n, bytes: d }))));
    } else out.push(it);
  }
  return out;
}
async function loadFileList(files: File[]) {
  if (!files.length) return;
  const bufs: Buf[] = [];
  let i = 0;
  for (const f of files) {
    if (f.size < 132 && !/\.dcm$/i.test(f.name)) continue;
    bufs.push({ name: (f as any).webkitRelativePath || f.name, bytes: new Uint8Array(await f.arrayBuffer()), file: f });
    if (++i % 25 === 0) showProgress((i / files.length) * 0.5, `Reading ${i} of ${files.length} files`);
  }
  await loadBuffers(bufs);
}
async function loadBuffers(raw: Buf[], label?: string) {
  showProgress(0.5, 'Reading files…');
  let bufs: Buf[];
  try { bufs = await expand(raw); } catch (e: any) { hideProgress(); showToast(`Could not open archive: ${e?.message ?? e}`, 'err'); return; }
  let added = 0, skipped = 0, dup = 0;
  const before = new Set(lib.studies.map((s) => s.uid));
  for (let i = 0; i < bufs.length; i++) {
    const f = tryParse(bufs[i].bytes, bufs[i].name);
    if (!f) { skipped++; continue; }
    const r = lib.addFile(f, bufs[i].file ?? null);
    if (r === 'added') added++; else if (r === 'duplicate') dup++; else skipped++;
    if (i % 40 === 0) { showProgress(0.5 + (i / bufs.length) * 0.5, `Indexing ${i + 1} of ${bufs.length}`); await new Promise((r) => setTimeout(r)); }
  }
  hideProgress();
  renderStudies();
  const parts = [`${label ?? 'Opened'} ${added} file${added === 1 ? '' : 's'}`];
  if (dup) parts.push(`${dup} already open`);
  if (skipped) parts.push(`${skipped} not DICOM`);
  showToast(parts.join(' · '), added ? 'ok' : 'err');
  const fresh = lib.studies.filter((s) => !before.has(s.uid));
  if (fresh.length) showStudy(fresh[0].series);
}
function showStudy(series: Series[]) {
  exitMprIfNeeded();
  const img = series.filter((s) => s.kind === 'image');
  const list = img.length ? img : series;
  const n = Math.min(list.length, 4);
  const [r, c] = n <= 1 ? [1, 1] : n === 2 ? [1, 2] : [2, 2];
  saved = null;
  setLayout(r, c);
  list.slice(0, r * c).forEach((s, i) => viewports[i].setSeries(s));
  for (let i = list.length; i < r * c; i++) viewports[i].clear();
  activate(viewports[0]);
  updateEmptyHints(); markShown(); loadNotes();
}
function fillEmpty() {
  const used = new Set(visible().map((v) => v.series?.uid));
  const pool = lib.allSeries.filter((s) => s.kind === 'image' && !used.has(s.uid));
  for (const v of visible()) if (v.mode === 'empty' && pool.length) v.setSeries(pool.shift()!);
  updateEmptyHints();
}

async function loadDemo() {
  if (lib.studies.some((s) => s.demo)) { showToast('Demo studies are already open'); return; }
  try { localStorage.removeItem('lb.noDemo'); } catch { /* ignore */ }
  const { makeDemo } = await import('./demo');
  const files: DicomFile[] = await makeDemo((f, l) => showProgress(f, l));
  hideProgress();
  const before = new Set(lib.studies.map((s) => s.uid));
  for (const f of files) lib.addFile(f);
  const fresh = lib.studies.filter((s) => !before.has(s.uid));
  fresh.forEach((s) => (s.demo = true));
  renderStudies();
  const head = fresh.find((s) => s.desc.includes('Head'));
  if (head) showStudy(head.series);
}

$('in-files').onchange = (e) => { const i = e.target as HTMLInputElement; loadFileList(Array.from(i.files ?? [])); i.value = ''; closeSide(); };
$('in-dir').onchange = (e) => { const i = e.target as HTMLInputElement; loadFileList(Array.from(i.files ?? [])); i.value = ''; closeSide(); };

// drag & drop of files and folders
const dropEl = $('drop');
let dragDepth = 0;
const isFileDrag = (e: DragEvent) => e.dataTransfer?.types.includes('Files');
window.addEventListener('dragenter', (e) => { if (isFileDrag(e)) { dragDepth++; dropEl.hidden = false; } });
window.addEventListener('dragleave', (e) => { if (isFileDrag(e) && --dragDepth <= 0) { dragDepth = 0; dropEl.hidden = true; } });
window.addEventListener('dragover', (e) => { if (isFileDrag(e)) e.preventDefault(); });
window.addEventListener('drop', async (e) => {
  if (!isFileDrag(e)) return;
  e.preventDefault(); dragDepth = 0; dropEl.hidden = true;
  const items = Array.from(e.dataTransfer!.items ?? []);
  const entries = items.map((i) => (i as any).webkitGetAsEntry?.()).filter(Boolean);
  if (entries.length) {
    const files: File[] = [];
    const walk = async (en: any, path: string): Promise<void> => {
      if (en.isFile) { files.push(await new Promise<File>((r, j) => en.file(r, j))); return; }
      if (en.isDirectory) {
        const reader = en.createReader();
        for (;;) {
          const batch: any[] = await new Promise((r, j) => reader.readEntries(r, j));
          if (!batch.length) break;
          for (const b of batch) await walk(b, path + en.name + '/');
        }
      }
    };
    showProgress(0.05, 'Scanning folders…');
    for (const en of entries) await walk(en, '');
    loadFileList(files);
  } else loadFileList(Array.from(e.dataTransfer!.files));
});

// ---------------- keyboard ----------------
const KEYTOOLS: Record<string, Tool> = { w: 'wl', p: 'pan', z: 'zoom', s: 'scroll', m: 'magnify', l: 'length', a: 'angle', c: 'cobb', e: 'ellipse', r: 'rect', v: 'probe', x: 'crosshair' };
document.addEventListener('keydown', (e) => {
  if (isTyping(e) || document.querySelector('.scrim')) return;
  const v = activeVp();
  const k = e.key;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && k.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? annotations.redo() : annotations.undo(); return; }
  if (mod && k.toLowerCase() === 'y') { e.preventDefault(); annotations.redo(); return; }
  if (mod || e.altKey) return;
  const lk = k.toLowerCase();
  if (KEYTOOLS[lk] && !e.shiftKey) { setTool(KEYTOOLS[lk]); return; }
  switch (k) {
    case 'ArrowUp': case 'ArrowLeft': v?.scrollBy(-1); e.preventDefault(); break;
    case 'ArrowDown': case 'ArrowRight': v?.scrollBy(1); e.preventDefault(); break;
    case 'PageUp': v?.scrollBy(-10); e.preventDefault(); break;
    case 'PageDown': v?.scrollBy(10); e.preventDefault(); break;
    case 'Home': v?.setIndex(0); break;
    case 'End': if (v) v.setIndex(v.count - 1); break;
    case ' ': if (v?.mode === 'stack') { v.playCine(); updateToolbar(); } e.preventDefault(); break;
    case 'i': case 'I': withVp((x) => { x.invert = !x.invert; x.draw(); }); break;
    case ']': withVp((x) => { x.rot = (x.rot + 90) % 360; x.draw(); }); break;
    case '[': withVp((x) => { x.rot = (x.rot + 270) % 360; x.draw(); }); break;
    case 'h': case 'H': withVp((x) => { x.flipH = !x.flipH; x.draw(); }); break;
    case 'j': case 'J': withVp((x) => { x.flipV = !x.flipV; x.draw(); }); break;
    case 'f': case 'F': withVp((x) => x.resetView()); break;
    case 'o': case 'O': app.overlays = !app.overlays; redrawAll(); break;
    case 't': case 'T': tbButtons.get('tags')!.click(); break;
    case '?': helpDialog(); break;
    case 'Tab': { e.preventDefault(); const vis = visible(); const i = vis.indexOf(v!); activate(vis[(i + (e.shiftKey ? vis.length - 1 : 1)) % vis.length]); break; }
    case 'Delete': case 'Backspace': if (v?.selected) { annotations.remove(v.selected); v.selected = null; } break;
    case 'Escape': for (const x of viewports) { x.cancelDraft(); x.selected = null; x.draw(); } closeMenu(); break;
    default:
      if (/^[0-9]$/.test(k)) applyPreset(k);
  }
});

// ---------------- desktop app ----------------
(async () => {
  const claude = (window as any).claude;
  if (claude?.use) {
    try {
      const d = await claude.use('desktop');
      if (d?.app?.dock) d.app.dock.setIcon(drawIcon()).catch(() => {});
    } catch { /* not in app window */ }
  }
  const inst = await desktopInstall();
  if (inst && (inst.state === 'available' || (inst.state === 'installed' && inst.open))) {
    const b = h('button', { class: 'tb', title: inst.state === 'available' ? 'Install Lightbox as a desktop app' : 'Open the Lightbox desktop app', html: icon('install') + `<span>${inst.state === 'available' ? 'Install' : 'Open app'}</span>` });
    b.onclick = () => (inst.state === 'available' ? inst.request : inst.open)?.();
    toolsEl.append(h('div', { class: 'sep' }), b);
  }
})();
function drawIcon() {
  const c = h('canvas', { width: 256, height: 256 }) as HTMLCanvasElement;
  const g = c.getContext('2d')!;
  const grd = g.createLinearGradient(0, 0, 0, 256); grd.addColorStop(0, '#1d2329'); grd.addColorStop(1, '#0b0d0f');
  g.fillStyle = grd; g.beginPath(); g.roundRect(8, 8, 240, 240, 52); g.fill();
  g.fillStyle = '#6cc4ff'; g.globalAlpha = 0.95; g.beginPath(); g.roundRect(48, 60, 160, 120, 14); g.fill();
  g.globalAlpha = 1; g.fillStyle = '#0b0d0f';
  g.beginPath(); g.ellipse(128, 120, 46, 54, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#6cc4ff'; g.beginPath(); g.ellipse(128, 120, 34, 42, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#0b0d0f'; g.beginPath(); g.ellipse(116, 112, 6, 14, 0, 0, Math.PI * 2); g.ellipse(140, 112, 6, 14, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#6cc4ff'; g.fillRect(104, 196, 48, 10); g.fillRect(122, 180, 12, 20);
  return c.toDataURL('image/png');
}

// ---------------- start ----------------
setLayout(1, 1);
renderStudies();
updateToolbar();
loadNotes();
let noDemo = false;
try { noDemo = localStorage.getItem('lb.noDemo') === '1'; } catch { /* ignore */ }
if (!noDemo) loadDemo();
