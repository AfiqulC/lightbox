// fonts are bundled with the app, so nothing is fetched from other sites
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter-tight/latin-600.css';
import './styles.css';
import { unzip } from 'fflate';
import { Library, Series, Study, Image, getFrame, tryParse, fmtPN, cacheEvents } from './model';
import { Viewport, viewports, activeVp, setActiveVp, redrawAll, fmtDate, relink, CMAPS, calibration } from './viewport';
import { TEMPLATES, slideshowHTML } from './teaching';
import { zipSync } from 'fflate';
import { app, PRESETS, PRESET_GROUPS, Preset, matchPreset, Tool, MprState } from './state';
import { icon } from './icons';
import { h, menu, menuAt, menuHead, menuItem, closeMenu, showToast, isTyping, dialog, initTips } from './ui';
import { annotations, KIND_LABEL } from './annotations';
import { tagDialog, anonDialog, exportDialog, helpDialog, fmtBytes } from './dialogs';
import { V3, dot, sub } from './math';
import { CASES, TeachingCase } from './cases';
import { loadSeg, segs, segState, segsFor, segCentre, segChanged, Segmentation, Segment, distanceTo } from './seg';
import { regionGrow, growContext, autoTolerance, GrowResult, GrowContext, MAX_RADIUS_MM } from './grow';
import { getNote, setNote, noteText, allTags, parseTags, CaseNote, CaseFile, CASE_JSON, isCaseJson } from './casenotes';
import { togglePresent } from './present';
import { loadProtocols, saveProtocols, protocolFor, seriesForPane, mainModality, words as descWords, Protocol } from './protocols';
import { anonymiseSeries, defaultOptions } from './anon';
import { buildVolume, canBuildVolume, volumeCenter, Volume } from './volume';
import { saveFile, setToast, desktopInstall } from './platform';
import { VRView } from './vr';
import { DicomFile } from './dicom/parser';
import * as store from './store';
import * as backup from './backup';

setToast(showToast);
initTips();
const lib = new Library();
const $ = (id: string) => document.getElementById(id)!;
const grid = $('grid');
let rows = 1, cols = 1;
let saved: { rows: number; cols: number } | null = null; // for maximise
let mprSaved: { rows: number; cols: number; series?: Series; index: number }[] | null = null;

// ---------------- preferences ----------------
interface Prefs {
  hidePHI: boolean; welcomed: boolean; refLines: boolean; syncScroll: boolean; syncWL: boolean; overlays: boolean; smooth: boolean; keepLibrary: boolean; side: boolean;
  userPresets: { name: string; ww: number; wc: number }[];
  wheelReverse: boolean; dragSpeed: number; cineFps: number; updateCheck: boolean; skipVersion: string;
}
const prefs: Prefs = { hidePHI: false, welcomed: false, refLines: true, syncScroll: false, syncWL: false, overlays: true, smooth: true, keepLibrary: true, side: true, userPresets: [],
  wheelReverse: false, dragSpeed: 1, cineFps: 15, updateCheck: true, skipVersion: '' };
try { Object.assign(prefs, JSON.parse(localStorage.getItem('lb.prefs') || '{}')); } catch { /* ignore */ }
Object.assign(app, { hidePHI: prefs.hidePHI, refLines: prefs.refLines, syncScroll: false, syncWL: prefs.syncWL, overlays: prefs.overlays, smooth: prefs.smooth,
  wheelReverse: prefs.wheelReverse, dragSpeed: prefs.dragSpeed, cineFps: prefs.cineFps });
function savePrefs() {
  Object.assign(prefs, { hidePHI: app.hidePHI, refLines: app.refLines, syncWL: app.syncWL, overlays: app.overlays, smooth: app.smooth,
    wheelReverse: app.wheelReverse, dragSpeed: app.dragSpeed, cineFps: app.cineFps });
  try { localStorage.setItem('lb.prefs', JSON.stringify(prefs)); } catch { /* storage unavailable */ }
}

// ---------------- saved measurements & calibration ----------------
const demoSeries = new Set<string>();
try { annotations.list = JSON.parse(localStorage.getItem('lb.ann') || '[]'); } catch { /* ignore */ }
try { for (const [k, v] of Object.entries(JSON.parse(localStorage.getItem('lb.cal') || '{}'))) calibration.set(k, v as number); } catch { /* ignore */ }
let annTimer = 0;
annotations.on(() => {
  clearTimeout(annTimer);
  annTimer = window.setTimeout(() => {
    try { localStorage.setItem('lb.ann', JSON.stringify(annotations.list.filter((a) => !demoSeries.has(a.series)).map(({ stats, ...a }) => a).slice(-3000))); } catch { /* storage full */ }
  }, 300);
});
const saveCal = () => { try { localStorage.setItem('lb.cal', JSON.stringify(Object.fromEntries([...calibration].filter(([k]) => !demoSeries.has(k))))); } catch { /* ignore */ } };

// ---------------- patient display (teaching mode hides identity) ----------------
function pname(st: { patientName: string; patientId: string }) {
  if (!app.hidePHI) return fmtPN(st.patientName) || 'Unnamed patient';
  const ids = [...new Set([...lib.studies.map((s) => s.patientId || s.patientName), ...savedList.map((s) => s.patientId || s.patientName)])];
  const i = Math.max(0, ids.indexOf(st.patientId || st.patientName));
  return `Patient ${String.fromCharCode(65 + (i % 26))}${i >= 26 ? Math.floor(i / 26) : ''}`;
}
const pdate = (d: string) => (app.hidePHI ? '' : fmtDate(d));
function toggleTeaching() {
  app.hidePHI = !app.hidePHI; savePrefs();
  document.body.classList.toggle('teaching', app.hidePHI);
  renderStudies(); renderSaved(); updateStatus(); redrawAll(); loadNotes();
  showToast(app.hidePHI ? 'Teaching mode: names, IDs and dates are hidden on screen' : 'Teaching mode off');
}

// ---------------- viewports & layout ----------------
function makeViewport() {
  const v = new Viewport();
  v.onactivate = (x) => activate(x);
  v.onmaximize = (x) => toggleMax(x);
  v.onchange = () => { updateEmptyHints(); if (v === activeVp()) { renderMeasures(); markShown(); loadNotes(); updateStatus(); updateToolbar(); } else markShown(); };
  v.ontext = textPrompt;
  v.oncontext = viewportMenu;
  v.onseriesmenu = seriesMenu;
  v.oncine = () => updateToolbar();
  v.ongrow = (x, p) => growAt(x, p);
  v.isKey = (x) => isKeyShown(x);
  v.onkey = (x) => toggleKey(x);
  v.oncalibrated = (x) => {
    if (x.img?.geo) { showToast('This image already has accurate mm spacing, so it does not need calibrating'); return; }
    saveCal(); annotations.emit(); redrawAll();
    showToast('Calibrated. Measurements on this series now use your known length.', 'ok');
  };
  const ours = (e: DragEvent) => !!e.dataTransfer && ['text/x-series', 'text/x-study', 'text/x-saved'].some((t) => e.dataTransfer!.types.includes(t));
  v.root.addEventListener('dragover', (e) => { if (ours(e)) { e.preventDefault(); e.dataTransfer!.dropEffect = 'copy'; v.root.classList.add('drop-target'); } });
  v.root.addEventListener('dragleave', (e) => { if (!v.root.contains(e.relatedTarget as Node)) v.root.classList.remove('drop-target'); });
  v.root.addEventListener('drop', async (e) => {
    v.root.classList.remove('drop-target');
    if (!ours(e)) return;
    e.preventDefault(); e.stopPropagation();
    const dt = e.dataTransfer!;
    const su = dt.getData('text/x-series'), st = dt.getData('text/x-study'), sv = dt.getData('text/x-saved');
    if (su) { const s = lib.allSeries.find((x) => x.uid === su); if (s) { exitMprIfNeeded(); v.setSeries(s); activate(v); } return; }
    if (sv) { await openSaved(sv, false); }
    const study = lib.studies.find((x) => x.uid === (st || sv));
    if (study) dropStudy(v, study);
  });
  return v;
}

function setLayout(r: number, c: number) {
  if (isPhone() && !app.mpr) { r = 1; c = 1; }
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
  renderMeasures(); markShown(); loadNotes(); updateToolbar(); updateStatus();
  redrawAll();
}

