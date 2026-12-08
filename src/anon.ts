// De-identification following DICOM PS3.15 Annex E (Basic Application Level
// Confidentiality Profile) with teaching-friendly retention options.
import profileJson from './dicom/anonprofile.json';
import { DataSet, Element, isTextVR } from './dicom/parser';
import { T, tagKey } from './dicom/dict';
import { cloneDataSet, setStr, writeDicom } from './dicom/writer';
import { Instance, Series } from './model';
import { decodeFrame, pixelInfo, isCompressed } from './dicom/pixels';

const profile = profileJson as Record<string, 'D' | 'Z' | 'X' | 'U'>;

export interface AnonOptions {
  patientName: string;
  patientId: string;
  dates: 'remove' | 'shift' | 'keep';
  shiftDays: number;
  keepUids: boolean;
  keepDescriptions: boolean;
  keepPatientCharacteristics: boolean;
  keepDevice: boolean;
  keepInstitution: boolean;
  removePrivate: boolean;
  removeOverlays: boolean;
  redact: { x: number; y: number; w: number; h: number }[]; // image px, applied to every frame
  salt: string;
}

export const defaultOptions = (): AnonOptions => ({
  patientName: 'ANON^PATIENT', patientId: 'ANON001', dates: 'shift', shiftDays: -Math.floor(365 + Math.random() * 700),
  keepUids: false, keepDescriptions: true, keepPatientCharacteristics: true, keepDevice: false, keepInstitution: false,
  removePrivate: true, removeOverlays: false, redact: [], salt: Math.random().toString(36).slice(2),
});

const DESCRIPTORS = [0x00081030, 0x0008103e, 0x00181030, 0x00180015, 0x00321060, 0x00400254, 0x00081032, 0x00400275, 0x00081080];
const PATIENT_CHARS = [0x00100040, 0x00101010, 0x00101020, 0x00101030, 0x001021c0, 0x00102203];
const DEVICE = [0x00081090, 0x00081010, 0x00181000, 0x00181020, 0x00181004, 0x0018700a, 0x00181002, 0x00181008, 0x00181030];
const INSTITUTION = [0x00080080, 0x00080081, 0x00081040, 0x00081041];
const ALWAYS_BLANK = new Set([T.PatientBirthDate, 0x00100032, 0x00101040, 0x00102154, 0x00101060, 0x00101001, 0x00101000, 0x00101002, 0x00104000]);

/** 128-bit hash -> decimal string for a 2.25 UID. */
function hashUid(uid: string, salt: string): string {
  const s = salt + '|' + uid;
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < s.length; i++) {
    const k = s.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067); h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213); h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067); h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213); h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  const big = (BigInt(h1 >>> 0) << 96n) | (BigInt(h2 >>> 0) << 64n) | (BigInt(h3 >>> 0) << 32n) | BigInt(h4 >>> 0);
  return '2.25.' + big.toString();
}

