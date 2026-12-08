import { dialog, h, showToast } from './ui';
import { DataSet, Element, isTextVR } from './dicom/parser';
import { nameOf, tagStr, uidName, T } from './dicom/dict';
import { Instance, Library, Series, getFrame } from './model';
import { AnonOptions, anonymiseSeries, defaultOptions, previewChanges } from './anon';
import { saveFile } from './platform';
import { zipSync } from 'fflate';
import { Viewport } from './viewport';
import { annotations, KIND_LABEL } from './annotations';
import { TS_NAMES } from './dicom/pixels';
import { fmtPN } from './model';

// ---------------- Tag browser ----------------
function valueText(ds: DataSet, e: Element): string {
  if (e.items) return `${e.items.length} item${e.items.length === 1 ? '' : 's'}`;
  if (e.frags) return `Encapsulated, ${e.frags.length} fragment(s), ${fmtBytes(e.frags.reduce((s, f) => s + f.byteLength, 0))}`;
  const b = e.bytes ?? new Uint8Array(0);
  if (isTextVR(e.vr)) {
    const s = ds.str(e.tag);
    if (e.vr === 'UI') { const n = uidName(s); return n ? `${s}  (${n})` : s; }
    if (e.vr === 'PN') return s.replace(/\^/g, ' ').trim() ? `${s}` : s;
    return s.length > 400 ? s.slice(0, 400) + '…' : s;
  }
  if (['US', 'SS', 'UL', 'SL', 'FL', 'FD', 'AT'].includes(e.vr)) {
    const v = ds.nums(e.tag);
    const txt = e.vr === 'AT' ? v.map((x) => tagStr(x)) : v.map((x) => (Number.isInteger(x) ? String(x) : x.toPrecision(6)));
    return txt.slice(0, 16).join('\\') + (v.length > 16 ? `… (${v.length} values)` : '');
  }
  if (b.byteLength <= 16 && b.byteLength > 0) return Array.from(b).map((x) => x.toString(16).padStart(2, '0')).join(' ');
  return `${e.vr} data, ${fmtBytes(b.byteLength)}`;
}
export const fmtBytes = (n: number) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(1)} GB`;

export function tagDialog(inst: Instance) {
  const d = dialog('DICOM tags');
  const search = h('input', { class: 'inp', type: 'search', placeholder: 'Filter by tag, name or value', id: 'tag-filter', 'aria-label': 'Filter tags' });
  const tbody = h('tbody');
  const lines: string[] = [];
  const add = (ds: DataSet, depth: number) => {
    for (const tag of ds.tags()) {
      const e = ds.get(tag)!;
      const nm = nameOf(tag).replace(/([a-z])([A-Z])/g, '$1 $2');
      const v = valueText(ds, e);
      const ind = '  '.repeat(depth);
      lines.push(`${ind}${tagStr(tag)} ${e.vr} ${nm}: ${v}`);
      const tr = h('tr', { class: e.items ? 'sq' : '' },
        h('td', { class: 't', style: { paddingLeft: `${8 + depth * 16}px` } }, tagStr(tag)),
        h('td', {}, nm), h('td', { class: 'tvr' }, e.vr), h('td', { class: 'v' }, v));
      tr.dataset.s = `${tagStr(tag)} ${nm} ${v}`.toLowerCase();
      tbody.appendChild(tr);
      if (e.items) e.items.forEach((it, i) => {
        const r = h('tr', { class: 'sq' }, h('td', { class: 't', style: { paddingLeft: `${16 + depth * 16}px` } }, `Item ${i + 1}`), h('td'), h('td'), h('td'));
        r.dataset.s = ''; tbody.appendChild(r);
        lines.push(`${ind}  > Item ${i + 1}`);
        add(it, depth + 1);
      });
    }
  };
  const meta = inst.file.meta;
  add(meta, 0);
  add(inst.ds, 0);
  search.oninput = () => {
    const q = search.value.toLowerCase().trim();
    for (const tr of Array.from(tbody.children) as HTMLElement[]) tr.hidden = !!q && !(tr.dataset.s ?? '').includes(q);
  };
  const info = h('p', { class: 'muted small' }, `${inst.file.name || 'File'} · ${fmtBytes(inst.file.size)} · ${TS_NAMES[inst.file.ts] ?? inst.file.ts}`);
  d.body.append(info, search, h('div', { class: 'tag-wrap' }, h('table', { class: 'tags' }, h('thead', {}, h('tr', {}, h('th', {}, 'Tag'), h('th', {}, 'Name'), h('th', {}, 'VR'), h('th', {}, 'Value'))), tbody)));
  d.foot.append(
    h('button', { class: 'btn', onclick: async () => { try { await navigator.clipboard.writeText(lines.join('\n')); showToast('Tags copied'); } catch { showToast('Copy was blocked by the browser', 'err'); } } }, 'Copy all'),
    h('button', { class: 'btn', onclick: () => saveFile('tags.txt', lines.join('\n'), 'text/plain') }, 'Save as text'),
    h('button', { class: 'btn primary', onclick: d.close }, 'Done'),
  );
  setTimeout(() => search.focus());
}

// ---------------- Anonymiser ----------------
export function anonDialog(lib: Library, active: Series | undefined, vp: Viewport | null, onLoadResult: (files: { path: string; bytes: Uint8Array }[]) => void) {
  const d = dialog('Anonymise');
  const o: AnonOptions = defaultOptions();
  const studies = lib.studies;
  if (!studies.length) { d.body.append(h('p', {}, 'Open some studies first.')); return; }
  const sel = new Set<Series>(active ? active.study.series : studies[0].series);
  // scope
  const scope = h('div', { class: 'field' }, h('span', {}, 'What to anonymise'));
  for (const st of studies) {
    for (const s of st.series) {
      const cb = h('input', { type: 'checkbox', checked: sel.has(s) }) as HTMLInputElement;
      cb.onchange = () => { cb.checked ? sel.add(s) : sel.delete(s); refreshPreview(); };
      scope.appendChild(h('label', { class: 'check' }, cb, h('div', {}, `${st.patientName || 'Unnamed'} · ${s.modality} ${s.desc || 'Series ' + s.number}`, h('small', {}, `${s.instances.length} file(s) · ${st.desc || 'Study'}`))));
    }
  }
  const inp = (label: string, value: string, set: (v: string) => void, id: string) => {
    const i = h('input', { class: 'inp', value, id }) as HTMLInputElement;
    i.oninput = () => { set(i.value); refreshPreview(); };
    return h('label', { class: 'field' }, h('span', {}, label), i);
  };
  const dates = h('select', { class: 'inp', id: 'anon-dates' },
    h('option', { value: 'shift' }, 'Shift all dates by a fixed offset'),
    h('option', { value: 'remove' }, 'Remove dates'),
    h('option', { value: 'keep' }, 'Keep dates unchanged')) as HTMLSelectElement;
  dates.value = o.dates;
  const shift = h('input', { class: 'inp', type: 'number', value: String(o.shiftDays), id: 'anon-shift' }) as HTMLInputElement;
  dates.onchange = () => { o.dates = dates.value as any; shift.disabled = o.dates !== 'shift'; refreshPreview(); };
  shift.oninput = () => { o.shiftDays = parseInt(shift.value) || 0; refreshPreview(); };
  const chk = (label: string, note: string, key: keyof AnonOptions) => {
    const c = h('input', { type: 'checkbox', checked: !!o[key] }) as HTMLInputElement;
    c.onchange = () => { (o as any)[key] = c.checked; refreshPreview(); };
    return h('label', { class: 'check' }, c, h('div', {}, label, h('small', {}, note)));
  };
  // redaction
  const redactBox = h('div', { class: 'field' }, h('span', {}, 'Black out burned-in text (optional)'));
  const rc = h('canvas') as HTMLCanvasElement;
  const rlist = h('p', { class: 'muted small' }, 'Drag on the image to cover names or dates printed into the pixels. Boxes apply to every image in the selected series that has the same size.');
  const redactWrap = h('div', { class: 'redact' }, rc);
  let base: HTMLCanvasElement | null = null;
  const drawRedact = () => {
    if (!base) return;
    const g = rc.getContext('2d')!;
    g.drawImage(base, 0, 0);
    g.fillStyle = 'rgba(0,0,0,.92)'; g.strokeStyle = '#ffb454'; g.lineWidth = Math.max(1, base.width / 300);
    for (const r of o.redact) { g.fillRect(r.x, r.y, r.w, r.h); g.strokeRect(r.x, r.y, r.w, r.h); }
  };
  if (vp?.img && vp.mode === 'stack') {
    base = vp.plainImage();
    rc.width = base.width; rc.height = base.height;
    drawRedact();
    let start: [number, number] | null = null;
    const pt = (e: PointerEvent): [number, number] => { const r = rc.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * rc.width, ((e.clientY - r.top) / r.height) * rc.height]; };
    rc.onpointerdown = (e) => { start = pt(e); rc.setPointerCapture(e.pointerId); o.redact.push({ x: start[0], y: start[1], w: 0, h: 0 }); };
    rc.onpointermove = (e) => { if (!start) return; const p = pt(e); const r = o.redact[o.redact.length - 1]; r.x = Math.min(start[0], p[0]); r.y = Math.min(start[1], p[1]); r.w = Math.abs(p[0] - start[0]); r.h = Math.abs(p[1] - start[1]); drawRedact(); };
    rc.onpointerup = () => { start = null; o.redact = o.redact.filter((r) => r.w > 2 && r.h > 2); drawRedact(); clearBtn.disabled = !o.redact.length; };
    redactBox.append(rlist, redactWrap);
  } else redactBox.append(h('p', { class: 'muted small' }, 'Show an image in the active viewport to mark areas to black out.'));
  const clearBtn = h('button', { class: 'btn', disabled: true, onclick: () => { o.redact = []; drawRedact(); clearBtn.disabled = true; } }, 'Clear boxes') as HTMLButtonElement;
  if (base) redactBox.append(h('div', {}, clearBtn));
  // preview
  const preview = h('tbody');
  const previewNote = h('p', { class: 'muted small' });
  let pv = 0;
  async function refreshPreview() {
    const first = [...sel][0]?.instances[0];
    const t = ++pv;
    preview.textContent = '';
    if (!first) { previewNote.textContent = 'Nothing selected.'; return; }
    const rows = await previewChanges(first, o);
    if (t !== pv) return;
    previewNote.textContent = `${rows.length} tags change in the first file. Removed tags are shown struck out.`;
    for (const r of rows.slice(0, 400)) {
      preview.appendChild(h('tr', {}, h('td', { class: 't' }, tagStr(r.tag)), h('td', {}, nameOf(r.tag).replace(/([a-z])([A-Z])/g, '$1 $2')),
        h('td', { class: 'v' }, r.before), h('td', { class: r.after == null ? 'v del' : 'v' }, r.after == null ? 'removed' : r.after || '(empty)')));
    }
  }
  const left = h('div', { class: 'dlg-col', style: { display: 'flex', flexDirection: 'column', gap: '12px' } },
    h('div', { class: 'row' }, inp('New patient name', o.patientName, (v) => (o.patientName = v), 'anon-name'), inp('New patient ID', o.patientId, (v) => (o.patientId = v), 'anon-id')),
    h('div', { class: 'row' }, h('label', { class: 'field' }, h('span', {}, 'Dates'), dates), h('label', { class: 'field' }, h('span', {}, 'Shift by (days)'), shift)),
    h('div', {},
      chk('Keep study and series descriptions', 'Useful for teaching. Check they contain no names.', 'keepDescriptions'),
      chk('Keep sex, age, height and weight', 'Patient characteristics option of the standard.', 'keepPatientCharacteristics'),
      chk('Keep scanner make, model and settings', 'Device identity option.', 'keepDevice'),
      chk('Keep hospital name and department', 'Institution identity option.', 'keepInstitution'),
      chk('Keep original UIDs', 'Off: UIDs are replaced consistently, so series stay linked.', 'keepUids'),
      chk('Remove private tags', 'Vendor tags often hold hidden identifiers.', 'removePrivate'),
      chk('Remove overlays and curves', 'Overlay planes can carry burned-in text.', 'removeOverlays')),
  );
  const right = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px' } }, scope, redactBox);
  d.body.append(
    h('div', { class: 'callout' }, 'Follows the DICOM PS3.15 Basic Confidentiality Profile. Always check results, especially text burned into ultrasound, screenshots and scanned documents.'),
    h('div', { class: 'grid2' }, left, right),
    h('div', { class: 'field' }, h('span', {}, 'Preview of changes'), previewNote,
      h('div', { class: 'tag-wrap', style: { maxHeight: '32vh' } }, h('table', { class: 'tags' }, h('thead', {}, h('tr', {}, h('th', {}, 'Tag'), h('th', {}, 'Name'), h('th', {}, 'Before'), h('th', {}, 'After'))), preview))),
  );
  const status = h('span', { class: 'muted small', style: { marginRight: 'auto', alignSelf: 'center' } });
  const saveKey = h('input', { type: 'checkbox', checked: true }) as HTMLInputElement;
  const run = async (mode: 'save' | 'open') => {
    const list = [...sel];
    if (!list.length) { showToast('Select at least one series', 'err'); return; }
    btns.forEach((b) => (b.disabled = true));
    try {
      const r = await anonymiseSeries(list, o, (n, t) => { status.textContent = `Anonymising ${n} of ${t}…`; });
      if (mode === 'open') { onLoadResult(r.files); status.textContent = 'Anonymised copy opened in the viewer.'; }
      else {
        status.textContent = 'Packing ZIP…';
        await new Promise((res) => setTimeout(res));
        const z: Record<string, Uint8Array> = {};
        for (const f of r.files) z[f.path] = f.bytes;
        const zip = zipSync(z, { level: 0 });
        await saveFile(`${o.patientId || 'anonymised'}.zip`, zip, 'application/zip');
        if (saveKey.checked) await saveFile(`${o.patientId || 'anonymised'}-key.csv`, r.map, 'text/csv');
        status.textContent = `Saved ${r.files.length} file(s).`;
      }
    } catch (e: any) {
      showToast(`Anonymisation failed: ${e?.message ?? e}`, 'err'); status.textContent = '';
    }
    btns.forEach((b) => (b.disabled = false));
  };
  const btns = [
    h('button', { class: 'btn', onclick: () => run('open') }, 'Open result to check'),
    h('button', { class: 'btn primary', onclick: () => run('save') }, 'Save anonymised ZIP'),
  ] as HTMLButtonElement[];
  d.foot.append(status, h('label', { class: 'check', style: { alignItems: 'center' } }, saveKey, h('span', { class: 'small' }, 'Also save the re-identification key (keep it private)')), ...btns);
  refreshPreview();
}

// ---------------- Export ----------------
export function exportDialog(vp: Viewport | null) {
  const d = dialog('Export', { narrow: true });
  const s = vp?.series;
  const has = !!vp && (vp.mode === 'stack' || vp.mode === 'mpr' || vp.mode === 'vr');
  const stack = vp?.mode === 'stack';
  const status = h('p', { class: 'muted small' });
  const act = (label: string, note: string, enabled: boolean, fn: () => Promise<void>) => {
    const b = h('button', { class: 'btn', disabled: !enabled, style: { justifyContent: 'flex-start' }, onclick: async () => { b.disabled = true; try { await fn(); } catch (e: any) { showToast(String(e?.message ?? e), 'err'); } b.disabled = false; } }, label) as HTMLButtonElement;
    return h('div', { class: 'field' }, b, h('span', {}, note));
  };
  d.body.append(
    act('Save view as PNG', 'Exactly what you see, including overlays and measurements.', has, async () => {
      const c = vp!.mode === 'vr' ? (vp!.extra as any).snapshot() : vp!.canvas;
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
      if (blob) await saveFile(`${safe(s?.desc || 'view')}.png`, blob, 'image/png');
    }),
    act('Save series as PNG images (ZIP)', 'Every image at full resolution with the current window, no overlays.', stack, async () => {
      const files: Record<string, Uint8Array> = {};
      const start = vp!.index;
      for (let i = 0; i < s!.images.length; i++) {
        await getFrame(s!.images[i]);
        vp!.index = i; await vp!.render();
        const c = vp!.plainImage();
        const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
        files[`${safe(s!.desc || 'series')}/IM${String(i + 1).padStart(4, '0')}.png`] = new Uint8Array(await blob!.arrayBuffer());
        status.textContent = `Rendering ${i + 1} of ${s!.images.length}`;
      }
      vp!.index = start; vp!.render();
      await saveFile(`${safe(s!.desc || 'series')}-png.zip`, zipSync(files, { level: 0 }), 'application/zip');
      status.textContent = '';
    }),
    act('Save cine as video (WebM)', 'Plays through the stack at the cine speed and records the view.', stack && typeof MediaRecorder !== 'undefined', async () => {
      const stream = (vp!.canvas as any).captureStream?.(vp!.fps);
      if (!stream) throw new Error('Video recording is not available in this browser');
      const rec = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm' });
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => chunks.push(e.data);
      const done = new Promise((r) => (rec.onstop = r));
      rec.start();
      const start = vp!.index;
      for (let i = 0; i < s!.images.length; i++) {
        vp!.index = i; await vp!.render();
        status.textContent = `Recording ${i + 1} of ${s!.images.length}`;
        await new Promise((r) => setTimeout(r, 1000 / vp!.fps));
      }
      rec.stop(); await done;
      vp!.index = start; vp!.render(); status.textContent = '';
      await saveFile(`${safe(s!.desc || 'cine')}.webm`, new Blob(chunks, { type: 'video/webm' }), 'video/webm');
    }),
    act('Save original DICOM files (ZIP)', 'The files of this series, unchanged.', !!s, async () => {
      const files: Record<string, Uint8Array> = {};
      s!.instances.forEach((i, n) => { files[`${safe(s!.desc || 'series')}/IM${String(n + 1).padStart(5, '0')}.dcm`] = i.file.raw; });
      await saveFile(`${safe(s!.desc || 'series')}-dicom.zip`, zipSync(files, { level: 0 }), 'application/zip');
    }),
    act('Save measurements (CSV)', 'All measurements in this session with their values.', annotations.list.length > 0, async () => {
      const rows = [['series', 'type', 'readout', 'text']];
      for (const a of annotations.list) rows.push([a.series, KIND_LABEL[a.kind], (a.stats ?? []).join(' | '), a.text ?? '']);
      await saveFile('measurements.csv', rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')).join('\n'), 'text/csv');
    }),
    status,
  );
  d.foot.append(h('button', { class: 'btn primary', onclick: d.close }, 'Done'));
}
const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 50) || 'export';

// ---------------- Help ----------------
export function helpDialog() {
  const d = dialog('Shortcuts and mouse', { narrow: true });
  const rows: [string, string][] = [
    ['Left drag', 'Active tool (shown in the status bar)'], ['Right drag', 'Window / level (zoom when the Window tool is on)'], ['U', 'Fuse PET over CT (toggle)'], ['Ctrl+drag', 'Zoom'], ['Right click', 'Menu: presets, orientation, copy, save, tags'],
    ['Middle drag / Shift+drag', 'Pan'], ['Wheel', 'Scroll slices'], ['Ctrl+wheel', 'Zoom at pointer'], ['Two fingers', 'Pinch to zoom and pan'],
    ['Double-click  /  Enter', 'Maximise / restore viewport'], ['Slice bar (right edge)', 'Drag to move through the series; shading shows loaded images'],
    ['W  P  Z  S  M', 'Window, pan, zoom, scroll, magnifier'], ['L  A  C  E  R  V', 'Length, angle, Cobb, ellipse, rectangle, point value'],
    ['D', 'Freehand outline (area, mean, SD)'], ['*', 'Star / unstar key image'], ['Y', 'Teaching mode: hide names, IDs, dates'], ['Ctrl+K  or  /', 'Search every command'],
    ['X', 'Crosshair (link a point across views)'], ['↑ ↓  PgUp PgDn  Home End', 'Move through slices'], ['← →', 'Previous / next series'],
    ['1 – 8', 'CT window presets'], ['0  /  9', 'Default window  /  auto contrast'], ['+  −', 'Zoom in / out'], ['I', 'Invert'],
    ['[  ]', 'Rotate left / right'], ['H  J', 'Flip horizontal / vertical'], ['F', 'Reset view'], ['Space', 'Play / stop cine'],
    ['K', 'Link / unlink scrolling'], ['G', 'Reference lines on / off'], ['Shift+M', 'MPR'], ['T', 'Tag browser'], ['O', 'Overlay text on / off'],
    ['B', 'Show / hide study browser'], ['N', 'Study list'], ['Ctrl+O', 'Open files'], ['Tab', 'Next viewport'],
    ['Del', 'Delete selected measurement'], ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo'], ['Esc', 'Cancel'],
  ];
  d.body.append(h('table', { class: 'tags' }, h('tbody', {}, ...rows.map(([k, v]) => h('tr', {}, h('td', {}, h('span', { class: 'kbd' }, k)), h('td', {}, v))))),
    h('p', { class: 'muted small' }, 'Lightbox reads DICOM locally in your browser or desktop app. It is a teaching and research tool and is not a medical device.'));
  d.foot.append(h('button', { class: 'btn primary', onclick: d.close }, 'Done'));
}

export function studyLabel(s: { patientName: string }) { return fmtPN(s.patientName) || 'Unnamed patient'; }
export { T };