function toggleMax(v: Viewport) {
  if (app.mpr) {
    // maximise one MPR pane by hiding the others
    const max = grid.classList.toggle('mpr-max');
    viewports.slice(0, 4).forEach((x) => x.root.classList.toggle('max-hidden', max && x !== v));
    grid.style.gridTemplateRows = max ? 'minmax(0,1fr)' : 'repeat(2, minmax(0,1fr))';
    grid.style.gridTemplateColumns = max ? 'minmax(0,1fr)' : 'repeat(2, minmax(0,1fr))';
    activate(v);
    requestAnimationFrame(() => viewports.slice(0, 4).forEach((x) => x.resize()));
    return;
  }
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
function clearMprMax() { grid.classList.remove('mpr-max'); viewports.forEach((x) => x.root.classList.remove('max-hidden')); }

function updateEmptyHints() {
  for (const v of visible()) {
    let hint = v.root.querySelector('.hint') as HTMLElement | null;
    if (v.mode === 'empty') {
      const want = lib.studies.length ? 'drag' : 'open';
      if (hint?.dataset.k !== want) {
        hint?.remove();
        if (want === 'drag') hint = h('div', { class: 'hint', 'data-k': want }, h('span', {}, 'Drag a series here, or click one in the study browser'));
        else hint = h('div', { class: 'hint big', 'data-k': want },
          h('div', { class: 'hint-card' },
            h('b', {}, 'Open a scan to begin'),
            h('span', {}, 'DICOM files, a folder (e.g. from a CD) or a ZIP. Or drop them anywhere on this window.'),
            h('div', { class: 'hint-row' },
              h('button', { class: 'btn primary', onclick: () => ($('in-files') as HTMLInputElement).click() }, 'Open files'),
              h('button', { class: 'btn', onclick: () => ($('in-dir') as HTMLInputElement).click() }, 'Open folder'),
              h('button', { class: 'btn', onclick: () => loadDemo() }, 'Demo scans'))));
        v.root.appendChild(hint);
      }
    } else hint?.remove();
  }
}

// ---------------- toolbar ----------------
interface TB { id: string; label: string; icon: string; tip: string; key?: string; tool?: Tool; run?: (b: HTMLElement) => void; caret?: boolean }
const TOOLS: (TB | '|' | '>')[] = [
  { id: 'scroll', label: 'Scroll', icon: 'scroll', tip: 'Scroll through slices by dragging', key: 'S', tool: 'scroll' },
  { id: 'wl', label: 'Window', icon: 'wl', tip: 'Window / level: drag left-right for width, up-down for level', key: 'W', tool: 'wl' },
  { id: 'pan', label: 'Pan', icon: 'pan', tip: 'Pan', key: 'P', tool: 'pan' },
  { id: 'zoom', label: 'Zoom', icon: 'zoom', tip: 'Zoom', key: 'Z', tool: 'zoom' },
  { id: 'magnify', label: 'Loupe', icon: 'magnify', tip: 'Magnifying glass', key: 'M', tool: 'magnify' },
  '|',
  { id: 'measure', label: 'Measure', icon: 'length', tip: 'Measure and draw: length, angle, ellipse, rectangle, freehand, arrow, text, lesion volume', run: (b) => measureMenu(b), caret: true },
  { id: 'crosshair', label: 'Crosshair', icon: 'crosshair', tip: 'Crosshair: click to move the centre. In MPR, drag a line to slide it, or its round handle to tilt the other views', key: 'X', tool: 'crosshair' },
  '|',
  { id: 'presets', label: 'Window', icon: 'presets', tip: 'Window presets: lung, bone, brain, soft tissue and more', key: '1–8', run: (b) => presetsMenu(b), caret: true },
  { id: 'image', label: 'Image', icon: 'palette', tip: 'Colour map, invert, rotate and flip', run: (b) => imageMenu(b), caret: true },
  { id: 'reset', label: 'Reset', icon: 'reset', tip: 'Reset view', key: 'F', run: () => withVp((v) => v.resetView()) },
  { id: 'cine', label: 'Cine', icon: 'play', tip: 'Play / stop cine', key: 'Space', run: () => toggleCine() },
  '|',
  { id: 'layout', label: 'Layout', icon: 'layout', tip: 'Viewport layout', run: (b) => layoutMenu(b), caret: true },
  { id: 'sync', label: 'Link', icon: 'sync', tip: 'Link scrolling between viewports (also across studies)', key: 'K', run: () => toggleLink() },
  { id: 'mpr', label: 'MPR', icon: 'mpr', tip: 'Multiplanar reformat: axial, coronal, sagittal and 3D', key: 'Shift+M', run: () => toggleMpr() },
  { id: 'vr', label: '3D', icon: 'vr', tip: '3D volume rendering in the active viewport', run: () => show3D() },
  '>',
  { id: 'tags', label: 'Tags', icon: 'tags', tip: 'DICOM tag browser', key: 'T', run: () => showTags() },
  { id: 'anon', label: 'Anonymise', icon: 'anon', tip: 'Anonymise and export DICOM', run: () => anonymise() },
  { id: 'export', label: 'Export', icon: 'export', tip: 'Save images, video, DICOM or measurements', run: () => exportDialog(activeVp()) },
  '|',
  { id: 'settings', label: 'Options', icon: 'settings', tip: 'Display, linking and library options', run: (b) => settingsMenu(b), caret: true },
  { id: 'help', label: 'Help', icon: 'help', tip: 'Mouse and keyboard shortcuts', key: '?', run: () => helpDialog() },
];
const toolsEl = $('tools');
const tbButtons = new Map<string, HTMLButtonElement>();
for (const t of TOOLS) {
  if (t === '|') { toolsEl.appendChild(h('div', { class: 'sep' })); continue; }
  if (t === '>') { toolsEl.appendChild(h('div', { class: 'spacer' })); continue; }
  if (t.id === 'presets') {
    const b = h('button', { class: 'tb-pill', id: 'tb-presets', 'data-tip': t.tip, 'data-key': t.key, 'aria-label': 'Window presets', 'aria-haspopup': 'menu' },
      h('small', {}, 'Window'), h('span', { class: 'wl-name' }, '—'), h('i', { html: '<svg viewBox="0 0 24 24"><path d="M7 10l5 5 5-5"/></svg>' })) as HTMLButtonElement;
    b.onclick = () => t.run?.(b);
    tbButtons.set(t.id, b); toolsEl.appendChild(b); continue;
  }
  if (t.id.startsWith('q-')) {
    const b = h('button', { class: 'tb-q', id: 'tb-' + t.id, 'data-tip': t.tip, 'data-key': t.key, 'aria-pressed': 'false' }, t.label) as HTMLButtonElement;
    b.onclick = () => t.run?.(b);
    tbButtons.set(t.id, b); toolsEl.appendChild(b); continue;
  }
  const b = h('button', { class: 'tb' + (t.caret ? ' caret' : ''), id: 'tb-' + t.id, 'data-tip': t.tip, 'data-key': t.key, 'aria-label': t.label + (t.key ? ` (${t.key})` : ''), html: icon(t.icon) + `<span>${t.label}</span>` }) as HTMLButtonElement;
  b.onclick = () => { if (t.tool) setTool(t.tool); else t.run?.(b); };
  if (t.tool) b.setAttribute('aria-pressed', 'false');
  tbButtons.set(t.id, b);
  toolsEl.appendChild(b);
}
$('btn-side').innerHTML = icon('sidebar');

// MPR slab controls (shown while in MPR)
const slabEl = h('div', { class: 'slab', hidden: true, role: 'group', 'aria-label': 'MPR slab' },
  h('span', {}, 'Slab'),
  h('select', { id: 'slab-mm', 'aria-label': 'Slab thickness', onchange: (e: Event) => { if (app.mpr) { app.mpr.slab = +(e.target as HTMLSelectElement).value; app.mpr.version++; app.emit('mpr'); } } },
    ...[0, 2, 5, 10, 20, 40].map((v) => h('option', { value: String(v) }, v ? `${v} mm` : 'Thin'))),
  h('select', { id: 'slab-mode', 'aria-label': 'Slab mode', onchange: (e: Event) => { if (app.mpr) { app.mpr.mode = (e.target as HTMLSelectElement).value as any; app.mpr.version++; app.emit('mpr'); } } },
    h('option', { value: 'mip' }, 'MIP'), h('option', { value: 'minip' }, 'MinIP'), h('option', { value: 'avg' }, 'Average')),
  h('button', { class: 'btn', onclick: () => resetMprPlanes() }, 'Reset planes'));
$('main').appendChild(slabEl);
slabEl.append(h('button', { class: 'btn primary', onclick: () => exitMpr() }, 'Exit MPR'));

function setTool(t: Tool) {
  if (t === 'calibrate') {
    const v = activeVp();
    if (v?.img?.geo) { showToast('This image already has accurate mm spacing. Calibration is for X-rays without it.'); return; }
    showToast('Draw a line along something of known size (e.g. a calibration ball), then type its length');
  }
  if (t === 'grow') showToast('Lesion volume: click inside a lesion on a CT or MRI slice');
  app.tool = t;
  document.body.dataset.tool = t;
  for (const v of viewports) v.cancelDraft();
  updateToolbar(); updateStatus();
}
function updateToolbar() {
  for (const t of TOOLS) if (typeof t === 'object' && t.tool) { const b = tbButtons.get(t.id)!; const on = app.tool === t.tool; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
  tbButtons.get('mpr')!.classList.toggle('on', !!app.mpr);
  tbButtons.get('sync')!.classList.toggle('on', app.syncScroll);
  const mt = MEASURE.find((t) => t.tool === app.tool);
  if (mt) lastMeasure = mt.tool;
  const shown = MEASURE.find((t) => t.tool === lastMeasure)!;
  const mb = tbButtons.get('measure')!;
  mb.classList.toggle('on', !!mt);
  mb.setAttribute('aria-pressed', String(!!mt));
  mb.innerHTML = icon(shown.icon) + `<span>${mt ? mt.label.split(' ')[0] : 'Measure'}</span>`;
  const v = activeVp();
  const cine = tbButtons.get('cine')!;
  cine.classList.toggle('on', !!v?.cineTimer);
  cine.innerHTML = icon(v?.cineTimer ? 'pause' : 'play') + '<span>Cine</span>';
  slabEl.hidden = !app.mpr;
  const has = !!v && (v.mode === 'stack' || v.mode === 'mpr');
  for (const id of ['presets', 'image', 'reset']) tbButtons.get(id)!.toggleAttribute('disabled', !has);
  updateWLLabel();
  tbButtons.get('cine')!.toggleAttribute('disabled', !(v?.mode === 'stack' && v.count > 1));
  const canVol = !!v?.series && v.series.kind === 'image' && !canBuildVolume(v.series);
  tbButtons.get('vr')!.toggleAttribute('disabled', !canVol && !app.mpr);
  tbButtons.get('mpr')!.toggleAttribute('disabled', !canVol && !app.mpr);
  tbButtons.get('tags')!.toggleAttribute('disabled', !v?.series);
  if (typeof updatePhone === 'function') updatePhone();
}
const withVp = (f: (v: Viewport) => void) => { const v = activeVp(); if (v && (v.mode === 'stack' || v.mode === 'mpr')) f(v); };
const activeImage = (): Image | undefined => { const v = activeVp(); return v?.mode === 'stack' ? v.series?.images[v.index] : undefined; };
function showTags() { const i = activeImage(); if (i) tagDialog(i.inst); else { const s = activeVp()?.series; if (s) tagDialog(s.instances[0]); else showToast('Show an image first'); } }
function anonymise() { anonDialog(lib, activeVp()?.series, activeVp(), (f) => loadBuffers(f.map((x) => ({ name: x.path, bytes: x.bytes })), 'Anonymised copy')); }
function toggleCine() {
  const v = activeVp();
  if (!v || v.mode !== 'stack' || v.count < 2) { showToast('Cine plays a series with more than one image'); return; }
  v.playCine(); updateToolbar();
}
function toggleLink() {
  app.syncScroll = !app.syncScroll;
  if (app.syncScroll) { relink(); showToast('Scrolling linked. Series keep their current offset, so line them up first.'); }
  else showToast('Scrolling unlinked');
  updateToolbar(); updateStatus();
}

const MEASURE: { tool: Tool; label: string; icon: string; key?: string; group: string }[] = [
  { group: 'Measure', tool: 'length', label: 'Length', icon: 'length', key: 'L' },
  { group: 'Measure', tool: 'angle', label: 'Angle', icon: 'angle', key: 'A' },
  { group: 'Measure', tool: 'cobb', label: 'Cobb angle', icon: 'cobb', key: 'C' },
  { group: 'Measure', tool: 'probe', label: 'Point value', icon: 'probe', key: 'V' },
  { group: 'Regions', tool: 'ellipse', label: 'Ellipse', icon: 'ellipse', key: 'E' },
  { group: 'Regions', tool: 'rect', label: 'Rectangle', icon: 'rect', key: 'R' },
  { group: 'Regions', tool: 'freehand', label: 'Freehand', icon: 'freehand', key: 'D' },
  { group: 'Regions', tool: 'grow', label: 'Lesion volume (3D, click inside)', icon: 'vr', key: 'Q' },
  { group: 'Annotate', tool: 'arrow', label: 'Arrow', icon: 'arrow' },
  { group: 'Annotate', tool: 'text', label: 'Text label', icon: 'text' },
  { group: 'Annotate', tool: 'calibrate', label: 'Calibrate ruler (X-ray)', icon: 'calibrate' },
];
let lastMeasure: Tool = 'length';
function measureMenu(b: HTMLElement) {
  menu(b, (m) => {
    let g = '';
    for (const t of MEASURE) {
      if (t.group !== g) { g = t.group; m.append(menuHead(g)); }
      m.append(menuItem(t.label, () => setTool(t.tool), { key: t.key, on: app.tool === t.tool, icon: icon(t.icon) }));
    }
  });
}
function imageMenu(b: HTMLElement) {
  const v = activeVp();
  menu(b, (m) => {
    m.append(menuHead('Colour map'));
    for (const n of Object.keys(CMAPS)) m.append(menuItem(n, () => setCmap(n), { on: (v?.cmap ?? 'Grey') === n, icon: swatch(n) }));
    m.append(menuHead('Image'), menuItem('Invert greyscale', () => withVp((x) => { x.invert = !x.invert; x.draw(); }), { key: 'I', on: !!v?.invert, icon: icon('invert') }), ...orientItems());
  });
}
const orientItems = () => [
  menuItem('Rotate right', () => withVp((v) => { v.rot = (v.rot + 90) % 360; v.draw(); }), { key: ']', icon: icon('rotate') }),
  menuItem('Rotate left', () => withVp((v) => { v.rot = (v.rot + 270) % 360; v.draw(); }), { key: '[' }),
  menuItem('Flip horizontal', () => withVp((v) => { v.flipH = !v.flipH; v.draw(); }), { key: 'H', icon: icon('flipH') }),
  menuItem('Flip vertical', () => withVp((v) => { v.flipV = !v.flipV; v.draw(); }), { key: 'J', icon: icon('flipV') }),
];
function setCmap(name: string) { withVp((v) => { v.cmap = name; v.draw(); }); }
function swatch(n: string) {
  const st = CMAPS[n] ?? [[0, 0, 0, 0], [1, 1, 1, 1]];
  return `<span class="sw" style="background:linear-gradient(90deg,${st.map((s) => `rgb(${s[1] * 255},${s[2] * 255},${s[3] * 255}) ${s[0] * 100}%`).join(',')})"></span>`;
}

const isCT = (v?: Viewport | null) => v?.series?.modality === 'CT' && !!v.img && !v.img.color;
let wlLabel = '';
function updateWLLabel() {
  const v = activeVp();
  const has = !!v?.img && (v.mode === 'stack' || v.mode === 'mpr');
  const ct = isCT(v);
  const p = has && ct ? matchPreset(v!.ww, v!.wc) : undefined;
  const name = !has ? '—' : p ? p.name : `W ${Math.round(v!.ww)}  L ${Math.round(v!.wc)}`;
  const key = name + '|' + ct + '|' + (p?.key ?? '');
  if (key === wlLabel) return;
  wlLabel = key;
  const pill = tbButtons.get('presets');
  if (pill) { pill.querySelector('.wl-name')!.textContent = name; pill.classList.toggle('custom', has && !p); }
  for (const k of ['1', '2', '3', '4']) {
    const b = tbButtons.get('q-' + k);
    if (!b) continue;
    b.toggleAttribute('disabled', !ct);
    const on = !!p && p.key === k;
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
  }
}
app.listeners.add((w) => { if (w === 'wl') updateWLLabel(); });
const sameWL = (v: Viewport | null, p: { ww: number; wc: number }) => !!v && Math.abs(v.ww - p.ww) < 0.5 && Math.abs(v.wc - p.wc) < 0.5;
function setPreset(p: { ww: number; wc: number }) { applyWL((x) => { x.ww = p.ww; x.wc = p.wc; }); }
function presetItems(): HTMLElement[] {
  const v = activeVp();
  const ct = isCT(v);
  const out: HTMLElement[] = [];
  if (ct) {
    for (const g of PRESET_GROUPS) {
      out.push(menuHead(g));
      for (const p of PRESETS.filter((x) => x.group === g)) out.push(presetRow(p, v));
    }
  } else if (v?.img) {
    out.push(h('div', { class: 'mnote' }, 'Lung, bone and brain windows use CT numbers (HU), so they apply to CT only. For this image use Default or Auto.'));
  }
  out.push(menuHead('General'),
    menuItem('Default (from file)', () => applyPreset('0'), { key: '0' }),
    menuItem('Auto contrast', () => autoContrast(), { key: '9' }),
    menuItem('Full range', () => applyWL((x) => { x.ww = Math.max(1, x.img!.max - x.img!.min); x.wc = (x.img!.max + x.img!.min) / 2; })));
  if (prefs.userPresets.length) {
    out.push(menuHead('My presets'));
    for (const p of prefs.userPresets) out.push(presetRow({ ...p, group: 'Mine' }, v));
  }
  out.push(h('hr'), menuItem('Type a window…', () => customWL()));
  return out;
}
function presetRow(p: Preset, v: Viewport | null) {
  const on = sameWL(v, p);
  return h('button', { role: 'menuitemradio', 'aria-checked': String(on), class: 'prow' + (on ? ' on' : ''), onclick: () => { closeMenu(); setPreset(p); } },
    h('span', { class: 'mi' }, p.name), h('span', { class: 'wlv' }, `${p.ww} / ${p.wc}`), p.key ? h('kbd', {}, p.key) : h('span', { class: 'kbd-sp' }));
}
function presetsMenu(b: HTMLElement) { menu(b, (m) => m.append(...presetItems())); }
function applyWL(f: (v: Viewport) => void) {
  withVp((v) => {
    if (!v.img) return;
    f(v);
    if (app.syncWL || v.mode === 'mpr') for (const o of visible()) if (o !== v && o.img && !o.img.color && o.series?.modality === v.series?.modality) { o.ww = v.ww; o.wc = v.wc; o.draw(); }
    v.draw();
  });
}
function applyPreset(k: string) {
  applyWL((v) => {
    if (k === '0') { v.ww = v.img!.ww; v.wc = v.img!.wc; if (v.mode === 'mpr') { v.ww = app.mpr!.vol.ww; v.wc = app.mpr!.vol.wc; } }
    else {
      const p = PRESETS.find((x) => x.key === k); if (!p) return;
      if (!isCT(v)) { showToast(`${p.name} window is for CT. Use Auto (9) or Default (0) for this image.`); return; }
      v.ww = p.ww; v.wc = p.wc;
    }
  });
}
/** Window from the 1st–99th percentile of the visible image. */
function autoContrast() {
  applyWL((v) => {
    const im = v.img!;
    if (im.color) return;
    const n = im.w * im.h, step = Math.max(1, Math.floor(n / 60000));
    const vals: number[] = [];
    for (let i = 0; i < n; i += step) vals.push(im.data[i] * im.slope + im.intercept);
    vals.sort((a, b) => a - b);
    // ignore the air/background mode when it dominates
    const lo = vals[Math.floor(vals.length * 0.01)], hi = vals[Math.floor(vals.length * 0.995)];
    const body = vals.filter((x) => x > lo + (hi - lo) * 0.02);
    const a = body.length > vals.length * 0.1 ? body[Math.floor(body.length * 0.01)] : lo;
    v.ww = Math.max(1, hi - a); v.wc = (hi + a) / 2;
  });
}
function customWL() {
  const v = activeVp();
  if (!v?.img) return;
  const d = dialog('Window and level', { narrow: true });
  const w = h('input', { class: 'inp', type: 'number', value: String(Math.round(v.ww)), 'aria-label': 'Window width' }) as HTMLInputElement;
  const l = h('input', { class: 'inp', type: 'number', value: String(Math.round(v.wc)), 'aria-label': 'Window level' }) as HTMLInputElement;
  const name = h('input', { class: 'inp', placeholder: 'e.g. Pancreas', 'aria-label': 'Preset name' }) as HTMLInputElement;
  d.body.append(h('div', { class: 'row' }, h('label', { class: 'field' }, h('span', {}, 'Width (W)'), w), h('label', { class: 'field' }, h('span', {}, 'Level / centre (L)'), l)),
    h('label', { class: 'field' }, h('span', {}, 'Save as a preset (optional name)'), name));
  const apply = () => { applyWL((x) => { x.ww = Math.max(1, +w.value || 1); x.wc = +l.value || 0; }); };
  w.oninput = l.oninput = apply;
  d.foot.append(h('button', { class: 'btn', onclick: d.close }, 'Close'), h('button', { class: 'btn primary', onclick: () => {
    apply();
    if (name.value.trim()) { prefs.userPresets = [...prefs.userPresets.filter((p) => p.name !== name.value.trim()), { name: name.value.trim(), ww: Math.max(1, +w.value), wc: +l.value }]; savePrefs(); showToast(`Saved preset “${name.value.trim()}”`, 'ok'); }
    d.close();
  } }, 'Apply'));
  setTimeout(() => w.select());
}
function layoutMenu(b: HTMLElement) {
  menu(b, (m) => {
    const pick = h('div', { class: 'layout-pick' });
    for (const [r, c] of [[1, 1], [1, 2], [2, 1], [2, 2], [1, 3], [2, 3], [3, 2], [3, 3], [1, 4]]) {
      const btn = h('button', { 'aria-label': `${r} by ${c}`, 'data-tip': `${r} × ${c}`, class: r === rows && c === cols && !app.mpr ? 'cur' : '', style: { gridTemplateColumns: `repeat(${c},1fr)`, gridTemplateRows: `repeat(${r},1fr)` } });
      for (let i = 0; i < r * c; i++) btn.appendChild(h('i'));
      btn.onclick = () => { closeMenu(); exitMprIfNeeded(); saved = null; setLayout(r, c); fillEmpty(); };
      pick.appendChild(h('div', { class: 'lp' }, btn, h('small', {}, r * c === 1 ? 'Single' : `${r} × ${c}`)));
    }
    m.append(menuHead('Viewports (rows × columns)'), pick, h('hr'),
      menuItem('Show whole study', () => { const st = activeVp()?.series?.study; if (st) showStudy(st.series); }),
      menuItem('Show whole study (default layout)', () => { const st = activeVp()?.series?.study; if (st) showStudy(st.series, false); }),
      menuItem('Save layout for this kind of study…', () => saveProtocolDialog(), { icon: icon('star') }),
      menuItem('Saved layouts…', () => protocolsDialog(), { disabled: !loadProtocols().length }),
      menuItem('Compare with another study', () => compareMenuFor(activeVp()?.series?.study), { icon: icon('compare'), disabled: !priorsOf(activeVp()?.series?.study).length }));
  });
}
function settingsMenu(b: HTMLElement) {
  const t = (label: string, key: 'refLines' | 'syncWL' | 'overlays' | 'smooth', kbd?: string) =>
    menuItem(label, () => { (app as any)[key] = !app[key]; savePrefs(); redrawAll(); }, { on: app[key], key: kbd });
  menu(b, (m) => m.append(
    menuItem('Settings…', () => settingsDialog(), { icon: icon('settings'), key: 'Ctrl+,' }),
    menuHead('Display'),
    t('Reference lines', 'refLines', 'G'), t('Overlay text', 'overlays', 'O'), t('Smooth interpolation', 'smooth'),
    menuItem('Teaching mode (hide names, IDs, dates)', () => toggleTeaching(), { on: app.hidePHI, key: 'Y' }),
    menuHead('Linking'),
    menuItem('Link scrolling', () => toggleLink(), { on: app.syncScroll, key: 'K' }), t('Link window / level', 'syncWL'),
    menuHead('Library'),
    menuItem('Keep opened studies on this computer', () => { prefs.keepLibrary = !prefs.keepLibrary; savePrefs(); showToast(prefs.keepLibrary ? 'New studies will be kept in this browser on this computer' : 'New studies will not be kept'); }, { on: prefs.keepLibrary }),
    menuItem('Study list…', () => worklist(), { icon: icon('list') }),
    h('hr'),
    menuItem('Undo measurement change', () => annotations.undo(), { key: 'Ctrl+Z', icon: icon('undo') }),
    menuItem('Redo', () => annotations.redo(), { key: 'Ctrl+Shift+Z' }),
    menuItem('Search commands…', () => palette(), { key: 'Ctrl+K', icon: icon('search') }),
    menuItem('Welcome tour', () => welcome()),
    menuItem('Full screen', () => fullscreen(), { icon: icon('full') }),
    menuItem('Delete measurements on this series', () => { const s = activeVp()?.series; if (s) annotations.clearSeries(s.uid); }),
    menuItem('Delete all measurements', () => annotations.clearSeries()),
    menuItem('Load demo studies', () => loadDemo()),
  ));
}
// ---------------- settings page ----------------
const VERSION = __APP_VERSION__;
const desktop = window.lightboxDesktop;
function settingsDialog() {
  closeMenu(); closeSheet();
  const d = dialog('Settings');
  d.el.classList.add('settings');
  const row = (title: string, desc: string | Node | null, ...controls: Node[]) =>
    h('div', { class: 'set-row' }, h('div', { class: 'set-t' }, h('b', {}, title), typeof desc === 'string' ? h('span', {}, desc) : desc), h('div', { class: 'set-c' }, ...controls));
  const sw = (label: string, get: () => boolean, set: (v: boolean) => void) => {
    const i = h('input', { type: 'checkbox', class: 'switch', role: 'switch', 'aria-label': label }) as HTMLInputElement;
    i.checked = get();
    i.onchange = () => { set(i.checked); savePrefs(); redrawAll(); updateToolbar(); };
    return i;
  };
  const choice = <T,>(label: string, opts: [T, string][], get: () => T, set: (v: T) => void) => {
    const g = h('div', { class: 'segc', role: 'radiogroup', 'aria-label': label });
    const draw = () => g.replaceChildren(...opts.map(([v, l]) => {
      const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(get() === v), class: get() === v ? 'on' : '' }, l);
      b.onclick = () => { set(v); savePrefs(); draw(); };
      return b;
    }));
    draw(); return g;
  };
  const btn = (label: string, run: () => void, cls = 'btn sm') => { const b = h('button', { type: 'button', class: cls }, label) as HTMLButtonElement; b.onclick = run; return b; };
  const sec = (title: string, ...rows: (Node | null)[]) => h('section', { class: 'set-sec' }, h('h3', {}, title), ...rows);

  // general
  let demoOn = true; try { demoOn = localStorage.getItem('lb.noDemo') !== '1'; } catch { /* ignore */ }
  const updStatus = h('span', {}, prefs.updateCheck ? 'Once a day, asks GitHub for the newest version number. Nothing about you or your scans is sent.' : 'Off. You can still check by hand.');
  const checkNow = btn('Check now', async () => {
    checkNow.disabled = true; updStatus.textContent = 'Checking…';
    const r = await checkForUpdate(true);
    updStatus.textContent = r === null ? 'Couldn’t reach GitHub. Check the internet connection and try again.' : r ? `Version ${r} is available.` : `You have the latest version (${VERSION}).`;
    checkNow.disabled = false;
  });
  const general = sec('General',
    row('Show the demo scan when the app opens', 'A sample brain CT to practise on.', sw('Show the demo scan', () => demoOn, (v) => { demoOn = v; try { v ? localStorage.removeItem('lb.noDemo') : localStorage.setItem('lb.noDemo', '1'); } catch { /* ignore */ } })),
    desktop?.store ? row('Updates', `This version comes from the ${desktop.store === 'mac' ? 'Mac App Store' : 'Microsoft Store'}, which installs new versions for you.`)
    : desktop
      ? row('Tell me when a new version is available', updStatus, checkNow, sw('Update notices', () => prefs.updateCheck, (v) => { prefs.updateCheck = v; updStatus.textContent = v ? 'On. Lightbox Viewer will check once a day.' : 'Off. You can still check by hand.'; }))
      : row('Updates', 'The browser version is always the newest version. Reload the page to get it.'),
    row('Welcome guide', 'The short tour shown the first time.', btn('Show again', () => { d.close(); welcome(); })),
  );

  // viewing
  const viewing = sec('Viewing',
    row('Overlay text', 'Patient, series and window details in the image corners. Shortcut O.', sw('Overlay text', () => app.overlays, (v) => (app.overlays = v))),
    row('Reference lines', 'Shows where the other viewports’ slices cross this one. Shortcut G.', sw('Reference lines', () => app.refLines, (v) => (app.refLines = v))),
    row('Smooth images', 'Off shows the individual pixels when zoomed in.', sw('Smooth images', () => app.smooth, (v) => (app.smooth = v))),
    row('Teaching mode', 'Hides names, IDs and dates, for presenting. Shortcut Y.', sw('Teaching mode', () => app.hidePHI, (v) => { if (app.hidePHI !== v) toggleTeaching(); })),
    row('Link contrast between viewports', 'Changing the window on one image changes the others of the same type.', sw('Link contrast', () => app.syncWL, (v) => (app.syncWL = v))),
  );

  // scrolling
  const scrolling = sec('Scrolling and cine',
    isPhone() ? null : row('Mouse wheel direction', 'Which way the wheel moves through the images.', choice('Mouse wheel direction', [[false, 'Normal'], [true, 'Reversed']], () => app.wheelReverse, (v) => (app.wheelReverse = v))),
    row('Drag and swipe speed', 'How fast dragging or swiping on the image moves through the slices.', choice('Drag speed', [[0.5, 'Slower'], [1, 'Normal'], [2, 'Faster']], () => app.dragSpeed, (v) => (app.dragSpeed = v))),
    row('Cine speed', 'Images per second when playing a series.', choice('Cine speed', [[5, '5'], [10, '10'], [15, '15'], [25, '25']], () => app.cineFps, (v) => { app.cineFps = v; for (const x of viewports) x.setFps(v); })),
  );

  // library
  const libInfo = h('span', {}, 'Counting…');
  const bar = h('div', { class: 'pbar' }, h('i')), barText = h('span', { class: 'muted small' });
  const prog = h('div', { class: 'set-prog', hidden: true }, bar, barText);
  const setProg = (t: string, f: number) => { prog.hidden = false; barText.textContent = t; (bar.firstChild as HTMLElement).style.width = `${Math.round(f * 100)}%`; };
  const restoreIn = h('input', { type: 'file', accept: '.zip,application/zip', multiple: true, hidden: true }) as HTMLInputElement;
  const busy = (on: boolean) => { for (const b of [backBtn, restBtn]) b.disabled = on; };
  const backBtn = btn('Back up…', async () => {
    busy(true);
    try {
      const r = await backup.backup(VERSION, setProg);
      setProg(r.parts > 1 ? `Backup saved in ${r.parts} files. Keep them together.` : 'Backup saved. Keep it somewhere safe, such as an external drive or cloud storage.', 1);
    } catch (e: any) {
      setProg(e instanceof backup.Cancelled ? 'Backup cancelled.' : `Backup failed: ${e?.message ?? e}`, 0);
    } finally { busy(false); }
  }, 'btn sm primary');
  const restBtn = btn('Restore…', () => restoreIn.click());
  restoreIn.onchange = async () => {
    const files = [...(restoreIn.files ?? [])]; restoreIn.value = '';
    if (!files.length) return;
    busy(true);
    try {
      const r = await backup.restore(files, setProg);
      const msg = !r.files && !r.keys ? 'Everything in this backup was already in your library. Any missing notes or layouts were added.' : `Restored ${r.files} file${r.files === 1 ? '' : 's'} in ${r.studies} stud${r.studies === 1 ? 'y' : 'ies'}${r.keys ? ` and ${r.keys} key image${r.keys === 1 ? '' : 's'}` : ''}. Notes, measurements and layouts were added too.`;
      setProg(msg + ' Reloading…', 1);
      try { sessionStorage.setItem('lb.restored', msg); } catch { /* ignore */ }
      setTimeout(() => location.reload(), 1200);
    } catch (e: any) {
      setProg(`Restore failed: ${e?.message ?? e}`, 0); busy(false);
    }
  };
  const library = sec('Library',
    row('Keep opened studies on this computer', 'Studies you open are saved here so they’re there next time. Nothing is uploaded.', sw('Keep opened studies', () => prefs.keepLibrary, (v) => (prefs.keepLibrary = v))),
    row('In your library', libInfo, btn('Study list…', () => { d.close(); worklist(); })),
    row('Back up your library', 'Saves every kept study, key image, note, measurement, saved layout and setting into one ZIP file. Keep it safe, or use it to move your library to another computer.', backBtn),
    row('Restore from a backup', 'Adds a backup’s studies and notes to this library. Nothing already here is removed or replaced. If a backup was saved in parts, choose all of them.', restBtn),
    prog, restoreIn,
  );
  Promise.all([backup.summary(), store.usage()]).then(([s, u]) => {
    libInfo.textContent = s.studies
      ? `${s.studies} stud${s.studies === 1 ? 'y' : 'ies'}, ${s.files} file${s.files === 1 ? '' : 's'}, ${fmtBytes(s.bytes)}.${u && u.quota ? ` About ${fmtBytes(Math.max(0, u.quota - u.used))} of space left.` : ''}`
      : 'No studies kept yet.';
  });

  const about = sec('About',
    h('div', { class: 'set-about' },
      h('p', {}, h('b', {}, `Lightbox Viewer ${VERSION}`), desktop ? ' · desktop app' : ' · browser version'),
      h('p', { class: 'muted' }, 'Free and open source under the MIT licence. Your scans stay on this computer. For teaching and learning only, not for diagnosis.'),
      h('p', {}, h('a', { href: 'https://lightboxviewer.co.uk/', target: '_blank', rel: 'noopener' }, 'Website'), ' · ',
        h('a', { href: 'https://github.com/AfiqulC/lightbox', target: '_blank', rel: 'noopener' }, 'Source code'), ' · ',
        h('a', { href: 'https://github.com/AfiqulC/lightbox/issues', target: '_blank', rel: 'noopener' }, 'Report a problem'))));

  d.body.append(general, viewing, scrolling, library, about);
  d.foot.append(h('button', { class: 'btn primary', onclick: d.close }, 'Done'));
}