function shiftDate(da: string, days: number): string {
  const m = /^(\d{4})(\d{2})(\d{2})(.*)$/.exec(da.trim());
  if (!m) return '';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  d.setUTCDate(d.getUTCDate() + days);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${m[4]}`;
}

function dummy(vr: string): string {
  switch (vr) {
    case 'PN': return 'ANONYMOUS';
    case 'DA': return '19000101';
    case 'TM': return '000000';
    case 'DT': return '19000101000000';
    case 'IS': case 'DS': return '0';
    case 'UI': return '';
    default: return 'ANON';
  }
}

export interface AnonContext { opt: AnonOptions; uidMap: Map<string, string>; }

function processDataSet(ds: DataSet, ctx: AnonContext, top: boolean) {
  const o = ctx.opt;
  const keepSet = new Set<number>();
  if (o.keepDescriptions) DESCRIPTORS.forEach((t) => keepSet.add(t));
  if (o.keepPatientCharacteristics) PATIENT_CHARS.forEach((t) => keepSet.add(t));
  if (o.keepDevice) DEVICE.forEach((t) => keepSet.add(t));
  if (o.keepInstitution) INSTITUTION.forEach((t) => keepSet.add(t));
  for (const tag of ds.tags()) {
    const e = ds.get(tag)!;
    const g = tag >>> 16;
    if (g === 0x0002) continue;
    if (g & 1) { if (o.removePrivate) ds.delete(tag); continue; }
    if (o.removeOverlays && ((g & 0xff00) === 0x6000 || (g & 0xff00) === 0x5000)) { ds.delete(tag); continue; }
    if (tag === T.PixelData) continue;
    if (top && (tag === T.PatientName || tag === T.PatientID)) continue; // set below
    if (ALWAYS_BLANK.has(tag)) { if (e.items) ds.delete(tag); else ds.set({ tag, vr: e.vr, bytes: new Uint8Array(0) }); continue; }
    // Dates and times
    if ((e.vr === 'DA' || e.vr === 'DT' || e.vr === 'TM') && o.dates !== 'remove') {
      if (e.vr !== 'TM' && o.dates === 'shift') {
        const v = ds.str(tag);
        if (v) setStr(ds, tag, e.vr, v.split('\\').map((x) => shiftDate(x, o.shiftDays)).join('\\'));
      }
      continue;
    }
    if (keepSet.has(tag)) continue;
    // UIDs
    if (e.vr === 'UI') {
      const v = ds.str(tag);
      if (!v || v.startsWith('1.2.840.10008.') || o.keepUids) continue;
      if (profile[tagKey(tag)] === 'X') { ds.delete(tag); continue; }
      const parts = v.split('\\').map((u) => {
        let m = ctx.uidMap.get(u);
        if (!m) { m = hashUid(u, o.salt); ctx.uidMap.set(u, m); }
        return m;
      });
      setStr(ds, tag, 'UI', parts.join('\\'));
      continue;
    }
    const act = profile[tagKey(tag)];
    if (e.items) {
      if (act === 'X') ds.delete(tag);
      else for (const it of e.items) processDataSet(it, ctx, false);
      continue;
    }
    if (!act) continue;
    if (act === 'X') ds.delete(tag);
    else if (act === 'Z') ds.set({ tag, vr: e.vr, bytes: new Uint8Array(0) });
    else if (act === 'D') {
      if (isTextVR(e.vr)) setStr(ds, tag, e.vr, dummy(e.vr)); else ds.set({ tag, vr: e.vr, bytes: new Uint8Array(0) });
    }
  }
}

/** Anonymise one dataset (returns a new dataset; the original is untouched). */
export async function anonymiseInstance(inst: Instance, ctx: AnonContext): Promise<{ ds: DataSet; ts: string }> {
  const o = ctx.opt;
  const ds = cloneDataSet(inst.ds);
  processDataSet(ds, ctx, true);
  setStr(ds, T.PatientName, 'PN', o.patientName);
  setStr(ds, T.PatientID, 'LO', o.patientId);
  setStr(ds, T.PatientIdentityRemoved, 'CS', 'YES');
  const method = ['DICOM PS3.15 E.1 Basic Profile (Lightbox)'];
  if (o.dates === 'shift') method.push('dates shifted'); if (o.dates === 'keep') method.push('dates retained');
  if (o.keepDescriptions) method.push('descriptors retained'); if (o.keepUids) method.push('UIDs retained');
  if (o.redact.length) method.push('pixels redacted');
  setStr(ds, T.DeidentificationMethod, 'LO', method.join('; ').slice(0, 64));
  if (o.dates !== 'keep') setStr(ds, T.LongitudinalTemporalInformationModified, 'CS', o.dates === 'shift' ? 'MODIFIED' : 'REMOVED');
  let ts = inst.file.ts;
  if (o.redact.length && ds.has(T.PixelData)) {
    ts = await redactPixels(inst, ds, o.redact);
    setStr(ds, T.BurnedInAnnotation, 'CS', 'NO');
  }
  return { ds, ts };
}

async function redactPixels(inst: Instance, ds: DataSet, rects: AnonOptions['redact']): Promise<string> {
  const info = pixelInfo(inst.ds);
  const n = info.rows * info.cols;
  const chunks: Uint8Array[] = [];
  let color = false; let bytesPer = 1;
  for (let f = 0; f < info.frames; f++) {
    const fr = await decodeFrame(inst.ds, inst.file.ts, f);
    color = fr.color;
    const fill = color ? 0 : fr.min;
    for (const r of rects) {
      for (let y = Math.max(0, Math.floor(r.y)); y < Math.min(fr.h, Math.ceil(r.y + r.h)); y++)
        for (let x = Math.max(0, Math.floor(r.x)); x < Math.min(fr.w, Math.ceil(r.x + r.w)); x++) {
          const i = y * fr.w + x;
          if (color) { fr.data[i * 3] = 0; fr.data[i * 3 + 1] = 0; fr.data[i * 3 + 2] = 0; } else (fr.data as any)[i] = fill;
        }
    }
    const d = fr.data;
    bytesPer = color ? 1 : d.BYTES_PER_ELEMENT;
    chunks.push(new Uint8Array(d.buffer, d.byteOffset, color ? n * 3 : n * bytesPer).slice());
  }
  const total = chunks.reduce((s, c) => s + c.byteLength, 0);
  const all = new Uint8Array(total + (total % 2)); let off = 0;
  for (const c of chunks) { all.set(c, off); off += c.byteLength; }
  const u16 = (v: number) => { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, v, true); return b; };
  if (color) {
    setStr(ds, T.PhotometricInterpretation, 'CS', 'RGB');
    ds.set({ tag: T.SamplesPerPixel, vr: 'US', bytes: u16(3) });
    ds.set({ tag: T.PlanarConfiguration, vr: 'US', bytes: u16(0) });
    ds.set({ tag: T.BitsAllocated, vr: 'US', bytes: u16(8) });
    ds.set({ tag: T.BitsStored, vr: 'US', bytes: u16(8) });
    ds.set({ tag: T.HighBit, vr: 'US', bytes: u16(7) });
  } else if (bytesPer === 4) {
    // 32-bit decoded data are stored as float; keep as 32-bit signed
    const f = new Float32Array(all.buffer, 0, n * info.frames);
    const i32 = Int32Array.from(f);
    all.set(new Uint8Array(i32.buffer));
    ds.set({ tag: T.PixelRepresentation, vr: 'US', bytes: u16(1) });
  } else if (bytesPer !== info.bitsAlloc / 8) {
    ds.set({ tag: T.BitsAllocated, vr: 'US', bytes: u16(bytesPer * 8) });
  }
  if (!color && isCompressed(inst.file.ts) && info.photometric.startsWith('YBR')) setStr(ds, T.PhotometricInterpretation, 'CS', 'MONOCHROME2');
  const el: Element = { tag: T.PixelData, vr: color || bytesPer === 1 ? 'OB' : 'OW', bytes: all };
  ds.set(el);
  return '1.2.840.10008.1.2.1';
}

export async function anonymiseSeries(
  list: Series[], opt: AnonOptions, progress: (done: number, total: number) => void,
): Promise<{ files: { path: string; bytes: Uint8Array }[]; map: string }> {
  const ctx: AnonContext = { opt, uidMap: new Map() };
  const total = list.reduce((s, x) => s + x.instances.length, 0);
  const files: { path: string; bytes: Uint8Array }[] = [];
  let done = 0;
  const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 40) || 'X';
  for (const s of list) {
    const folder = `${safe(opt.patientId)}/${safe(s.study.desc || 'Study')}/${String(s.number).padStart(3, '0')}_${safe(s.desc || s.modality)}`;
    let i = 0;
    for (const inst of [...s.instances].sort((a, b) => a.number - b.number)) {
      const r = await anonymiseInstance(inst, ctx);
      files.push({ path: `${folder}/IM${String(++i).padStart(5, '0')}.dcm`, bytes: writeDicom(r.ds, r.ts) });
      progress(++done, total);
      if (done % 20 === 0) await new Promise((res) => setTimeout(res));
    }
  }
  const rows = [['original_patient_name', 'original_patient_id', 'new_patient_name', 'new_patient_id', 'date_shift_days']];
  const seen = new Set<string>();
  for (const s of list) {
    const k = s.study.patientId + '|' + s.study.patientName;
    if (seen.has(k)) continue; seen.add(k);
    rows.push([s.study.patientName, s.study.patientId, opt.patientName, opt.patientId, opt.dates === 'shift' ? String(opt.shiftDays) : '']);
  }
  rows.push([]);
  rows.push(['original_uid', 'new_uid']);
  for (const [a, b] of ctx.uidMap) rows.push([a, b]);
  const map = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
  return { files, map };
}

/** Summary of what would change, for the preview table. */
export async function previewChanges(inst: Instance, opt: AnonOptions) {
  const ctx: AnonContext = { opt: { ...opt, redact: [] }, uidMap: new Map() };
  const { ds } = await anonymiseInstance(inst, ctx);
  const rows: { tag: number; before: string; after: string | null }[] = [];
  for (const tag of inst.ds.tags()) {
    if (tag === T.PixelData) continue;
    const e = inst.ds.get(tag)!;
    const before = e.items ? `${e.items.length} item(s)` : inst.ds.str(tag);
    const ae = ds.get(tag);
    const after = !ae ? null : ae.items ? `${ae.items.length} item(s)` : ds.str(tag);
    if (before !== after) rows.push({ tag, before, after });
  }
  for (const tag of ds.tags()) if (!inst.ds.has(tag)) rows.push({ tag, before: '', after: ds.str(tag) });
  return rows;
}