// ---------------- update notice (desktop app only) ----------------
function newerThan(a: string, b: string) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}
/** Returns the newer version, '' when up to date, or null when GitHub could not be reached. */
async function checkForUpdate(manual = false): Promise<string | null> {
  if (!desktop) return null;
  try { localStorage.setItem('lb.updateLast', String(Date.now())); } catch { /* ignore */ }
  const latest = await desktop.latestVersion().catch(() => null);
  if (!latest) return null;
  if (!newerThan(latest, VERSION)) return '';
  if (manual || prefs.skipVersion !== latest) updateNotice(latest);
  return latest;
}
function updateNotice(latest: string) {
  document.getElementById('update-note')?.remove();
  const el = h('div', { id: 'update-note', class: 'update-note', role: 'status' },
    h('b', {}, `Lightbox Viewer ${latest} is available`),
    h('span', {}, `You have ${VERSION}. Your library, notes and settings stay when you install the new version.`),
    h('div', { class: 'un-acts' },
      h('button', { class: 'btn sm primary', onclick: () => { desktop?.openDownload(); el.remove(); } }, 'Download'),
      h('button', { class: 'btn sm', onclick: () => el.remove() }, 'Not now'),
      h('button', { class: 'btn sm ghost', onclick: () => { prefs.skipVersion = latest; savePrefs(); el.remove(); } }, 'Skip this version')));
  document.body.append(el);
}
if (desktop && !desktop.store && prefs.updateCheck) {
  let last = 0; try { last = +(localStorage.getItem('lb.updateLast') || 0); } catch { /* ignore */ }
  if (Date.now() - last > 20 * 3600e3) setTimeout(() => checkForUpdate(), 5000);
}
try { const m = sessionStorage.getItem('lb.restored'); if (m) { sessionStorage.removeItem('lb.restored'); setTimeout(() => showToast(m, 'ok'), 800); } } catch { /* ignore */ }

function fullscreen() {
  const d = document as any;
  if (d.fullscreenElement) { d.exitFullscreen?.(); return; }
  const p = document.documentElement.requestFullscreen?.();
  if (!p) showToast('Full screen is not available here');
  else p.catch(() => showToast('Full screen is not available here. Hide the study browser with B instead.'));
}

// ---------------- right-click & series menus ----------------
function viewportMenu(v: Viewport, x: number, y: number, annId: string | null) {
  activate(v);
  menuAt(x, y, (m) => {
    const gp = v.mode === 'stack' ? v.pointAtClient(x, y) : null;
    const gHit = gp ? growthAt(gp, v) : null;
    if (gHit) {
      const g = segs.get(gHit)!;
      m.append(menuHead(g.label),
        ...(growEdits.has(gHit) ? [menuItem('Adjust outline…', () => { const e = growEdits.get(gHit)!; growCard(e.res, e.ctx); })] : []),
        menuItem('Delete outline', () => deleteGrowth(gHit), { key: 'Del', icon: icon('trash'), danger: true }),
        ...(growSegs().length > 1 ? [menuItem('Delete all lesion outlines', () => { clearGrowths(); showToast('Lesion outlines deleted'); }, { danger: true })] : []),
        h('hr'));
    }
    if (annId) {
      const a = annotations.list.find((q) => q.id === annId);
      if (a) m.append(menuHead(KIND_LABEL[a.kind]),
        ...(a.kind === 'text' || a.kind === 'arrow' ? [menuItem('Edit label…', () => { v.ontext(v, x - v.root.getBoundingClientRect().left, y - v.root.getBoundingClientRect().top, (t) => { annotations.snapshot(); a.text = t || a.text; annotations.emit(); }, { value: a.text }); })] : []),
        menuItem('Delete', () => { annotations.remove(annId); v.selected = null; }, { key: 'Del', icon: icon('trash'), danger: true }), h('hr'));
    }
    if (v.mode === 'stack' || v.mode === 'mpr') {
      const chip = (label: string, f: () => void, on = false, tip?: string) => h('button', { class: 'chip' + (on ? ' on' : ''), 'data-tip': tip, onclick: () => { closeMenu(); f(); } }, label);
      const ct = isCT(v);
      const chips = h('div', { class: 'chips' },
        chip('Default', () => applyPreset('0'), false, 'Window from the file (0)'), chip('Auto', () => autoContrast(), false, 'Auto contrast (9)'),
        ...(ct ? PRESETS.filter((p) => p.key || sameWL(v, p)).map((p) => chip(p.name, () => setPreset(p), sameWL(v, p), `W ${p.ww} L ${p.wc}${p.key ? ` (${p.key})` : ''}`)) : []),
        ...(ct ? [chip('More…', () => menuAt(x, y, (mm) => mm.append(...presetItems())), false, 'All standard windows')] : []),
        ...prefs.userPresets.map((p) => chip(p.name, () => applyWL((x) => { x.ww = p.ww; x.wc = p.wc; }), false, `W ${p.ww} L ${p.wc}`)),
        chip('Custom…', () => customWL()));
      const ib = (name: string, tip: string, f: () => void, on = false) => h('button', { class: 'ib' + (on ? ' on' : ''), 'data-tip': tip, 'aria-label': tip, html: icon(name), onclick: () => { closeMenu(); f(); } });
      const row = h('div', { class: 'ibs' },
        ib('invert', 'Invert (I)', () => { v.invert = !v.invert; v.draw(); }, v.invert),
        ib('rotate', 'Rotate right (])', () => { v.rot = (v.rot + 90) % 360; v.draw(); }),
        ib('flipH', 'Flip horizontal (H)', () => { v.flipH = !v.flipH; v.draw(); }, v.flipH),
        ib('flipV', 'Flip vertical (J)', () => { v.flipV = !v.flipV; v.draw(); }, v.flipV),
        ib('reset', 'Reset view (F)', () => v.resetView()));
      const cm = h('div', { class: 'chips' }, ...Object.keys(CMAPS).map((n) => chip(n, () => { v.cmap = n; v.draw(); }, v.cmap === n)));
      m.append(menuHead('Window'), chips, menuHead('View'), row, ...(v.img && !v.img.color ? [menuHead('Colour'), cm] : []), h('hr'));
      const fusable = fusionCandidates(v);
      if (v.fusion) {
        m.append(menuHead(`Fusion · ${v.fusion.vol.series.modality}`),
          h('div', { class: 'chips' }, ...[0.3, 0.5, 0.7].map((a) => chip(`${Math.round(a * 100)}%`, () => { v.fusion!.alpha = a; v.draw(); }, v.fusion!.alpha === a, 'Opacity'))),
          h('div', { class: 'chips' }, ...[3, 5, 7, 10, 15].map((x) => chip(`${x}`, () => { v.fusion!.max = x; v.draw(); }, v.fusion!.max === x, 'Top of colour scale (SUV)'))),
          menuItem('Remove fusion', () => { v.fusion = null; v.draw(); }, { key: 'U' }), h('hr'));
      } else if (fusable.length) {
        m.append(menuItem(`Fuse with ${fusable[0].modality} (${fusable[0].desc || 'series ' + fusable[0].number})`, () => fuseInto(v, fusable[0]), { key: 'U', icon: icon('palette') }), h('hr'));
      }
      m.append(menuItem(isKeyShown(v) ? 'Remove key image star' : 'Star as key image', () => toggleKey(v), { key: '*', icon: icon('star') }));
      m.append(
        menuItem(saved || grid.classList.contains('mpr-max') ? 'Restore layout' : 'Maximise', () => toggleMax(v), { icon: icon('full'), key: 'Dbl-click' }),
      );
      if (v.mode === 'stack' && v.count > 1) m.append(menuItem(v.cineTimer ? 'Stop cine' : 'Play cine', () => toggleCine(), { key: 'Space', icon: icon(v.cineTimer ? 'pause' : 'play') }));
      m.append(
        menuItem('Copy image', () => copyImage(v), { icon: icon('copy') }),
        menuItem('Save image as PNG', () => saveImage(v), { icon: icon('image') }),
      );
      if (v.mode === 'stack') {
        m.append(menuItem('DICOM tags', () => showTags(), { key: 'T', icon: icon('tags') }));
        if (v.series && !canBuildVolume(v.series)) m.append(menuItem('Open in MPR', () => toggleMpr(), { icon: icon('mpr') }), menuItem('Open in 3D', () => show3D(), { icon: icon('vr') }));
      }
      if (app.mpr) m.append(menuItem('Exit MPR', () => exitMpr()));
    } else if (v.mode === 'empty') {
      m.append(menuItem('Open files…', () => ($('in-files') as HTMLInputElement).click(), { icon: icon('file') }), menuItem('Open folder…', () => ($('in-dir') as HTMLInputElement).click(), { icon: icon('open') }));
    } else if (v.mode === 'vr' && !app.mpr) {
      m.append(menuItem('Back to images', () => { const s = v.series; if (s) v.setSeries(s); }));
    }
    if (v.series && !app.mpr) m.append(h('hr'), menuItem('Clear viewport', () => { v.clear(); updateEmptyHints(); }));
  });
}
async function viewCanvas(v: Viewport): Promise<Blob | null> {
  return new Promise((r) => v.canvas.toBlob((b) => r(b), 'image/png'));
}
async function copyImage(v: Viewport) {
  try {
    const blob = await viewCanvas(v);
    if (!blob || !(window as any).ClipboardItem) throw new Error('no clipboard');
    await navigator.clipboard.write([new (window as any).ClipboardItem({ 'image/png': blob })]);
    showToast('Image copied. Paste it into slides or a document.', 'ok');
  } catch { showToast('Copying images is blocked here. Use “Save image as PNG” instead.', 'err'); }
}
async function saveImage(v: Viewport) {
  const blob = await viewCanvas(v);
  if (blob) saveFile(`${(v.series?.desc || 'image').replace(/[^A-Za-z0-9_-]+/g, '_')}-${v.index + 1}.png`, blob, 'image/png');
}
function seriesLabel(s: Series) {
  const n = s.kind === 'image' ? s.images.length : s.instances.length;
  return `${s.modality} · ${s.number || '–'} · ${s.desc || 'Series'} (${n})`;
}
function seriesMenu(v: Viewport, anchor: HTMLElement) {
  const st = v.series?.study;
  if (!st) return;
  const r = anchor.getBoundingClientRect();
  menuAt(r.left, r.bottom + 4, (m) => {
    if (app.mpr) { m.append(menuItem('Exit MPR', () => exitMpr())); return; }
    m.append(menuHead([pname(st), pdate(st.date)].filter(Boolean).join(' · ')));
    for (const s of st.series) m.append(menuItem(seriesLabel(s), () => { v.setSeries(s); activate(v); }, { on: s === v.series }));
    for (const o of priorsOf(st)) {
      m.append(menuHead(`${pdate(o.date) || 'Other study'} · ${o.desc || ''}`));
      for (const s of o.series) m.append(menuItem(seriesLabel(s), () => { v.setSeries(s); activate(v); }));
    }
  });
}

// ---------------- MPR & 3D ----------------
const volCache = new Map<string, Promise<Volume>>();
function getVolume(s: Series): Promise<Volume> {
  let p = volCache.get(s.uid);
  if (!p) {
    showProgress(0, 'Building volume…');
    p = buildVolume(s, (f) => showProgress(f, 'Building volume…'));
    p.then(() => hideProgress(), () => hideProgress());
    volCache.set(s.uid, p);
    while (volCache.size > 2) volCache.delete(volCache.keys().next().value!);
    p.catch(() => volCache.delete(s.uid));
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
  const c = volumeCenter(vol);
  app.mpr = { vol, center: [c[0], c[1], center[2]], P: mprAxes(), slab: 0, mode: 'mip', version: 0 };
  ($('slab-mm') as HTMLSelectElement).value = '0';
  saved = null;
  setLayout(2, 2);
  viewports[0].setMpr(0); viewports[1].setMpr(1); viewports[2].setMpr(2);
  viewports[3].setExtra(new VRView(vol), s);
  activate(viewports[0]);
  setTool('crosshair');
  showToast('Drag a coloured line to move it. Drag a round handle on a line to tilt the other views.');
  updateToolbar();
}
function resetMprPlanes() {
  const m = app.mpr; if (!m) return;
  m.P = mprAxes(); m.center = volumeCenter(m.vol); m.version++;
  app.emit('mpr');
}
function exitMpr() {
  const sv = mprSaved; mprSaved = null;
  clearMprMax();
  for (const v of viewports) if (v.mode === 'mpr' || v.mode === 'vr') v.clear();
  app.mpr = null;
  if (sv?.length) {
    setLayout(sv[0].rows, sv[0].cols);
    sv.forEach((x, i) => { if (x.series) viewports[i].setSeries(x.series, x.index); else viewports[i].clear(); });
  }
  if (app.tool === 'crosshair') setTool('scroll');
  updateToolbar(); updateEmptyHints();
}
function exitMprIfNeeded() { if (app.mpr) exitMpr(); }
async function show3D() {
  if (app.mpr) { showToast('3D is the bottom-right pane in MPR'); return; }
  const v = activeVp();
  const s = v?.series;
  if (!v || !s || s.kind !== 'image') { showToast('Show a CT or MR series first'); return; }
  if (v.mode === 'vr') { v.setSeries(s); return; }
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
const samePatient = (a: Study, b: Study) => a !== b && (a.patientId ? a.patientId === b.patientId : !!a.patientName && a.patientName === b.patientName);
const priorsOf = (st?: Study) => (st ? lib.studies.filter((o) => samePatient(st, o)) : []);

function renderStudies() {
  studiesEl.textContent = '';
  if (!lib.studies.length) {
    studiesEl.append(h('div', { class: 'empty-studies' },
      h('b', {}, 'No studies open'),
      h('span', {}, 'Open DICOM files or a folder, drop them anywhere on this window, or try the demo scans.'),
      h('div', { class: 'row-btns' }, h('button', { class: 'btn primary', onclick: () => caseLibrary() }, 'Real teaching cases'), h('button', { class: 'btn', onclick: () => loadDemo() }, 'Demo scans'))));
    updateEmptyHints(); renderSaved();
    return;
  }
  for (const st of lib.studies) {
    const g = h('div', { class: 'series-grid' });
    for (const s of st.series) {
      const n = s.kind === 'image' ? s.images.length : s.instances.length;
      const b = h('button', { class: 'se', draggable: 'true', 'data-tip': `${seriesLabel(s)}. Click to show, or drag onto a viewport.`, 'aria-label': seriesLabel(s), 'data-uid': s.uid },
        thumbFor(s), h('span', { class: 'n' }, String(n)),
        h('span', { class: 'cap' }, h('b', {}, s.modality), ' ', s.desc || `Series ${s.number}`));
      b.onclick = () => { if (s.kind === 'seg') { segMenu(s, b); return; } exitMprIfNeeded(); const v = activeVp() ?? viewports[0]; v.setSeries(s); updateEmptyHints(); closeSideNarrow(); };
      b.ondblclick = () => { exitMprIfNeeded(); saved = null; setLayout(1, 1); viewports[0].setSeries(s); activate(viewports[0]); };
      b.ondragstart = (e) => { e.dataTransfer!.setData('text/x-series', s.uid); e.dataTransfer!.effectAllowed = 'copy'; };
      g.appendChild(b);
    }
    const x = h('button', { class: 'x', 'data-tip': 'Close study', 'aria-label': 'Close study', html: icon('close') });
    x.onclick = (e) => { e.stopPropagation(); closeStudy(st.uid, !!st.demo); };
    const priors = priorsOf(st);
    const note = getNote(st.uid);
    const pen = h('button', { class: 'x pen' + (note ? ' has' : ''), 'data-tip': note ? 'Edit case notes and diagnosis' : 'Add case notes and diagnosis', 'aria-label': 'Case notes', html: icon('note') });
    pen.onclick = (e) => { e.stopPropagation(); noteDialog(st); };
    const head = h('div', { class: 'study-h', role: 'button', tabindex: '0', 'data-tip': 'Click to show this study, or drag it onto a viewport to compare' }, h('b', {}, note?.title || pname(st)), pen, x,
      h('span', { class: 'muted' }, (app.hidePHI ? [st.age.replace(/^0+/, ''), st.sex] : [st.patientId, fmtDate(st.birthDate), st.sex]).filter(Boolean).join(' · ') || '—'),
      h('span', { class: 'muted' }, [pdate(st.date), st.desc].filter(Boolean).join(' · ') || 'Study'));
    head.onclick = () => { showStudy(st.series); closeSideNarrow(); };
    head.draggable = true;
    head.ondragstart = (e) => { e.dataTransfer!.setData('text/x-study', st.uid); e.dataTransfer!.effectAllowed = 'copy'; document.body.classList.add('dragging-study'); };
    head.ondragend = () => document.body.classList.remove('dragging-study');
    head.onkeydown = (e) => { if (e.key === 'Enter') head.click(); };
    const actions = priors.length ? h('div', { class: 'study-a' }, h('button', { class: 'btn sm', onclick: () => compareMenuFor(st) }, h('i', { html: icon('compare') }), `Compare (${priors.length} other)`)) : null;
    const noteEl = note ? h('div', { class: 'study-note', role: 'button', tabindex: '0', 'data-tip': 'Case notes: click to read or edit', onclick: () => noteDialog(st) },
      note.diagnosis ? h('div', { class: 'dx' }, h('span', { class: 'muted small' }, 'Diagnosis '), note.diagnosis) : null,
      note.tags?.length ? h('div', { class: 'tags-row' }, ...note.tags.map((t) => h('span', { class: 'tag' }, t))) : null) : null;
    studiesEl.append(h('div', { class: 'study', 'data-uid': st.uid }, head, noteEl, g, actions));
  }
  markShown(); updateEmptyHints(); renderSaved(); updateStatus();
}
function thumbFor(s: Series): HTMLElement {
  const c = thumbs.get(s.uid);
  if (c) return c;
  if (s.kind === 'seg') return h('div', { class: 'ph seg' }, h('i', { html: icon('freehand') }), 'Outlines');
  if (s.kind !== 'image') return h('div', { class: 'ph' }, s.kind === 'sr' ? 'Report' : s.kind === 'pdf' ? 'PDF' : s.modality);
  const cv = h('canvas', { width: 128, height: 128, class: 'loading' }) as HTMLCanvasElement;
  thumbs.set(s.uid, cv);
  paintThumb(cv, s.images[Math.floor(s.images.length / 2)]);
  return cv;
}
function paintThumb(cv: HTMLCanvasElement, im: Image) {
  const want = im.id;
  cv.dataset.want = want;
  getFrame(im).then((f) => {
    if (cv.dataset.want !== want) return;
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
    cv.classList.remove('loading');
  }).catch(() => { cv.classList.remove('loading'); const g = cv.getContext('2d')!; g.fillStyle = '#9aa4ae'; g.font = '12px Inter'; g.textAlign = 'center'; g.fillText('Unsupported', 64, 64); });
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

// ---------------- fusion (PET/CT) ----------------
/** Series that can be blended over this viewport: same frame of reference, a functional modality, not the one shown. */
function fusionCandidates(v: Viewport): Series[] {
  const s = v.series;
  if (!s || s.kind !== 'image' || !s.frameOfRef || (v.mode !== 'stack' && v.mode !== 'mpr')) return [];
  return s.study.series.filter((x) => x !== s && x.kind === 'image' && x.frameOfRef === s.frameOfRef && ['PT', 'NM'].includes(x.modality) && !canBuildVolume(x));
}
async function fuseInto(v: Viewport, pet: Series, quiet = false) {
  let vol: Volume;
  try { vol = await getVolume(pet); } catch (e: any) { showToast(e.message, 'err'); return; }
  const suv = pet.images[0]?.units === 'SUV';
  v.fusion = { vol, alpha: 0.5, max: suv ? 7 : Math.round(vol.max * 0.6) };
  hideProgress(); v.draw();
  if (!quiet) showToast(`${pet.modality} fused in colour. Right-click for opacity and scale, U to toggle.`, 'ok');
}
function toggleFusion() {
  const v = activeVp(); if (!v) return;
  if (v.fusion) { v.fusion = null; v.draw(); return; }
  const c = fusionCandidates(v);
  if (c.length) fuseInto(v, c[0]); else showToast('Fusion needs a PET (or NM) series from the same scan');
}

// ---------------- outlines (DICOM SEG) ----------------
async function loadNewSegs() {
  for (const s of lib.allSeries) {
    if (s.kind !== 'seg' || segs.has(s.uid)) continue;
    try { await loadSeg(s); } catch (e) { console.warn('SEG', e); }
  }
}
segState.listeners.add(() => redrawAll());
function toggleOutlines() { segState.show = !segState.show; segChanged(); showToast(segState.show ? 'Outlines shown' : 'Outlines hidden'); }
function showSegment(sg: Segmentation, num: number) {
  const seg = sg.segments.find((x) => x.num === num); if (!seg) return;
  seg.visible = true; segState.show = true;
  const c = segCentre(seg); if (!c) return;
  exitMprIfNeeded();
  let v = visible().find((x) => x.series && segsFor(x.series).includes(sg));
  if (!v) {
    const target = lib.allSeries.find((x) => x.kind === 'image' && (sg.refSeries.has(x.uid) || (!sg.refSeries.size && x.frameOfRef === sg.frameOfRef)));
    if (!target) { showToast('Open the images these outlines belong to'); return; }
    v = activeVp() ?? viewports[0]; v.setSeries(target);
  }
  goToPoint(v, c); activate(v); segChanged();
}
function segMenu(s: Series, anchor: HTMLElement) {
  const sg = segs.get(s.uid);
  if (!sg) { showToast('These outlines could not be read'); return; }
  const r = anchor.getBoundingClientRect();
  menuAt(r.right + 4, r.top, (m) => {
    m.append(menuHead(sg.label));
    for (const seg of sg.segments) {
      const sw = h('span', { class: 'swatch', style: { background: `rgb(${seg.color.join(',')})` } });
      const row = h('div', { class: 'seg-row' },
        h('label', {}, h('input', { type: 'checkbox', checked: seg.visible || null, onchange: (e: Event) => { seg.visible = (e.target as HTMLInputElement).checked; segChanged(); } }), sw, h('span', {}, seg.label)),
        h('span', { class: 'muted small' }, seg.ml >= 0.05 ? `${seg.ml < 10 ? seg.ml.toFixed(1) : Math.round(seg.ml)} ml` : ''),
        h('button', { class: 'chip', onclick: () => showSegment(sg, seg.num) }, 'Go to'));
      m.append(row);
    }
    m.append(h('hr'),
      menuItem(segState.show ? 'Hide all outlines' : 'Show outlines', () => toggleOutlines(), { key: 'Shift+O', on: segState.show }),
      menuItem('Filled', () => { segState.fill = !segState.fill; segChanged(); }, { on: segState.fill }));
  });
}

// ---------------- lesion volume (semi-automatic region growing) ----------------
const GROW_COLORS: [number, number, number][] = [[255, 128, 40], [255, 230, 70], [190, 120, 255], [60, 210, 255], [255, 110, 200]];
let growN = 0;
/** Lesions made with the lesion tool, with what is needed to adjust them later. */
const growEdits = new Map<string, { res: GrowResult; ctx: GrowContext }>();
/** The lesion whose card is open: clicking again moves its starting point instead of adding a lesion. */
let growEditing: string | null = null;
const growSegs = () => [...segs.values()].filter((x) => x.uid.startsWith('grow:'));
function closeGrowCard() { document.getElementById('grow-card')?.remove(); growEditing = null; }
function clearGrowths() { for (const g of growSegs()) segs.delete(g.uid); growEdits.clear(); closeGrowCard(); segChanged(); }
function deleteGrowth(uid: string) {
  const g = segs.get(uid); if (!g) return;
  segs.delete(uid); growEdits.delete(uid);
  if (growEditing === uid) closeGrowCard();
  segChanged(); showToast(`${g.label} deleted`);
}
/** The lesion-tool outline under patient point p, if any. */
function growthAt(p: V3, v: Viewport): string | null {
  const slab = Math.max(1, (v.img?.tol ?? 1));
  for (const g of growSegs()) if (g.segments.some((sg) => distanceTo(sg, p, slab, 3) === 0)) return g.uid;
  return null;
}
async function growAt(v: Viewport, p: V3) {
  const s = v.series; if (!s || s.kind !== 'image') return;
  // clicking inside an existing outline opens it for adjusting
  const hit = growthAt(p, v);
  if (hit && growEdits.has(hit)) { const e = growEdits.get(hit)!; growCard(e.res, e.ctx); return; }
  const why = canBuildVolume(s);
  if (why) { showToast(`Lesion volume needs a CT or MRI stack: ${why.toLowerCase()}`, 'err'); return; }
  let vol: Volume;
  try { vol = await getVolume(s); } catch (e: any) { showToast(e.message, 'err'); return; }
  const cur = growEditing ? growEdits.get(growEditing) : undefined;
  const ctx = growContext(vol, p, cur?.ctx.vol === vol ? cur.ctx.maxR : 60);
  if (!ctx) { showToast('Click inside the scan'); return; }
  if (cur && cur.ctx.vol === vol) {
    // adjust the open lesion: start again from the new point, keeping its name and colour
    const old = cur.res.seg;
    const res = regionGrow(ctx, autoTolerance(ctx), old.label, old.segments[0].color);
    res.seg.uid = old.uid; res.seg.segments[0].label = old.label;
    segs.set(old.uid, res.seg); growEdits.set(old.uid, { res, ctx }); segChanged();
    growCard(res, ctx);
    showToast(`Started ${old.label} again from where you clicked. Use “New lesion” to measure another one.`);
    return;
  }
  const n = ++growN;
  const res = regionGrow(ctx, autoTolerance(ctx), `Lesion ${n}`, GROW_COLORS[(n - 1) % GROW_COLORS.length]);
  segs.set(res.seg.uid, res.seg); growEdits.set(res.seg.uid, { res, ctx }); segChanged();
  growCard(res, ctx);
}
function growCard(first: GrowResult, ctx0: GrowContext) {
  let ctx = ctx0;
  const vol = ctx.vol;
  closeGrowCard();
  let res = first;
  const uid = first.seg.uid;
  growEditing = uid;
  const ct = vol.series.modality === 'CT';
  const unit = ct ? ' HU' : '';
  const maxTol = Math.round(ct ? 300 : 0.5 * (vol.max - vol.min));
  const stats = h('div', { class: 'gc-stats' });
  const warn = h('p', { class: 'gc-warn', hidden: true });
  const slider = h('input', { type: 'range', min: String(Math.max(1, Math.round(maxTol / 100))), max: String(maxTol), value: String(Math.round(res.tol)), 'aria-label': 'Tolerance' }) as HTMLInputElement;
  const tolLbl = h('span', { class: 'muted small' });
  const size = h('input', { type: 'range', min: '5', max: String(MAX_RADIUS_MM * 2), step: '5', value: String(Math.round(res.maxRadius * 2)), 'aria-label': 'Maximum size' }) as HTMLInputElement;
  const sizeLbl = h('span', { class: 'muted small' });
  const fmt = (x: number) => (x < 10 ? x.toFixed(1) : String(Math.round(x)));
  const show = () => {
    stats.textContent = '';
    stats.append(
      h('div', {}, h('b', {}, `${fmt(res.ml)} ml`), h('span', { class: 'muted small' }, 'volume')),
      h('div', {}, h('b', {}, `${Math.round(res.longAxial)} mm`), h('span', { class: 'muted small' }, 'longest in-plane')),
      h('div', {}, h('b', {}, `${Math.round(res.height)} mm`), h('span', { class: 'muted small' }, 'through-plane')));
    tolLbl.textContent = `${Math.round(res.mean)}${unit} ± ${Math.round(res.tol)}${unit}`;
    sizeLbl.textContent = `up to ${Math.round(res.maxRadius * 2)} mm across`;
    warn.hidden = !res.capped;
    warn.textContent = 'It reached the edge of the search area. If the lesion is bigger than that, raise Max size; if the outline has spread into other tissue, lower the tolerance.';
  };
  let t = 0;
  const regrow = () => {
    clearTimeout(t);
    t = window.setTimeout(() => {
      if (Math.abs(+size.value / 2 - ctx.maxR) > 0.1) ctx = growContext(vol, res.seed, +size.value / 2) ?? ctx;
      const r = regionGrow(ctx, +slider.value, res.seg.label, res.seg.segments[0].color);
      r.seg.uid = uid; res = r; segs.set(uid, r.seg); growEdits.set(uid, { res, ctx }); segChanged(); show();
    }, 120);
  };
  size.oninput = regrow;
  slider.oninput = regrow;
  const report = () => {
    insertText(`${res.seg.label}: volume ${fmt(res.ml)} ml; longest in-plane diameter ${Math.round(res.longAxial)} mm; through-plane extent ${Math.round(res.height)} mm (semi-automatic region growing, ${Math.round(res.mean)}${unit} ± ${Math.round(res.tol)}${unit}).`);
    openTab('notes');
  };
  const del = () => deleteGrowth(uid);
  const done = () => closeGrowCard();
  const card = h('section', { id: 'grow-card', class: 'grow-card', 'aria-label': 'Lesion volume' },
    h('header', {}, h('span', { class: 'swatch', style: { background: `rgb(${res.seg.segments[0].color.join(',')})` } }), h('b', {}, res.seg.label),
      h('button', { class: 'ib', 'aria-label': 'Delete this outline', 'data-tip': 'Delete this outline (Delete key)', html: icon('trash'), onclick: del }),
      h('button', { class: 'ib', 'aria-label': 'Close', 'data-tip': 'Done (keeps the outline)', html: icon('close'), onclick: done })),
    stats,
    h('label', { class: 'gc-tol' }, h('span', {}, 'Tolerance'), slider, tolLbl),
    h('label', { class: 'gc-tol' }, h('span', {}, 'Max size'), size, sizeLbl),
    h('p', { class: 'muted small' }, 'Too small? Raise the tolerance. Spilling into other organs? Lower the tolerance or the maximum size. Missed the middle? Click inside the lesion again to restart from there. Scroll through every slice to check the outline.'),
    warn,
    h('div', { class: 'cc-row' },
      h('button', { class: 'btn sm primary', onclick: report }, 'Add to report'),
      h('button', { class: 'btn sm', 'data-tip': 'Keep this one; your next click starts another lesion', onclick: () => { done(); showToast('Click inside the next lesion'); } }, 'New lesion'),
      h('button', { class: 'btn sm', onclick: del }, 'Delete'),
      h('button', { class: 'btn sm', onclick: done }, 'Done')),
    h('p', { class: 'cc-src' }, 'A semi-automatic estimate, not a diagnostic measurement.'));
  $('main').append(card);
  show();
}

// ---------------- teaching case library ----------------
function caseLibrary() {
  const d = dialog('Teaching cases');
  d.body.append(h('p', { class: 'muted' }, 'Real, anonymised scans from public research archives, free to use for teaching. They open here without being saved to your library.'));
  const grid = h('div', { class: 'cases' });
  for (const c of CASES) {
    grid.append(h('div', { class: 'case' },
      h('div', { class: 'case-top' }, h('span', { class: 'badge-mod' }, c.modality), h('span', { class: 'muted small' }, `${c.region} · ${c.size}`)),
      h('b', {}, c.title),
      h('p', {}, c.history),
      h('div', { class: 'case-foot' },
        h('span', { class: 'muted small' }, `${c.source.replace(/ \(.*\)/, '')} · ${c.licence}`),
        h('button', { class: 'btn primary sm', onclick: () => { d.close(); openCase(c); } }, 'Open case'))));
  }
  d.body.append(grid,
    h('p', { class: 'muted small' }, 'Source: The Cancer Imaging Archive, via the NCI Imaging Data Commons. Each case lists its collection, DOI and licence. Not for diagnostic use.'));
  d.foot.append(h('button', { class: 'btn', onclick: d.close }, 'Close'));
}
/** Case files are JS modules holding a base64 zip (the host serves scripts, not archives). */
function unwrapCase(js: Uint8Array): Uint8Array {
  const a = js.indexOf(34), b = js.lastIndexOf(34); // the quoted base64 string
  if (a < 0 || b <= a) throw new Error('case file is damaged');
  const txt = new TextDecoder().decode(js.subarray(a + 1, b));
  const fb = (Uint8Array as any).fromBase64;
  if (fb) return fb(txt);
  const bin = atob(txt), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const casePid = (c: TeachingCase) => /patient ([^)]+)\)/.exec(c.source)?.[1] ?? '';
async function openCase(c: TeachingCase) {
  let studies = lib.studies.filter((s) => s.patientId === casePid(c));
  if (!studies.length) {
    showProgress(0.02, `Downloading ${c.title}…`);
    let bytes: Uint8Array;
    try {
      const r = await fetch(c.file);
      if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
      const total = +(r.headers.get('content-length') ?? 0);
      const parts: Uint8Array[] = []; let got = 0;
      const rd = r.body.getReader();
      for (;;) {
        const { done, value } = await rd.read(); if (done) break;
        parts.push(value); got += value.length;
        showProgress(total ? 0.02 + 0.46 * (got / total) : 0.25, `Downloading ${c.title}… ${(got / 1e6).toFixed(0)} MB`);
      }
      bytes = new Uint8Array(got); let o = 0; for (const p of parts) { bytes.set(p, o); o += p.length; }
      if (c.file.endsWith('.js')) bytes = unwrapCase(bytes);
    } catch (e: any) { hideProgress(); showToast(`Could not load the case (${e?.message ?? e})`, 'err'); return; }
    await loadBuffers([{ name: c.file.split('/').pop()!.replace(/\.js$/, '.zip'), bytes }], 'Opened case:', true, false);
    studies = lib.studies.filter((s) => s.patientId === casePid(c));
  }
  if (!studies.length) return;
  for (const sg of segs.values()) if (sg.series.study.patientId === casePid(c)) for (const seg of sg.segments) seg.visible = true;
  segState.show = false; segChanged();
  await hangCase(c, studies);
  caseCard(c);
}
function goToPoint(v: Viewport, p: V3) {
  const s = v.series; if (!s || v.mode !== 'stack') return;
  let best = -1, bd = Infinity;
  s.images.forEach((im, i) => { if (!im.geo) return; const d = Math.abs(dot(sub(p, im.geo.origin), im.geo.normal)); if (d < bd) { bd = d; best = i; } });
  if (best >= 0) v.setIndex(best);
}
async function hangCase(c: TeachingCase, studies: Study[]) {
  exitMprIfNeeded();
  if (c.compare && studies.length >= 2) {
    const [older, newer] = [...studies].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    showStudy(newer.series); compare(newer, older);
    return;
  }
  const all = studies.flatMap((s) => s.series).filter((s) => s.kind === 'image');
  saved = null; setLayout(c.rows, c.cols);
  const used = new Set<Series>();
  const fuse: [Viewport, Series][] = [];
  c.panes.forEach((p, i) => {
    const ok = (x: Series) => p.series.test(x.desc) && (!p.study || p.study.test(x.study.desc));
    const s = all.find((x) => ok(x) && !used.has(x)) ?? all.find(ok);
    const v = viewports[i];
    if (!s || !v) return;
    used.add(s); v.setSeries(s);
    if (c.focus && !p.nofocus) goToPoint(v, c.focus);
    const pr = p.preset ? PRESETS.find((x) => x.key === p.preset) : null;
    if (pr) { v.ww = pr.ww; v.wc = pr.wc; v.wlSet = true; }
    if (p.window) { v.ww = p.window[1] - p.window[0]; v.wc = (p.window[0] + p.window[1]) / 2; v.wlSet = true; }
    if (p.invert) v.invert = true;
    if (p.cmap) v.cmap = p.cmap;
    if (p.fuse) { const pet = fusionCandidates(v)[0]; if (pet) fuse.push([v, pet]); }
    v.draw();
  });
  activate(viewports[0]);
  app.syncScroll = true; relink(); updateToolbar(); updateStatus(); markShown();
  for (const [v, pet] of fuse) await fuseInto(v, pet, true);
}
const TARGET = /mass|tumou?r|lesion|glioma|nodule|neoplasm|cancer|carcinoma|metasta/i;
/** Expert-outlined abnormalities for a case (from its SEG objects). */
function caseTargets(c: TeachingCase): { sg: Segmentation; seg: Segment }[] {
  const pid = casePid(c);
  const out: { sg: Segmentation; seg: Segment }[] = [];
  for (const sg of segs.values()) if (sg.series.study.patientId === pid) for (const seg of sg.segments) if (TARGET.test(seg.label)) out.push({ sg, seg });
  return out;
}
function setOutlines(on: boolean) { segState.show = on; segChanged(); }
function endQuiz() { app.pick = null; document.body.classList.remove('picking'); }
function caseCard(c: TeachingCase) {
  document.getElementById('case-card')?.remove();
  endQuiz();
  const targets = caseTargets(c);
  const findings = h('div', { class: 'cc-find', hidden: true },
    h('b', {}, 'Findings'), h('ul', {}, ...c.findings.map((f) => h('li', {}, f))),
    targets.length ? h('p', { class: 'muted small' }, 'Expert outlines are shown in colour (Shift+O to hide). Click the outlines tile in the study browser to jump to each one.') : null);
  const reveal = h('button', { class: 'btn sm primary' }, 'Reveal findings');
  const setReveal = (on: boolean) => {
    findings.hidden = !on; reveal.textContent = on ? 'Hide findings' : 'Reveal findings';
    if (targets.length) setOutlines(on);
  };
  reveal.onclick = () => { endQuiz(); quizBox.hidden = true; setReveal(findings.hidden); };
  // ---- quiz: find the abnormality ----
  const quizBox = h('div', { class: 'cc-quiz', hidden: true });
  const quizBtn = h('button', { class: 'btn sm' }, 'Quiz me');
  quizBtn.hidden = !targets.length;
  quizBtn.onclick = () => startQuiz();
  function startQuiz() {
    setReveal(false);
    card.classList.remove('min');
    card.querySelector('details')?.removeAttribute('open');
    const found = new Set<Segment>();
    let misses = 0;
    const status = h('p', {});
    const tries = h('p', { class: 'muted small' });
    const giveUp = h('button', { class: 'btn sm' }, 'Show me');
    const stop = h('button', { class: 'btn sm' }, 'Stop quiz');
    const update = () => {
      status.textContent = targets.length === 1
        ? 'Scroll through the scan (mouse wheel) and click on the main abnormality.'
        : `Find and click on each abnormality: ${found.size} of ${targets.length} found.`;
      tries.textContent = misses ? `${misses} click${misses === 1 ? '' : 's'} off target.` : '';
    };
    const finish = (won: boolean) => {
      endQuiz();
      quizBox.textContent = '';
      quizBox.append(h('p', { class: 'cc-result' + (won ? ' ok' : '') }, won ? (misses ? `Found it, with ${misses} miss${misses === 1 ? '' : 'es'}. Well done.` : 'Found first time. Well done!') : `You found ${found.size} of ${targets.length}. The outlines show where to look.`),
        h('button', { class: 'btn sm', onclick: () => startQuiz() }, 'Try again'));
      setReveal(true);
    };
    giveUp.onclick = () => { const t = targets.find((x) => !found.has(x.seg)) ?? targets[0]; finish(false); showSegment(t.sg, t.seg.num); };
    stop.onclick = () => { endQuiz(); quizBox.hidden = true; };
    quizBox.textContent = '';
    quizBox.append(h('b', {}, 'Quiz'), status, tries, h('div', { class: 'cc-row' }, giveUp, stop));
    quizBox.hidden = false;
    update();
    document.body.classList.add('picking');
    app.pick = (v: Viewport, p: V3) => {
      const slab = Math.max(1, (v.img?.tol ?? 1) + 0.5);
      let hit: { sg: Segmentation; seg: Segment } | null = null, near = Infinity;
      for (const t of targets) {
        const d = distanceTo(t.seg, p, Math.max(slab, t.sg.thickness / 2 + 0.5), 25);
        if (d <= 4 && !found.has(t.seg)) { hit = t; break; }
        if (d < near) near = d;
      }
      if (hit) {
        found.add(hit.seg);
        // show the one just found
        for (const t of targets) t.seg.visible = found.has(t.seg);
        setOutlines(true);
        if (found.size === targets.length) { for (const t of targets) t.seg.visible = true; finish(true); return; }
        showToast(`Yes! ${hit.seg.label}. ${targets.length - found.size} more to find.`, 'ok');
        update(); return;
      }
      misses++;
      showToast(near < 25 ? `Close: about ${Math.round(near)} mm away. Try again.` : 'Not there. Keep looking (scroll with the mouse wheel).', 'err');
      update();
    };
    showToast('Quiz: scroll to the abnormality and click on it');
  }
  const body = h('div', { class: 'cc-body' },
    h('p', {}, h('b', {}, 'History  '), c.history),
    h('details', { class: 'cc-look', open: true }, h('summary', {}, 'How to explore'), h('ul', {}, ...c.look.map((f) => h('li', {}, f)))),
    quizBox,
    findings,
    h('div', { class: 'cc-row' }, reveal, quizBtn),
    h('p', { class: 'cc-src' }, `${c.source}. ${c.changes} Licence ${c.licence}. DOI ${c.doi}`));
  const min = h('button', { class: 'ib', 'aria-label': 'Minimise', 'data-tip': 'Minimise', html: icon('list') });
  const x = h('button', { class: 'ib', 'aria-label': 'Close case notes', 'data-tip': 'Close', html: icon('close') });
  const card = h('section', { id: 'case-card', class: 'case-card', 'aria-label': 'Case notes' },
    h('header', {}, h('span', { class: 'badge-mod' }, c.modality), h('b', {}, c.title), min, x), body);
  min.onclick = () => card.classList.toggle('min');
  x.onclick = () => { endQuiz(); card.remove(); };
  $('main').append(card);
  // tuck the notes away once the user starts working on the images (not during a quiz)
  const tuck = (e: Event) => { if (app.pick) return; if (!card.contains(e.target as Node) && (e.target as HTMLElement).closest?.('.vp')) { card.classList.add('min'); card.querySelector('details')?.removeAttribute('open'); document.removeEventListener('pointerdown', tuck, true); } };
  setTimeout(() => document.addEventListener('pointerdown', tuck, true), 300);
}

// ---------------- your own cases: notes, diagnosis, export ----------------
function noteDialog(st: Study) {
  const n: CaseNote = getNote(st.uid) ?? {};
  const d = dialog('Case notes');
  const field = (label: string, value: string | undefined, multi: boolean, ph: string) => {
    const el = multi ? h('textarea', { class: 'inp', rows: '3', placeholder: ph }) as HTMLTextAreaElement : h('input', { class: 'inp', placeholder: ph }) as HTMLInputElement;
    el.value = value ?? '';
    d.body.append(h('label', { class: 'fld' }, h('span', {}, label), el));
    return el;
  };
  d.body.append(h('p', { class: 'muted small' }, `${pname(st)}${st.date ? ' · ' + pdate(st.date) : ''}${st.desc ? ' · ' + st.desc : ''}. Saved in this browser only. Use Export to share the case with its notes.`));
  const title = field('Case title', n.title, false, 'e.g. Renal cell carcinoma, upper pole');
  const dx = field('Diagnosis', n.diagnosis, false, 'Final or working diagnosis');
  const hist = field('Clinical history', n.history, true, 'Age, symptoms, the question asked');
  const find = field('Findings', n.findings, true, 'What the images show, and where');
  const teach = field('Teaching points', n.teaching, true, 'What to remember from this case');
  const tags = field('Tags', (n.tags ?? []).join(', '), false, 'Comma-separated, e.g. renal, CT, oncology');
  const known = allTags();
  if (known.length) {
    const chips = h('div', { class: 'chips' }, ...known.slice(0, 24).map((t) => h('button', { class: 'chip', type: 'button', onclick: () => { const cur = parseTags(tags.value); if (!cur.includes(t)) tags.value = [...cur, t].join(', '); } }, t)));
    d.body.append(chips);
  }
  const collect = (): CaseNote => ({ title: title.value.trim(), diagnosis: dx.value.trim(), history: hist.value.trim(), findings: find.value.trim(), teaching: teach.value.trim(), tags: parseTags(tags.value) });
  const save = () => { setNote(st.uid, collect()); renderStudies(); };
  d.foot.append(
    h('button', { class: 'btn', onclick: () => { if (!getNote(st.uid) || confirm2('Delete the notes for this case?')) { setNote(st.uid, null); renderStudies(); d.close(); } } }, 'Delete notes'),
    h('span', { class: 'grow' }),
    h('button', { class: 'btn', onclick: () => { save(); d.close(); exportCaseDialog(st); } }, 'Export case…'),
    h('button', { class: 'btn primary', onclick: () => { save(); d.close(); showToast('Case notes saved', 'ok'); } }, 'Save'));
  setTimeout(() => (n.title ? dx : title).focus());
}
function exportCaseDialog(st: Study) {
  const d = dialog('Export case', { narrow: true });
  const anon = h('input', { type: 'checkbox', checked: true }) as HTMLInputElement;
  d.body.append(
    h('p', {}, 'Saves this study’s images and your case notes as one ZIP. Opening the ZIP in Lightbox brings the notes back.'),
    h('label', { class: 'chk' }, anon, h('span', {}, 'Anonymise first (recommended before sharing): removes names, IDs and other identifying details, and shifts dates.')),
    h('p', { class: 'muted small' }, 'Text burned into the pixels (common on ultrasound and scanned documents) is not removed. Check the images, or use Anonymise from the toolbar to black out areas.'));
  d.foot.append(h('button', { class: 'btn', onclick: d.close }, 'Cancel'), h('button', { class: 'btn primary', onclick: () => { d.close(); exportCase(st, anon.checked); } }, 'Export'));
}
async function exportCase(st: Study, anon: boolean) {
  const note = getNote(st.uid) ?? {};
  const slug = (note.title || note.diagnosis || st.desc || 'case').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'case';
  const files: Record<string, Uint8Array> = {};
  let uid = st.uid;
  try {
    if (anon) {
      const opt = { ...defaultOptions(), patientName: `CASE^${slug.toUpperCase().slice(0, 20)}`, patientId: `CASE-${Math.random().toString(36).slice(2, 8).toUpperCase()}` };
      const r = await anonymiseSeries(st.series, opt, (a, b) => showProgress(a / b, `Anonymising ${a} of ${b}`));
      for (const f of r.files) files[f.path] = f.bytes;
      uid = '';
    } else {
      let k = 0;
      for (const s of st.series) for (const inst of s.instances) files[`${String(s.number).padStart(3, '0')}_${(s.desc || s.modality).replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 30)}/IM${String(++k).padStart(5, '0')}.dcm`] = inst.file.raw;
    }
  } catch (e: any) { hideProgress(); showToast(`Export failed: ${e?.message ?? e}`, 'err'); return; }
  hideProgress();
  const cf: CaseFile = { lightboxCase: 1, studies: [{ uid, note }] };
  files[CASE_JSON] = new TextEncoder().encode(JSON.stringify(cf, null, 2));
  await saveFile(`${slug}.zip`, zipSync(files, { level: 0 }), 'application/zip');
  showToast(anon ? 'Anonymised case saved with your notes' : 'Case saved with your notes', 'ok');
}
let importedNotes: CaseFile['studies'] = [];
function applyImportedNotes(fresh: Study[]) {
  if (!importedNotes.length) return;
  let n = 0;
  for (const it of importedNotes) {
    const st = lib.studies.find((s) => s.uid === it.uid) ?? (fresh.length === 1 ? fresh[0] : null);
    if (st && !getNote(st.uid)) { setNote(st.uid, it.note); n++; }
  }
  importedNotes = [];
  if (n) { renderStudies(); showToast(`Case notes imported for ${n} stud${n === 1 ? 'y' : 'ies'}`, 'ok'); }
}

// ---------------- saved hanging protocols ----------------
function saveProtocolDialog() {
  const v = activeVp(); const st = v?.series?.study;
  if (!st || app.mpr) { showToast('Arrange a study the way you like it first'); return; }
  const d = dialog('Save layout for this kind of study', { narrow: true });
  const mod = mainModality(st);
  const w = descWords(st.desc);
  const name = h('input', { class: 'inp', value: (st.desc.toUpperCase().startsWith(mod) ? st.desc : `${mod} ${st.desc}`).trim() }) as HTMLInputElement;
  const boxes = w.map((x) => { const c = h('input', { type: 'checkbox', checked: true, value: x }) as HTMLInputElement; return [c, h('label', { class: 'chip-chk' }, c, x)] as const; });
  d.body.append(
    h('p', {}, `Next time you open a ${mod} study${w.length ? ' whose description includes the ticked words' : ''}, it will open in this ${rows} × ${cols} layout with the same series and windows.`),
    h('label', { class: 'fld' }, h('span', {}, 'Name'), name),
    ...(w.length ? [h('div', { class: 'chips' }, ...boxes.map((b) => b[1]))] : []));
  d.foot.append(h('button', { class: 'btn', onclick: d.close }, 'Cancel'), h('button', {
    class: 'btn primary', onclick: () => {
      const panes = visible().map((x) => (x.series && x.mode === 'stack' ? { desc: x.series.desc, modality: x.series.modality, ww: x.wlSet ? x.ww : undefined, wc: x.wlSet ? x.wc : undefined, invert: x.invert || undefined, cmap: x.cmap !== 'grey' ? x.cmap : undefined } : { desc: '', modality: '' }));
      const p: Protocol = { id: Math.random().toString(36).slice(2), name: name.value.trim() || 'My layout', modality: mod, words: boxes.filter((b) => b[0].checked).map((b) => b[0].value), rows, cols, panes };
      const list = loadProtocols().filter((q) => !(q.modality === p.modality && q.words.join() === p.words.join()));
      saveProtocols([...list, p]); d.close(); showToast(`Saved “${p.name}”. Matching studies will open this way.`, 'ok');
    },
  }, 'Save'));
}
function protocolsDialog() {
  const d = dialog('Saved layouts', { narrow: true });
  const draw = () => {
    d.body.textContent = '';
    const list = loadProtocols();
    if (!list.length) d.body.append(h('p', { class: 'muted' }, 'None yet. Arrange a study, then choose Layout → Save layout for this kind of study.'));
    for (const p of list) d.body.append(h('div', { class: 'proto-row' },
      h('div', {}, h('b', {}, p.name), h('div', { class: 'muted small' }, `${p.modality}${p.words.length ? ' · “' + p.words.join(' ') + '”' : ''} · ${p.rows} × ${p.cols}`)),
      h('button', { class: 'btn sm', 'aria-label': 'Delete', html: icon('trash'), onclick: () => { saveProtocols(loadProtocols().filter((q) => q.id !== p.id)); draw(); } })));
  };
  draw();
  d.foot.append(h('button', { class: 'btn primary', onclick: d.close }, 'Done'));
}
/** Hang a study by a saved protocol. Returns false when none applies. */
function applyProtocol(st: Study): boolean {
  const p = protocolFor(st); if (!p) return false;
  const list = st.series.filter((s) => s.kind === 'image');
  if (!list.length) return false;
  saved = null; setLayout(p.rows, p.cols);
  const used = new Set<Series>();
  p.panes.slice(0, p.rows * p.cols).forEach((pp, i) => {
    const v = viewports[i];
    const s = pp.desc || pp.modality ? seriesForPane(pp, list, used) : undefined;
    if (!s) { v.clear(); return; }
    used.add(s); v.setSeries(s);
    if (pp.ww != null && pp.wc != null) { v.ww = pp.ww; v.wc = pp.wc; v.wlSet = true; }
    if (pp.invert) v.invert = true;
    if (pp.cmap) v.cmap = pp.cmap;
    v.draw();
  });
  activate(viewports[0]);
  showToast(`Opened with your layout “${p.name}”`);
  return true;
}

// ---------------- presenting ----------------
function present() {
  togglePresent($('main'), () => { setTimeout(() => viewports.forEach((v) => v.resize?.()), 50); });
  setTimeout(() => viewports.forEach((v) => v.resize?.()), 300);
}

// ---------------- comparison (priors) ----------------
function compareMenuFor(st?: Study) {
  if (!st) return;
  const priors = priorsOf(st);
  if (!priors.length) { showToast('Open another study for this patient to compare'); return; }
  if (priors.length === 1) { compare(st, priors[0]); return; }
  const d = dialog('Compare with', { narrow: true });
  for (const p of priors) d.body.append(h('button', { class: 'btn', onclick: () => { d.close(); compare(st, p); } }, `${fmtDate(p.date) || 'Undated'} · ${p.desc || 'Study'}`));
}
/** Side by side: current series on the left, the closest match from the other study on the right, scrolling linked. */
/** The series in study b that best matches `left` (same modality, plane and description). */
function bestMatch(left: Series, b: Study): Series | undefined {
  const normal = (s: Series) => s.images[0]?.geo?.normal;
  const words = (t: string) => new Set(t.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  const score = (s: Series) => {
    if (s.kind !== 'image') return -1;
    let k = 0;
    if (s.modality === left.modality) k += 4;
    const n1 = normal(s), n0 = normal(left);
    if (n1 && n0 && Math.abs(n1[0] * n0[0] + n1[1] * n0[1] + n1[2] * n0[2]) > 0.9) k += 3;
    const wa = words(left.desc), wb = words(s.desc);
    for (const w of wa) if (wb.has(w)) k += 1;
    if (s.images.length < 4) k -= 2; // scouts last
    return k + Math.min(1, s.images.length / 50);
  };
  return [...b.series].filter((s) => s.kind === 'image').sort((x, y) => score(y) - score(x))[0];
}
function lineUp(ref: Viewport, others: Viewport[]) {
  const f = ref.series && ref.series.images.length > 1 ? ref.index / (ref.series.images.length - 1) : 0.5;
  for (const x of others) if (x.series?.kind === 'image') x.setIndex(Math.round(f * (x.series.images.length - 1)));
}
/** Side by side: current series on the left, the closest match from the other study on the right, scrolling linked. */
function compare(a: Study, b: Study) {
  exitMprIfNeeded();
  const v = activeVp();
  const left = v?.series && v.series.study === a ? v.series : a.series.find((s) => s.kind === 'image');
  if (!left) return;
  const right = bestMatch(left, b);
  if (!right) return;
  saved = null;
  setLayout(1, 2);
  const newer = (a.date || '') >= (b.date || '');
  viewports[0].setSeries(newer ? left : right);
  viewports[1].setSeries(newer ? right : left);
  const ref = viewports[newer ? 0 : 1];
  ref.setIndex(v?.series === left ? v.index : Math.floor(left.images.length / 2));
  lineUp(ref, viewports.slice(0, 2).filter((x) => x !== ref));
  activate(viewports[0]);
  app.syncScroll = true; relink(); updateToolbar(); updateStatus();
  showToast('Side by side, scrolling linked. Press K to unlink, adjust one side, then K again.');
}
/** A study dropped on a viewport: pick its best-matching series for comparison. */
function dropStudy(v: Viewport, study: Study) {
  exitMprIfNeeded();
  const ref = visible().find((x) => x !== v && x.series?.kind === 'image' && x.series.study !== study)
    ?? (v.series?.kind === 'image' && v.series.study !== study ? v : null);
  if (!ref) { showStudy(study.series); return; }
  const match = bestMatch(ref.series!, study);
  if (!match) { showToast('That study has no images to compare'); return; }
  let target = v;
  if (ref === v) {
    // only one image on screen: make room for the comparison on the right
    if (rows * cols === 1) { const keep = v.series!, idx = v.index; saved = null; setLayout(1, 2); viewports[0].setSeries(keep); viewports[0].setIndex(idx); target = viewports[1]; }
    else target = visible().find((x) => x !== v && !x.series) ?? visible().find((x) => x !== v)!;
  }
  const r = ref === v && rows * cols === 2 ? viewports[0] : ref;
  target.setSeries(match);
  lineUp(r, [target]);
  activate(target);
  app.syncScroll = true; relink(); updateToolbar(); updateStatus(); markShown();
  const when = fmtDate(study.date);
  showToast(`Comparing with ${when ? when + ' · ' : ''}${match.desc || match.modality}. Scrolling linked (K to unlink).`);
}

// ---------------- saved library ----------------
const savedEl = $('saved');
let savedList: store.SavedStudy[] = [];
async function renderSaved() {
  savedList = (await store.listSaved()).sort((a, b) => b.savedAt - a.savedAt);
  savedEl.textContent = '';
  const notOpen = savedList.filter((s) => !lib.studies.some((o) => o.uid === s.uid));
  if (!notOpen.length) return;
  savedEl.append(h('div', { class: 'saved-h' }, h('span', {}, `Kept on this computer`), h('button', { class: 'link', onclick: () => worklist() }, 'See all')));
  for (const s of notOpen.slice(0, 8)) {
    const b = h('button', { class: 'saved-row', 'data-tip': 'Open this study, or drag it onto a viewport to compare' },
      h('b', {}, pname(s)),
      h('span', { class: 'muted' }, [pdate(s.date), s.modalities.join('/'), s.desc].filter(Boolean).join(' · ')));
    b.onclick = () => openSaved(s.uid);
    b.draggable = true;
    b.ondragstart = (e) => { e.dataTransfer!.setData('text/x-saved', s.uid); e.dataTransfer!.effectAllowed = 'copy'; document.body.classList.add('dragging-study'); };
    b.ondragend = () => document.body.classList.remove('dragging-study');
    savedEl.append(b);
  }
  if (notOpen.length > 8) savedEl.append(h('button', { class: 'link', onclick: () => worklist() }, `${notOpen.length - 8} more…`));
}
async function openSaved(uid: string, show = true) {
  const open = lib.studies.find((s) => s.uid === uid);
  if (open) { if (show) showStudy(open.series); return; }
  showProgress(0.3, 'Opening from library…');
  const files = await store.loadStudyFiles(uid);
  if (!files.length) { hideProgress(); showToast('That study could not be read from storage', 'err'); return; }
  await loadBuffers(files, 'Opened', true, show);
}
async function persist(files: DicomFile[]) {
  if (!prefs.keepLibrary || !files.length) return;
  const by = new Map<string, DicomFile[]>();
  for (const f of files) { const u = f.ds.str(0x0020000d) || 'unknown-study'; if (!by.has(u)) by.set(u, []); by.get(u)!.push(f); }
  let ok = true;
  for (const [uid, fs] of by) {
    const st = lib.studies.find((s) => s.uid === uid);
    if (!st || st.demo) continue;
    try {
      const have = await store.savedSops(uid);
      const add = fs.map((f) => ({ sop: f.ds.str(0x00080018) || f.name, bytes: f.raw })).filter((x) => !have.has(x.sop));
      if (!add.length) continue;
      await store.saveFiles({ uid, patientName: st.patientName, patientId: st.patientId, birthDate: st.birthDate, sex: st.sex, date: st.date, desc: st.desc, accession: st.accession, modalities: [...new Set(st.series.map((s) => s.modality))], series: st.series.length }, add);
    } catch { ok = false; }
  }
  if (!ok) showToast('Some files could not be kept: this computer’s browser storage may be full', 'err');
  renderSaved();
}

function worklist() {
  const d = dialog('Study list');
  const q = h('input', { class: 'inp', type: 'search', placeholder: 'Search name, ID, date, description, diagnosis, tags…', 'aria-label': 'Search studies' }) as HTMLInputElement;
  const info = h('span', { class: 'muted small' });
  const body = h('tbody');
  let sortKey: string = 'date', asc = false;
  const cols: [string, string][] = [['patientName', 'Patient'], ['patientId', 'ID'], ['birthDate', 'Born'], ['date', 'Study date'], ['modalities', 'Mod.'], ['desc', 'Description'], ['dx', 'Diagnosis / tags'], ['files', 'Images'], ['where', 'Status']];
  const headRow = h('tr', {}, ...cols.map(([k, l]) => { const th = h('th', { class: 'sortable', 'aria-sort': 'none' }, l); th.onclick = () => { asc = sortKey === k ? !asc : true; sortKey = k; draw(); }; return th; }), h('th', {}, ''));
  type Row = { dx?: string; uid: string; patientName: string; patientId: string; birthDate: string; date: string; modalities: string; desc: string; files: number; open: boolean; kept: boolean; bytes: number };
  const rowsAll = (): Row[] => {
    const m = new Map<string, Row>();
    for (const s of savedList) m.set(s.uid, { uid: s.uid, patientName: s.patientName, patientId: s.patientId, birthDate: s.birthDate, date: s.date, modalities: s.modalities.join('/'), desc: s.desc, files: s.files, open: false, kept: true, bytes: s.bytes });
    for (const s of lib.studies) {
      const r = m.get(s.uid);
      const files = s.series.reduce((n, x) => n + x.instances.length, 0);
      m.set(s.uid, { uid: s.uid, patientName: s.patientName, patientId: s.patientId, birthDate: s.birthDate, date: s.date, modalities: [...new Set(s.series.map((x) => x.modality))].join('/'), desc: s.desc, files: Math.max(files, r?.files ?? 0), open: true, kept: !!r, bytes: r?.bytes ?? 0 });
    }
    for (const r of m.values()) { const n = getNote(r.uid); r.dx = n ? [n.diagnosis || n.title, ...(n.tags ?? []).map((t) => '#' + t)].filter(Boolean).join(' ') : ''; }
    return [...m.values()];
  };
  const draw = () => {
    const t = q.value.trim().toLowerCase();
    const all = rowsAll();
    let list = all.filter((r) => !t || [fmtPN(r.patientName), r.patientId, fmtDate(r.date), r.date, r.desc, r.modalities, noteText(r.uid)].join(' ').toLowerCase().includes(t));
    list = list.sort((a, b) => { const x = (a as any)[sortKey === 'where' ? 'open' : sortKey], y = (b as any)[sortKey === 'where' ? 'open' : sortKey]; return (x > y ? 1 : x < y ? -1 : 0) * (asc ? 1 : -1); });
    headRow.querySelectorAll('th').forEach((th, i) => th.setAttribute('aria-sort', cols[i]?.[0] === sortKey ? (asc ? 'ascending' : 'descending') : 'none'));
    body.textContent = '';
    for (const r of list) {
      const open = h('button', { class: 'btn sm primary', onclick: () => { d.close(); openSaved(r.uid); } }, 'Open');
      const del = h('button', { class: 'btn sm', 'data-tip': r.kept ? 'Delete from this computer' : 'Close study', 'aria-label': 'Remove', html: icon('trash') });
      del.onclick = async () => {
        if (r.kept) { if (!confirm2(`Delete ${fmtPN(r.patientName) || 'this study'} (${fmtDate(r.date)}) from this computer? Open copies stay open until closed.`)) return; await store.deleteSaved(r.uid); savedList = savedList.filter((s) => s.uid !== r.uid); }
        else { const st = lib.studies.find((s) => s.uid === r.uid); if (st) closeStudy(st.uid, !!st.demo); }
        draw(); renderSaved();
      };
      const tr = h('tr', { class: r.open ? 'is-open' : '' },
        h('td', {}, h('b', {}, pname(r))), h('td', {}, app.hidePHI ? '' : r.patientId), h('td', {}, pdate(r.birthDate)), h('td', {}, pdate(r.date)),
        h('td', {}, r.modalities), h('td', {}, r.desc), h('td', { class: 'dx' }, r.dx ?? ''), h('td', { class: 'num' }, String(r.files)),
        h('td', {}, h('span', { class: 'pill' + (r.open ? ' on' : '') }, r.open ? 'Open' : 'Kept'), r.kept && r.open ? h('span', { class: 'pill' }, 'Kept') : null),
        h('td', { class: 'acts' }, open, del));
      tr.ondblclick = () => { d.close(); openSaved(r.uid); };
      body.append(tr);
    }
    if (!list.length) body.append(h('tr', {}, h('td', { colspan: '10', class: 'muted' }, all.length ? 'No studies match.' : 'No studies yet. Open some DICOM files and they will be listed here.')));
    const bytes = all.reduce((n, r) => n + (r.kept ? r.bytes : 0), 0);
    info.textContent = `${all.length} stud${all.length === 1 ? 'y' : 'ies'} · ${all.filter((r) => r.kept).length} kept on this computer (${fmtBytes(bytes)})`;
  };
  q.oninput = draw;
  d.body.append(h('div', { class: 'wl-top' }, q, info), h('div', { class: 'tag-wrap' }, h('table', { class: 'tags wl' }, h('thead', {}, headRow), body)),
    h('p', { class: 'muted small' }, prefs.keepLibrary ? 'Studies you open are kept in this browser’s storage on this computer, so they are here next time. Nothing is uploaded. Turn this off in Settings.' : 'Keeping studies is off (Settings → Keep opened studies).'));
  d.foot.append(h('label', { class: 'btn', for: 'in-files' }, 'Open files…'), h('button', { class: 'btn primary', onclick: d.close }, 'Done'));
  draw();
  store.listSaved().then((l) => { savedList = l; draw(); });
  setTimeout(() => q.focus());
}
function confirm2(msg: string) { try { return window.confirm(msg); } catch { return true; } }

// ---------------- measurements panel ----------------
const measuresEl = $('measures');
function measureRows() {
  const s = activeVp()?.series;
  return annotations.list.filter((a) => !s || a.series === s.uid);
}
function renderMeasures() {
  measuresEl.textContent = '';
  const v = activeVp();
  const list = measureRows();
  $('m-count').textContent = list.length ? `${list.length} on this series` : '';
  ($('m-copy') as HTMLButtonElement).disabled = ($('m-csv') as HTMLButtonElement).disabled = !list.length;
  if (!list.length) {
    measuresEl.append(h('p', { class: 'muted small' }, 'No measurements on this series yet. Pick Length, Angle, Ellipse or another tool and drag on the image.'));
    return;
  }
  list.forEach((a, n) => {
    const del = h('button', { 'aria-label': 'Delete measurement', 'data-tip': 'Delete', html: icon('close') });
    del.onclick = (e) => { e.stopPropagation(); annotations.remove(a.id); };
    const row = h('div', { class: 'mrow' + (v?.selected === a.id ? ' sel' : ''), role: 'button', tabindex: '0' }, h('b', {}, h('i', { html: icon(a.kind) }), `${n + 1}. ${KIND_LABEL[a.kind]}`), del,
      h('span', { class: 'v' }, a.kind === 'text' || a.kind === 'arrow' ? a.text ?? '' : (a.stats ?? []).join('\n') || 'Scroll to its slice to compute'));
    row.onclick = () => {
      if (!v) return;
      v.selected = a.id;
      if (!a.imgKey && v.mode === 'stack') v.jumpTo(a.pts[0]);
      if (a.imgKey && v.mode === 'stack') { const i = v.series!.images.findIndex((x) => x.id === a.imgKey); if (i >= 0) v.setIndex(i); }
      v.draw(); renderMeasures();
    };
    row.onkeydown = (e) => { if (e.key === 'Enter') row.click(); };
    measuresEl.append(row);
  });
}
const measureText = () => measureRows().map((a, i) => `${i + 1}. ${KIND_LABEL[a.kind]}: ${a.kind === 'text' || a.kind === 'arrow' ? a.text ?? '' : (a.stats ?? []).join('; ')}`).join('\n');
$('m-copy').onclick = async () => { try { await navigator.clipboard.writeText(measureText()); showToast('Measurements copied', 'ok'); } catch { showToast('Copying is blocked here. Use Save CSV.', 'err'); } };
$('m-csv').onclick = () => {
  const s = activeVp()?.series;
  const rowsOut = [['#', 'series', 'type', 'readout', 'text']];
  measureRows().forEach((a, i) => rowsOut.push([String(i + 1), s ? `${s.number} ${s.desc}` : a.series, KIND_LABEL[a.kind], (a.stats ?? []).join(' | '), a.text ?? '']));
  saveFile('measurements.csv', rowsOut.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')).join('\n'), 'text/csv');
};
annotations.on(() => { redrawAll(); setTimeout(renderMeasures, 30); });

// ---------------- notes ----------------
const notes = $('notes') as HTMLTextAreaElement;
function loadNotes() {
  const st = activeVp()?.series?.study;
  $('notes-for').textContent = st ? `Report for ${pname(st)}${st.desc ? ' · ' + st.desc : ''}. Saved in this browser as you type.` : 'Show a study to write a report about it.';
  notes.disabled = !st;
  try { notes.value = st ? localStorage.getItem('lb.notes.' + st.uid) ?? '' : ''; } catch { notes.value = ''; }
}
notes.oninput = () => { const st = activeVp()?.series?.study; if (st) try { localStorage.setItem('lb.notes.' + st.uid, notes.value); } catch { /* storage unavailable */ } };
$('notes-save').onclick = () => saveFile('notes.txt', notes.value, 'text/plain');

// ---------------- tabs & side panel ----------------
document.querySelectorAll<HTMLElement>('.tab').forEach((t) => t.onclick = () => {
  document.querySelectorAll('.tab').forEach((x) => { x.classList.toggle('on', x === t); x.setAttribute('aria-selected', String(x === t)); });
  document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('on', p.id === 'pane-' + t.dataset.tab));
  if (t.dataset.tab === 'measures') renderMeasures();
});
const appEl = $('app');
const narrow = () => matchMedia('(max-width: 860px)').matches;
function toggleSide() {
  if (narrow()) { $('side').classList.toggle('open'); return; }
  prefs.side = appEl.classList.contains('side-hidden');
  appEl.classList.toggle('side-hidden', !prefs.side);
  savePrefs();
  requestAnimationFrame(() => visible().forEach((v) => v.resize()));
}
appEl.classList.toggle('side-hidden', !prefs.side);
$('btn-side').onclick = toggleSide;
$('btn-about').onclick = () => welcome();
const closeSideNarrow = () => $('side').classList.remove('open');
// on small screens the study browser slides over the image: a tap anywhere else closes it
document.addEventListener('pointerdown', (e) => {
  const side = $('side');
  if (!narrow() || !side.classList.contains('open')) return;
  const t = e.target as HTMLElement;
  if (side.contains(t) || t.closest('#btn-side, #pb-series, #modal-root, .menu, .sheet-scrim, .scrim')) return;
  closeSideNarrow();
}, true);
$('btn-worklist').innerHTML = icon('list') + '<span>Study list</span>';
$('btn-worklist').onclick = () => worklist();
$('btn-cases').innerHTML = icon('star') + '<span>Cases</span>';
$('btn-cases').dataset.tip = 'Real teaching cases';
$('btn-cases').onclick = () => caseLibrary();

// ---------------- status bar ----------------
const TOOL_NAME: Record<string, string> = { freehand: 'Freehand ROI', calibrate: 'Calibrate', grow: 'Lesion volume: click inside a lesion', wl: 'Window/level', pan: 'Pan', zoom: 'Zoom', scroll: 'Scroll', magnify: 'Loupe', length: 'Length', angle: 'Angle', cobb: 'Cobb angle', ellipse: 'Ellipse', rect: 'Rectangle', probe: 'Point value', arrow: 'Arrow', text: 'Text', crosshair: 'Crosshair' };
function updateStatus() {
  $('st-mouse').innerHTML = `<i>${icon('mouse')}</i><b>Left</b> ${TOOL_NAME[app.tool] ?? app.tool}<b>Right</b> ${app.tool === 'wl' ? 'Zoom' : 'Window'} · click for menu<b>Middle</b> Pan<b>Wheel</b> Slices`;
  const st = activeVp()?.series?.study;
  $('st-pt').textContent = !st ? '' : app.hidePHI ? [pname(st), st.sex, st.desc].filter(Boolean).join('  ·  ') : [fmtPN(st.patientName) || 'Unnamed', st.patientId && `ID ${st.patientId}`, st.birthDate && `Born ${fmtDate(st.birthDate)}`, st.sex, st.date && `Study ${fmtDate(st.date)}`, st.desc].filter(Boolean).join('  ·  ');
  $('st-right').textContent = [app.hidePHI ? 'Teaching mode' : '', app.syncScroll ? 'Scroll linked' : '', `${lib.studies.length} open`, 'Local only · not for diagnosis'].filter(Boolean).join('  ·  ');
}

// ---------------- text annotation input ----------------
function textPrompt(v: Viewport, x: number, y: number, done: (t: string) => void, opts: { placeholder?: string; number?: boolean; value?: string } = {}) {
  const inp = h('input', { class: 'inp', placeholder: opts.placeholder ?? 'Label', 'aria-label': opts.placeholder ?? 'Label text', type: opts.number ? 'number' : 'text', value: opts.value, min: opts.number ? '0' : null, step: opts.number ? 'any' : null, style: { width: '200px' } }) as HTMLInputElement;
  const pop = h('div', { class: 'text-pop', style: { left: `${Math.max(8, Math.min(x, v.root.clientWidth - 280))}px`, top: `${Math.max(8, Math.min(y, v.root.clientHeight - 60))}px` } }, inp,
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
    } else if (isCaseJson(it.name)) {
      try { const j = JSON.parse(new TextDecoder().decode(b)) as CaseFile; if (j?.lightboxCase === 1 && Array.isArray(j.studies)) importedNotes.push(...j.studies); } catch { /* not ours */ }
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
    if (/^\.|\/\./.test((f as any).webkitRelativePath || f.name) || /\.(txt|xml|html?|exe|ini|inf|pdf|jpg|png)$/i.test(f.name) && !/\.dcm$/i.test(f.name)) continue;
    bufs.push({ name: (f as any).webkitRelativePath || f.name, bytes: new Uint8Array(await f.arrayBuffer()), file: f });
    if (++i % 25 === 0) showProgress((i / files.length) * 0.5, `Reading ${i} of ${files.length} files`);
  }
  await loadBuffers(bufs);
}
async function loadBuffers(raw: Buf[], label?: string, fromStore = false, show = true) {
  showProgress(0.5, 'Reading files…');
  let bufs: Buf[];
  try { bufs = await expand(raw); } catch (e: any) { hideProgress(); showToast(`Could not open archive: ${e?.message ?? e}`, 'err'); return; }
  let added = 0, skipped = 0, dup = 0;
  const before = new Set(lib.studies.map((s) => s.uid));
  const fresh: DicomFile[] = [];
  for (let i = 0; i < bufs.length; i++) {
    const f = tryParse(bufs[i].bytes, bufs[i].name);
    if (!f) { skipped++; continue; }
    const r = lib.addFile(f, bufs[i].file ?? null);
    if (r === 'added') { added++; fresh.push(f); } else if (r === 'duplicate') dup++; else skipped++;
    if (i % 40 === 0) { showProgress(0.5 + (i / bufs.length) * 0.5, `Indexing ${i + 1} of ${bufs.length}`); await new Promise((r) => setTimeout(r)); }
  }
  hideProgress();
  renderStudies();
  await loadNewSegs();
  const parts = [`${label ?? 'Opened'} ${added} file${added === 1 ? '' : 's'}`];
  if (dup) parts.push(`${dup} already open`);
  if (skipped) parts.push(`${skipped} not DICOM`);
  showToast(parts.join(' · '), added ? 'ok' : 'err');
  const freshStudies = lib.studies.filter((s) => !before.has(s.uid));
  applyImportedNotes(freshStudies);
  if (freshStudies.length && show) showStudy(freshStudies[0].series);
  if (!fromStore) persist(fresh);
  return freshStudies;
}
/** Hanging protocol: main series first (scouts/localisers and documents last), layout sized to the study. */
function showStudy(series: Series[], useProtocol = true) {
  exitMprIfNeeded();
  const st0 = series[0]?.study;
  if (useProtocol && st0 && series.length === st0.series.length && applyProtocol(st0)) { updateEmptyHints(); markShown(); loadNotes(); updateStatus(); return; }
  const img = series.filter((s) => s.kind === 'image');
  const big = Math.max(0, ...img.map((s) => s.images.length));
  const isScout = (s: Series) => /scout|locali[sz]er|topogram|survey|surview/i.test(s.desc) || (big >= 20 && s.images.length <= 3 && s.modality !== 'CR' && s.modality !== 'DX');
  const ordered = [...img.filter((s) => !isScout(s)), ...img.filter(isScout)];
  const list = ordered.length ? ordered : series;
  const n = Math.min(list.length, 4);
  const [r, c] = n <= 1 ? [1, 1] : n === 2 ? [1, 2] : n === 3 ? [1, 3] : [2, 2];
  saved = null;
  setLayout(r, c);
  list.slice(0, r * c).forEach((s, i) => viewports[i].setSeries(s));
  for (let i = list.length; i < r * c; i++) viewports[i].clear();
  activate(viewports[0]);
  updateEmptyHints(); markShown(); loadNotes(); updateStatus();
}
function fillEmpty() {
  const used = new Set(visible().map((v) => v.series?.uid));
  const st = activeVp()?.series?.study;
  const pool = [...(st?.series ?? []), ...lib.allSeries].filter((s, i, a) => s.kind === 'image' && !used.has(s.uid) && a.indexOf(s) === i);
  for (const v of visible()) if (v.mode === 'empty' && pool.length) v.setSeries(pool.shift()!);
  updateEmptyHints();
}

async function loadDemo() {
  if (lib.studies.some((s) => s.demo)) { showToast('Demo scans are already open'); return; }
  try { localStorage.removeItem('lb.noDemo'); } catch { /* ignore */ }
  const { makeDemo } = await import('./demo');
  const files: DicomFile[] = await makeDemo((f, l) => showProgress(f, l));
  hideProgress();
  const before = new Set(lib.studies.map((s) => s.uid));
  for (const f of files) lib.addFile(f);
  const fresh = lib.studies.filter((s) => !before.has(s.uid));
  fresh.forEach((s) => { s.demo = true; s.series.forEach((x) => demoSeries.add(x.uid)); });
  renderStudies();
  const head = fresh.find((s) => s.desc.includes('Head'));
  if (head) showStudy(head.series);
}

$('in-files').onchange = (e) => { const i = e.target as HTMLInputElement; loadFileList(Array.from(i.files ?? [])); i.value = ''; i.blur(); closeSideNarrow(); };
$('in-dir').onchange = (e) => { const i = e.target as HTMLInputElement; loadFileList(Array.from(i.files ?? [])); i.value = ''; i.blur(); closeSideNarrow(); };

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

// ---------------- key images ----------------
let keys: store.KeyImage[] = [];
const keyUrls = new Map<string, string>();
const curImgId = (v: Viewport) => (v.mode === 'stack' ? v.series?.images[v.index]?.id : v.img?.key) ?? '';
function isKeyShown(v: Viewport) { const id = curImgId(v); return !!id && keys.some((k) => k.imgId === id); }
async function toggleKey(v: Viewport) {
  if (!v.img || !v.series || (v.mode !== 'stack' && v.mode !== 'mpr')) { showToast('Show an image first'); return; }
  const id = curImgId(v);
  const have = keys.find((k) => k.imgId === id);
  if (have) { await store.deleteKey(have.id); keys = keys.filter((k) => k !== have); renderKeys(); redrawAll(); showToast('Key image removed'); return; }
  const blob = await viewCanvas(v);
  if (!blob) return;
  const s = v.series;
  const label = `${s.modality} ${s.desc || 'Se ' + s.number} · ${v.mode === 'mpr' ? (v.root.querySelector('.vh-series span')?.textContent ?? 'MPR') : `Im ${v.index + 1}/${s.images.length}`}`;
  const k: store.KeyImage = { id: 'k' + Date.now().toString(36), study: s.study.uid, series: s.uid, imgId: id, index: v.index, ww: v.ww, wc: v.wc, invert: v.invert, cmap: v.cmap, caption: '', label, created: Date.now(), png: blob };
  keys.push(k);
  if (!(await store.putKey(k).catch(() => false))) showToast('Starred for this session (this browser cannot keep it)');
  else showToast('Starred as key image. See the Keys tab.', 'ok');
  renderKeys(); redrawAll();
}
function keyUrl(k: store.KeyImage) { let u = keyUrls.get(k.id); if (!u) { u = URL.createObjectURL(k.png); keyUrls.set(k.id, u); } return u; }
function renderKeys() {
  const el = $('keys'); el.textContent = '';
  const n = $('keys-n'); n.hidden = !keys.length; n.textContent = String(keys.length);
  $('keys-info').textContent = keys.length ? `${keys.length} key image${keys.length === 1 ? '' : 's'}` : '';
  ($('keys-show') as HTMLButtonElement).disabled = ($('keys-zip') as HTMLButtonElement).disabled = !keys.length;
  if (!keys.length) { el.append(h('p', { class: 'muted small' }, 'Star important images with the ☆ at the top of a viewport (or press *). They collect here with captions, ready to present as a slideshow.')); return; }
  for (const k of keys) {
    const cap = h('input', { class: 'inp sm', value: k.caption, placeholder: 'Caption, e.g. “Left parietal haematoma”', 'aria-label': 'Caption' }) as HTMLInputElement;
    cap.onchange = () => { k.caption = cap.value; store.putKey(k).catch(() => {}); };
    cap.onkeydown = (e) => e.stopPropagation();
    const del = h('button', { class: 'kx', 'aria-label': 'Remove key image', 'data-tip': 'Remove', html: icon('close') });
    del.onclick = async () => { await store.deleteKey(k.id); keys = keys.filter((x) => x !== k); renderKeys(); redrawAll(); };
    const img = h('img', { src: keyUrl(k), alt: k.caption || k.label });
    img.onclick = () => gotoKey(k);
    el.append(h('div', { class: 'kcard' }, h('div', { class: 'kimg', 'data-tip': 'Go to this image' }, img, del), h('span', { class: 'muted small' }, k.label), cap));
  }
}
async function gotoKey(k: store.KeyImage) {
  let s = lib.allSeries.find((x) => x.uid === k.series);
  if (!s && savedList.some((x) => x.uid === k.study)) { await openSaved(k.study); s = lib.allSeries.find((x) => x.uid === k.series); }
  if (!s) { showToast('That study is not open'); return; }
  exitMprIfNeeded();
  const v = activeVp() ?? viewports[0];
  const i = s.images.findIndex((im) => im.id === k.imgId);
  v.setSeries(s, i >= 0 ? i : k.index);
  v.ww = k.ww; v.wc = k.wc; v.wlSet = true; v.invert = k.invert; v.cmap = k.cmap; v.draw();
  closeSideNarrow();
}
const blobToDataURL = (b: Blob) => new Promise<string>((r) => { const f = new FileReader(); f.onload = () => r(f.result as string); f.readAsDataURL(b); });
$('keys-show').onclick = async () => {
  const slides = await Promise.all(keys.map(async (k) => ({ src: await blobToDataURL(k.png), caption: k.caption, label: k.label })));
  saveFile('key-images-slideshow.html', slideshowHTML('Key images', slides), 'text/html');
};
$('keys-zip').onclick = async () => {
  const files: Record<string, Uint8Array> = {};
  const lines: string[] = [];
  for (let i = 0; i < keys.length; i++) {
    const name = `key-${String(i + 1).padStart(2, '0')}.png`;
    files[name] = new Uint8Array(await keys[i].png.arrayBuffer());
    lines.push(`${name}\t${keys[i].caption}\t${keys[i].label}`);
  }
  files['captions.txt'] = new TextEncoder().encode(lines.join('\n'));
  saveFile('key-images.zip', zipSync(files, { level: 0 }), 'application/zip');
};

// ---------------- report templates ----------------
const tpl = $('tpl') as HTMLSelectElement;
for (const k of Object.keys(TEMPLATES)) tpl.append(h('option', { value: k }, k));
function insertText(t: string) {
  if (notes.disabled) { showToast('Show a study first'); return; }
  const at = notes.selectionStart ?? notes.value.length;
  notes.value = notes.value.slice(0, at) + (at && !notes.value.slice(0, at).endsWith('\n') ? '\n' : '') + t + notes.value.slice(at);
  notes.dispatchEvent(new Event('input')); notes.focus();
}
tpl.onchange = () => { if (tpl.value) insertText(TEMPLATES[tpl.value]); tpl.value = ''; };
$('ins-meas').onclick = () => { const t = measureText(); if (t) insertText('Measurements:\n' + t + '\n'); else showToast('No measurements on this series'); };
$('notes-copy').onclick = async () => { try { await navigator.clipboard.writeText(notes.value); showToast('Report copied', 'ok'); } catch { showToast('Copying is blocked here. Use Save as text.', 'err'); } };

// ---------------- hover to scrub thumbnails ----------------
studiesEl.addEventListener('pointermove', (e) => {
  const b = (e.target as HTMLElement).closest('.se') as HTMLElement | null;
  if (!b || e.pointerType === 'touch') return;
  const s = lib.allSeries.find((x) => x.uid === b.dataset.uid);
  const cv = b.querySelector('canvas') as HTMLCanvasElement | null;
  if (!s || !cv || s.images.length < 3) return;
  const r = cv.getBoundingClientRect();
  const f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  const i = Math.round(f * (s.images.length - 1));
  if (cv.dataset.i === String(i)) return;
  cv.dataset.i = String(i);
  let bar = b.querySelector('.scrub') as HTMLElement | null;
  if (!bar) { bar = h('i', { class: 'scrub' }); b.appendChild(bar); }
  bar.style.width = `${(f * 100).toFixed(1)}%`;
  paintThumb(cv, s.images[i]);
});
studiesEl.addEventListener('pointerout', (e) => {
  const b = (e.target as HTMLElement).closest('.se') as HTMLElement | null;
  if (!b || b.contains(e.relatedTarget as Node)) return;
  const s = lib.allSeries.find((x) => x.uid === b.dataset.uid);
  const cv = b.querySelector('canvas') as HTMLCanvasElement | null;
  b.querySelector('.scrub')?.remove();
  if (s && cv && cv.dataset.i) { delete cv.dataset.i; paintThumb(cv, s.images[Math.floor(s.images.length / 2)]); }
});

// ---------------- command search ----------------
interface Cmd { label: string; hint?: string; key?: string; run: () => void }
function commands(): Cmd[] {
  const out: Cmd[] = [];
  for (const t of TOOLS) if (typeof t === 'object' && !t.id.startsWith('q-')) out.push({ label: t.label === 'Window' ? 'Window presets' : t.label, hint: t.tip, key: t.key, run: () => (t.tool ? setTool(t.tool) : t.run?.(tbButtons.get(t.id)!)) });
  for (const t of MEASURE) out.push({ label: t.label, hint: 'Measurement tool', key: t.key, run: () => setTool(t.tool) });
  for (const p of PRESETS) out.push({ label: `${p.name} window`, hint: `W ${p.ww} L ${p.wc} · ${p.group}`, key: p.key, run: () => setPreset(p) });
  out.push({ label: 'Auto contrast', key: '9', run: () => autoContrast() }, { label: 'Type a window…', run: () => customWL() });
  for (const n of Object.keys(CMAPS)) out.push({ label: `Colour map: ${n}`, run: () => setCmap(n) });
  out.push({ label: 'Invert greyscale', key: 'I', run: () => withVp((v) => { v.invert = !v.invert; v.draw(); }) });
  for (const [r, c] of [[1, 1], [1, 2], [2, 1], [2, 2], [1, 3], [2, 3], [3, 3]]) out.push({ label: `Layout ${r} × ${c}`, run: () => { exitMprIfNeeded(); saved = null; setLayout(r, c); fillEmpty(); } });
  out.push(
    { label: 'Open files…', key: 'Ctrl+O', run: () => ($('in-files') as HTMLInputElement).click() },
    { label: 'Open folder…', run: () => ($('in-dir') as HTMLInputElement).click() },
    { label: 'Study list', key: 'N', run: () => worklist() },
    { label: 'Teaching cases (real scans)', run: () => caseLibrary() },
    ...CASES.map((c) => ({ label: `Case: ${c.title}`, run: () => openCase(c) })),
    { label: 'Fuse PET with CT (toggle)', key: 'U', run: () => toggleFusion() },
    { label: 'Show / hide outlines (segmentations)', key: 'Shift+O', run: () => toggleOutlines() },
    { label: 'Lesion volume (click inside a lesion)', key: 'Q', run: () => setTool('grow') },
    { label: 'Delete lesion volume outlines', run: () => clearGrowths() },
    { label: 'Presenting mode (laser pointer, pen)', key: 'Shift+P', run: () => present() },
    { label: 'Case notes and diagnosis for this study', run: () => { const st = activeVp()?.series?.study; if (st) noteDialog(st); else showToast('Show a study first'); } },
    { label: 'Export case with notes (ZIP)', run: () => { const st = activeVp()?.series?.study; if (st) exportCaseDialog(st); else showToast('Show a study first'); } },
    { label: 'Save layout for this kind of study', run: () => saveProtocolDialog() },
    { label: 'Saved layouts', run: () => protocolsDialog() },
    { label: 'Teaching mode (hide patient details)', key: 'Y', run: () => toggleTeaching() },
    { label: 'Settings', key: 'Ctrl+,', run: () => settingsDialog() },
    { label: 'Back up or restore library', run: () => settingsDialog() },
    { label: 'Star as key image', key: '*', run: () => { const v = activeVp(); if (v) toggleKey(v); } },
    { label: 'Key images slideshow', run: () => $('keys-show').click() },
    { label: 'Link / unlink scrolling', key: 'K', run: () => toggleLink() },
    { label: 'Reference lines on / off', key: 'G', run: () => { app.refLines = !app.refLines; savePrefs(); redrawAll(); } },
    { label: 'Overlay text on / off', key: 'O', run: () => { app.overlays = !app.overlays; savePrefs(); redrawAll(); } },
    { label: 'Show / hide study browser', key: 'B', run: () => toggleSide() },
    { label: 'Full screen', run: () => fullscreen() },
    { label: 'Compare with another study', run: () => compareMenuFor(activeVp()?.series?.study) },
    { label: 'Copy image', run: () => { const v = activeVp(); if (v) copyImage(v); } },
    { label: 'Save image as PNG', run: () => { const v = activeVp(); if (v) saveImage(v); } },
    { label: 'Report: insert template…', run: () => { openTab('notes'); tpl.focus(); } },
    { label: 'Load demo scans', run: () => loadDemo() },
    { label: 'Welcome tour', run: () => welcome() },
    { label: 'Keyboard shortcuts', key: '?', run: () => helpDialog() },
  );
  for (const st of lib.studies) out.push({ label: `Show study: ${pname(st)}`, hint: [pdate(st.date), st.desc].filter(Boolean).join(' · '), run: () => showStudy(st.series) });
  const st = activeVp()?.series?.study;
  if (st) for (const se of st.series) out.push({ label: `Series: ${se.desc || 'Series ' + se.number}`, hint: seriesLabel(se), run: () => { const v = activeVp(); if (v) { exitMprIfNeeded(); v.setSeries(se); } } });
  return out;
}
function palette() {
  closeMenu();
  const all = commands();
  const scrim = h('div', { class: 'scrim top' });
  const inp = h('input', { class: 'pal-in', placeholder: 'Type a command, window, tool or series…', 'aria-label': 'Search commands', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'pal-list' }) as HTMLInputElement;
  const list = h('div', { class: 'pal-list', id: 'pal-list', role: 'listbox' });
  const box = h('div', { class: 'pal', role: 'dialog', 'aria-label': 'Command search' }, inp, list);
  scrim.append(box);
  let shown: Cmd[] = [], sel = 0;
  const close = () => scrim.remove();
  const run = (c?: Cmd) => { if (!c) return; close(); setTimeout(() => c.run()); };
  const draw = () => {
    const words = inp.value.toLowerCase().split(/\s+/).filter(Boolean);
    const q = words.join(' ');
    const score = (c: Cmd) => { const l = c.label.toLowerCase(); return !q ? 0 : l.startsWith(q) ? 0 : l.split(/\W+/).some((w) => w.startsWith(words[0])) ? 1 : l.includes(q) ? 2 : 3; };
    shown = all.filter((c) => { const t = (c.label + ' ' + (c.hint ?? '')).toLowerCase(); return words.every((w) => t.includes(w)); })
      .map((c, i) => ({ c, i, k: score(c) })).sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.c).slice(0, 60);
    sel = Math.min(sel, Math.max(0, shown.length - 1));
    list.textContent = '';
    shown.forEach((c, i) => {
      const row = h('div', { class: 'pal-row' + (i === sel ? ' on' : ''), role: 'option', 'aria-selected': String(i === sel) }, h('span', {}, h('b', {}, c.label), c.hint ? h('small', {}, c.hint) : null), c.key ? h('kbd', {}, c.key) : null);
      row.onpointerdown = (e) => { e.preventDefault(); run(c); };
      list.append(row);
    });
    if (!shown.length) list.append(h('div', { class: 'pal-empty' }, 'Nothing matches'));
    (list.children[sel] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' });
  };
  inp.oninput = () => { sel = 0; draw(); };
  inp.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === 'ArrowDown') { sel = Math.min(shown.length - 1, sel + 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); draw(); e.preventDefault(); }
    else if (e.key === 'Enter') run(shown[sel]);
    else if (e.key === 'Escape') close();
  };
  scrim.addEventListener('pointerdown', (e) => { if (e.target === scrim) close(); });
  $('modal-root').append(scrim);
  draw(); inp.focus();
}
function openTab(name: string) { (document.querySelector(`.tab[data-tab="${name}"]`) as HTMLElement)?.click(); if (narrow()) $('side').classList.add('open'); else if (appEl.classList.contains('side-hidden')) toggleSide(); }

// ---------------- welcome ----------------
function welcome() {
  const d = dialog('Welcome to Lightbox Viewer', { narrow: true });
  const tip = (ic: string, t: string, b: string) => h('div', { class: 'wtip' }, h('i', { html: icon(ic) }), h('div', {}, h('b', {}, t), h('span', {}, b)));
  if (isPhone()) {
    d.body.append(
      h('p', { class: 'muted' }, 'A free DICOM viewer for teaching and learning. Scans stay on this phone.'),
      tip('scroll', 'Scroll', 'Swipe up or down on the image to move through the slices.'),
      tip('zoom', 'Zoom and move', 'Pinch with two fingers to zoom. Drag with two fingers to move the image.'),
      tip('contrast', 'Contrast', 'Tap Contrast for lung, bone, brain and other windows, or drag on the image.'),
      tip('image', 'Series', 'Tap Series to switch between the scans in a study.'),
      tip('star', 'Real cases', 'More → Teaching cases opens real anonymised scans to learn from.'),
    );
    d.foot.append(h('button', { class: 'btn primary', onclick: d.close }, 'Start'));
    prefs.welcomed = true; savePrefs();
    return;
  }
  d.body.append(
    h('p', { class: 'muted' }, 'A free DICOM viewer for teaching and learning. Everything stays on this computer.'),
    tip('open', 'Open scans', 'Drop files, a folder (e.g. from a CD) or a ZIP anywhere. Studies are kept for next time.'),
    tip('wl', 'Look', 'Drag or wheel to scroll through slices. Right-drag (or the W tool) changes brightness and contrast. Lung, Bone, Brain and Soft tissue are one click away (keys 1–4).'),
    tip('length', 'Measure', 'Length, angle, oval, freehand and more. Right-click anything for options.'),
    tip('mpr', 'Reformat', 'MPR shows axial, coronal and sagittal with a 3D view. Compare puts an earlier scan side by side.'),
    tip('list', 'Real cases', 'Teaching cases opens real anonymised scans: lung cancer PET/CT, kidney mass, brain glioma and COVID chest X-rays.'),
    tip('star', 'Teach', 'Star key images, write a report from a template, and save a slideshow. Teaching mode hides names.'),
    tip('search', 'Find anything', 'Press Ctrl+K (or /) to search every command, window and series.'),
  );
  d.foot.append(h('button', { class: 'btn', onclick: () => { d.close(); helpDialog(); } }, 'All shortcuts'), h('button', { class: 'btn primary', onclick: d.close }, 'Start'));
  prefs.welcomed = true; savePrefs();
}

// ---------------- keyboard ----------------
const KEYTOOLS: Record<string, Tool> = { w: 'wl', p: 'pan', z: 'zoom', s: 'scroll', m: 'magnify', l: 'length', a: 'angle', c: 'cobb', e: 'ellipse', r: 'rect', v: 'probe', x: 'crosshair', q: 'grow' };
function stepSeries(d: number) {
  const v = activeVp();
  if (!v?.series || app.mpr) return;
  const list = v.series.study.series;
  const i = list.indexOf(v.series);
  const next = list[(i + d + list.length) % list.length];
  if (next && next !== v.series) v.setSeries(next);
}
function zoomBy(f: number) { withVp((v) => { v.zoom = Math.max(0.1, Math.min(40, v.zoom * f)); v.draw(); }); }
document.addEventListener('keydown', (e) => {
  if (isTyping(e) || document.querySelector('.scrim')) return;
  const v = activeVp();
  const k = e.key;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && k.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? annotations.redo() : annotations.undo(); return; }
  if (mod && k.toLowerCase() === 'y') { e.preventDefault(); annotations.redo(); return; }
  if (mod && k.toLowerCase() === 'o') { e.preventDefault(); ($('in-files') as HTMLInputElement).click(); return; }
  if (mod && k.toLowerCase() === 'k') { e.preventDefault(); palette(); return; }
  if (mod && k === ',') { e.preventDefault(); settingsDialog(); return; }
  if (mod || e.altKey) return;
  const lk = k.toLowerCase();
  if (e.shiftKey && lk === 'm') { toggleMpr(); return; }
  if (e.shiftKey && lk === 'p') { present(); return; }
  if (KEYTOOLS[lk] && !e.shiftKey) { setTool(KEYTOOLS[lk]); return; }
  switch (k) {
    case 'ArrowUp': v?.scrollBy(-1); e.preventDefault(); break;
    case 'ArrowDown': v?.scrollBy(1); e.preventDefault(); break;
    case 'ArrowLeft': stepSeries(-1); e.preventDefault(); break;
    case 'ArrowRight': stepSeries(1); e.preventDefault(); break;
    case 'PageUp': v?.scrollBy(-10); e.preventDefault(); break;
    case 'PageDown': v?.scrollBy(10); e.preventDefault(); break;
    case 'Home': v?.setIndex(0); break;
    case 'End': if (v) v.setIndex(v.count - 1); break;
    case ' ': if (v?.mode === 'stack') toggleCine(); e.preventDefault(); break;
    case 'i': case 'I': withVp((x) => { x.invert = !x.invert; x.draw(); }); break;
    case ']': withVp((x) => { x.rot = (x.rot + 90) % 360; x.draw(); }); break;
    case '[': withVp((x) => { x.rot = (x.rot + 270) % 360; x.draw(); }); break;
    case 'h': case 'H': withVp((x) => { x.flipH = !x.flipH; x.draw(); }); break;
    case 'j': case 'J': withVp((x) => { x.flipV = !x.flipV; x.draw(); }); break;
    case 'f': case 'F': withVp((x) => x.resetView()); break;
    case 'o': case 'O': if (e.shiftKey) toggleOutlines(); else { app.overlays = !app.overlays; savePrefs(); redrawAll(); } break;
    case 'g': case 'G': app.refLines = !app.refLines; savePrefs(); redrawAll(); showToast(app.refLines ? 'Reference lines on' : 'Reference lines off'); break;
    case 'k': case 'K': toggleLink(); break;
    case 'b': case 'B': toggleSide(); break;
    case 'n': case 'N': worklist(); break;
    case '/': e.preventDefault(); palette(); break;
    case '*': if (v) toggleKey(v); break;
    case 'y': case 'Y': toggleTeaching(); break;
    case 'u': case 'U': toggleFusion(); break;
    case 'd': case 'D': setTool('freehand'); break;
    case '+': case '=': zoomBy(1.2); break;
    case '-': case '_': zoomBy(1 / 1.2); break;
    case 't': case 'T': showTags(); break;
    case '?': helpDialog(); break;
    case 'Enter': if (v) toggleMax(v); break;
    case 'Tab': { e.preventDefault(); const vis = visible().filter((x) => !x.root.classList.contains('max-hidden')); const i = vis.indexOf(v!); activate(vis[(i + (e.shiftKey ? vis.length - 1 : 1)) % vis.length]); break; }
    case 'Delete': case 'Backspace': if (v?.selected) { annotations.remove(v.selected); v.selected = null; } else if (growEditing) deleteGrowth(growEditing); break;
    case 'Escape': if (app.pick) { endQuiz(); showToast('Quiz paused'); } for (const x of viewports) { x.cancelDraft(); x.selected = null; x.draw(); } closeMenu(); break;
    default:
      if (k === '9') autoContrast();
      else if (/^[0-8]$/.test(k)) applyPreset(k);
  }
});

// keep scrollbars' "loaded" shading current while the series pre-fetches
let cacheRaf = 0;
cacheEvents.notify = () => { if (!cacheRaf) cacheRaf = requestAnimationFrame(() => { cacheRaf = 0; for (const v of visible()) v.chrome(); }); };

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
    const b = h('button', { class: 'tb', 'data-tip': inst.state === 'available' ? 'Install Lightbox as a desktop app' : 'Open the Lightbox desktop app', html: icon('install') + `<span>${inst.state === 'available' ? 'Install' : 'Open app'}</span>` });
    b.onclick = () => (inst.state === 'available' ? inst.request : inst.open)?.();
    toolsEl.append(h('div', { class: 'sep' }), b);
  }
})();
function drawIcon() {
  // the Lightbox mark: four bars from dark to lit, like a greyscale ramp
  const c = h('canvas', { width: 256, height: 256 }) as HTMLCanvasElement;
  const g = c.getContext('2d')!;
  g.fillStyle = '#1a2027'; g.beginPath(); g.roundRect(4, 4, 248, 248, 56); g.fill();
  ['#2a343e', '#4d6275', '#8db7d6', '#6cc4ff'].forEach((col, i) => {
    g.fillStyle = col; g.beginPath(); g.roundRect(44 + i * 44, 52, 36, 152, 10); g.fill();
  });
  return c.toDataURL('image/png');
}

/** Standard orthogonal panes: axial (right = patient left-right, down = posterior), coronal and sagittal (down = feet). */
function mprAxes(): MprState['P'] {
  return [{ u: [1, 0, 0], v: [0, 1, 0] }, { u: [1, 0, 0], v: [0, 0, -1] }, { u: [0, 1, 0], v: [0, 0, -1] }];
}


// ---------------- phone layout ----------------
/** Small screens get a simpler app: one image, a few big buttons at the bottom, everything else in sheets. */
function isPhone() { return matchMedia('(max-width: 700px), (max-height: 500px) and (pointer: coarse)').matches; }
let sheetEl: HTMLElement | null = null;
function closeSheet() { sheetEl?.remove(); sheetEl = null; }
function sheet(title: string, build: (m: HTMLElement) => void) {
  closeSheet(); closeMenu();
  const body = h('div', { class: 'menu sheet-b', role: 'menu' });
  build(body);
  const close = h('button', { class: 'icon-btn', 'aria-label': 'Close', html: icon('close'), onclick: closeSheet });
  const el = h('div', { class: 'sheet-scrim' }, h('div', { class: 'sheet', role: 'dialog', 'aria-label': title }, h('div', { class: 'sheet-h' }, h('b', {}, title), close), body));
  el.addEventListener('pointerdown', (e) => { if (e.target === el) closeSheet(); });
  // any choice closes the sheet
  body.addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest('button'); if (b && !b.closest('.keep')) setTimeout(closeSheet); });
  document.body.append(el);
  sheetEl = el;
}
const phoneBtn = (id: string, ic: string, label: string, run: () => void) =>
  h('button', { class: 'pb', id: 'pb-' + id, 'aria-label': label, onclick: run, html: icon(ic) + `<span>${label}</span>` });
function phoneTool(t: Tool) { closeSheet(); setTool(t); }
const phoneBar = h('nav', { id: 'phonebar', 'aria-label': 'Tools' },
  phoneBtn('scroll', 'scroll', 'Scroll', () => phoneTool('scroll')),
  phoneBtn('wl', 'contrast', 'Contrast', () => {
    setTool('wl');
    const v = activeVp();
    sheet('Contrast', (m) => {
      m.append(h('p', { class: 'mnote' }, 'Drag on the image: left–right for contrast, up–down for brightness. Or pick a window:'));
      m.append(...presetItems());
      m.append(h('hr'), menuItem('Invert', () => withVp((x) => { x.invert = !x.invert; x.draw(); }), { on: !!v?.invert, icon: icon('invert') }));
    });
  }),
  phoneBtn('measure', 'length', 'Measure', () => sheet('Measure', (m) => {
    for (const t of MEASURE.filter((x) => !['cobb', 'calibrate', 'freehand'].includes(x.tool))) m.append(menuItem(t.label, () => phoneTool(t.tool), { on: app.tool === t.tool, icon: icon(t.icon) }));
    m.append(h('hr'), menuItem('Show measurements', () => openTab('measures'), { icon: icon('list') }), menuItem('Undo', () => annotations.undo(), { icon: icon('undo') }));
  })),
  phoneBtn('series', 'image', 'Series', () => { closeSheet(); openTab('studies'); }),
  phoneBtn('more', 'menu', 'More', () => sheet('More', (m) => {
    const v = activeVp();
    const stack = !!v && (v.mode === 'stack' || v.mode === 'mpr');
    m.append(
      menuItem('Teaching cases', () => caseLibrary(), { icon: icon('star') }),
      menuItem('Open files…', () => ($('in-files') as HTMLInputElement).click(), { icon: icon('file') }),
      h('hr'),
      menuItem('Reset view', () => withVp((x) => x.resetView()), { icon: icon('reset'), disabled: !stack }),
      menuItem(v?.cineTimer ? 'Stop cine' : 'Play cine', () => toggleCine(), { icon: icon(v?.cineTimer ? 'pause' : 'play'), disabled: !(v?.mode === 'stack' && v.count > 1) }),
      menuItem(app.mpr ? 'Exit MPR' : 'MPR (3 planes)', () => toggleMpr(), { icon: icon('mpr'), disabled: tbButtons.get('mpr')!.hasAttribute('disabled') }),
      menuItem('3D', () => show3D(), { icon: icon('vr'), disabled: tbButtons.get('vr')!.hasAttribute('disabled') }),
      menuItem('Pan', () => phoneTool('pan'), { icon: icon('pan'), on: app.tool === 'pan' }),
      h('hr'),
      Object.assign(menuItem('Colour, rotate and flip…', () => sheet('Image', (mm) => {
        mm.append(menuHead('Colour map'));
        for (const n of Object.keys(CMAPS)) mm.append(menuItem(n, () => setCmap(n), { on: (v?.cmap ?? 'Grey') === n, icon: swatch(n) }));
        mm.append(menuHead('Orientation'), ...orientItems());
      }), { icon: icon('palette'), disabled: !stack }), { className: 'keep' }),
      menuItem('DICOM tags', () => showTags(), { icon: icon('tags'), disabled: !v?.series }),
      menuItem('Anonymise', () => anonymise(), { icon: icon('anon') }),
      menuItem('Export', () => exportDialog(activeVp()), { icon: icon('export') }),
      menuItem('Teaching mode (hide names)', () => toggleTeaching(), { on: app.hidePHI }),
      h('hr'),
      menuItem('Settings', () => setTimeout(settingsDialog), { icon: icon('settings') }),
      menuItem('How to use', () => welcome(), { icon: icon('help') }),
    );
  })),
);
const phoneTitle = h('div', { id: 'ph-title' });
$('bar').append(phoneTitle);
appEl.append(phoneBar);
function updatePhone() {
  if (!document.getElementById('phonebar')) return; // still starting up
  const on = isPhone();
  const was = document.body.classList.contains('phone');
  document.body.classList.toggle('phone', on);
  if (on && !was && rows * cols > 1 && !app.mpr) setLayout(1, 1);
  if (!on) { closeSheet(); return; }
  for (const id of ['scroll', 'wl']) document.getElementById('pb-' + id)?.classList.toggle('on', app.tool === id);
  const mt = MEASURE.find((t) => t.tool === app.tool);
  const mb = document.getElementById('pb-measure');
  if (mb) { mb.classList.toggle('on', !!mt); mb.innerHTML = icon(mt?.icon ?? 'length') + `<span>${mt ? mt.label.split(' ')[0] : 'Measure'}</span>`; }
  const v = activeVp(), s = v?.series;
  phoneTitle.textContent = s ? (app.mpr ? 'MPR · ' : '') + [s.modality, s.desc || s.study.desc].filter(Boolean).join(' · ') : 'Lightbox Viewer';
}
matchMedia('(max-width: 700px), (max-height: 500px) and (pointer: coarse)').addEventListener('change', () => { updatePhone(); requestAnimationFrame(() => visible().forEach((v) => v.resize())); });

// ---------------- start ----------------
document.body.classList.toggle('teaching', app.hidePHI);
setLayout(1, 1);
renderStudies();
store.listKeys().then((k) => { keys = k; renderKeys(); redrawAll(); });
if (!prefs.welcomed) setTimeout(welcome, 600);
updateToolbar();
updateStatus();
loadNotes();
let noDemo = false;
try { noDemo = localStorage.getItem('lb.noDemo') === '1'; } catch { /* ignore */ }
if (!noDemo) loadDemo();
