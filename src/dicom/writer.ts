// DICOM Part 10 writer. Always writes Explicit VR Little Endian, or keeps the
// source's compressed transfer syntax when pixel data is encapsulated.
import { DataSet, Element, TS, isTextVR } from './parser';
import { T } from './dict';

const LONG_VR = new Set(['OB', 'OD', 'OF', 'OL', 'OV', 'OW', 'SQ', 'SV', 'UC', 'UN', 'UR', 'UT', 'UV']);
const enc = new TextEncoder();

class Out {
  chunks: Uint8Array[] = [];
  size = 0;
  push(b: Uint8Array) { this.chunks.push(b); this.size += b.byteLength; }
  u16(v: number) { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, v, true); this.push(b); }
  u32(v: number) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v >>> 0, true); this.push(b); }
  tag(t: number) { this.u16(t >>> 16); this.u16(t & 0xffff); }
  concat() {
    const r = new Uint8Array(this.size); let o = 0;
    for (const c of this.chunks) { r.set(c, o); o += c.byteLength; }
    return r;
  }
}

function pad(bytes: Uint8Array, vr: string): Uint8Array {
  if (bytes.byteLength % 2 === 0) return bytes;
  const r = new Uint8Array(bytes.byteLength + 1);
  r.set(bytes);
  r[bytes.byteLength] = vr === 'UI' || !isTextVR(vr) ? 0 : 0x20;
  return r;
}

function writeElement(o: Out, e: Element, implicit = false) {
  o.tag(e.tag);
  const vr = e.vr;
  const header = (len: number) => {
    if (implicit) { o.u32(len); return; }
    o.push(enc.encode(vr));
    if (LONG_VR.has(vr)) { o.u16(0); o.u32(len); }
    else o.u16(len);
  };
  if (e.items) {
    header(0xffffffff);
    for (const it of e.items) {
      o.tag(T.ItemTag); o.u32(0xffffffff);
      writeDataSet(o, it, implicit);
      o.tag(T.ItemDelim); o.u32(0);
    }
    o.tag(T.SeqDelim); o.u32(0);
    return;
  }
  if (e.frags) {
    header(0xffffffff);
    o.tag(T.ItemTag); const bot = e.bot ?? new Uint8Array(0); o.u32(bot.byteLength); o.push(bot);
    for (const f of e.frags) {
      const p = pad(f, 'OB');
      o.tag(T.ItemTag); o.u32(p.byteLength); o.push(p);
    }
    o.tag(T.SeqDelim); o.u32(0);
    return;
  }
  let b = pad(e.bytes ?? new Uint8Array(0), vr);
  if (!LONG_VR.has(vr) && b.byteLength > 0xffff) { // too long for short header: downgrade to UN
    e = { ...e, vr: 'UN' };
    o.chunks.pop(); o.chunks.pop(); o.size -= 4; // undo tag
    o.tag(e.tag); o.push(enc.encode('UN')); o.u16(0); o.u32(b.byteLength); o.push(b);
    return;
  }
  header(b.byteLength);
  o.push(b);
}

export function writeDataSet(o: Out, ds: DataSet, implicit = false) {
  for (const t of ds.tags()) {
    if ((t >>> 16) === 0x0002) continue;
    if ((t & 0xffff) === 0 && (t >>> 16) !== 0x0002) continue; // drop group lengths
    writeElement(o, ds.get(t)!, implicit);
  }
}

export function strEl(tag: number, vr: string, value: string): Element {
  return { tag, vr, bytes: pad(enc.encode(value), vr) };
}
export function setStr(ds: DataSet, tag: number, vr: string, value: string) {
  ds.set(strEl(tag, vr, value));
}
export function setNum(ds: DataSet, tag: number, vr: 'US' | 'UL' | 'SS' | 'FL' | 'FD', values: number[]) {
  const size = vr === 'US' || vr === 'SS' ? 2 : vr === 'FD' ? 8 : 4;
  const b = new Uint8Array(values.length * size);
  const dv = new DataView(b.buffer);
  values.forEach((v, i) => {
    if (vr === 'US') dv.setUint16(i * 2, v, true);
    else if (vr === 'SS') dv.setInt16(i * 2, v, true);
    else if (vr === 'UL') dv.setUint32(i * 4, v, true);
    else if (vr === 'FL') dv.setFloat32(i * 4, v, true);
    else dv.setFloat64(i * 8, v, true);
  });
  ds.set({ tag, vr, bytes: b });
}

/** Serialise a dataset as a Part 10 file. ts: transfer syntax to declare. */
export function writeDicom(ds: DataSet, ts: string): Uint8Array {
  const pix = ds.get(T.PixelData);
  const encapsulated = !!pix?.frags;
  const outTs = encapsulated ? ts : TS.ExplicitLE;
  const meta = new DataSet();
  const sopClass = ds.str(T.SOPClassUID);
  const sopInst = ds.str(T.SOPInstanceUID);
  meta.set({ tag: 0x00020001, vr: 'OB', bytes: new Uint8Array([0, 1]) });
  setStr(meta, T.MediaStorageSOPClassUID, 'UI', sopClass);
  setStr(meta, T.MediaStorageSOPInstanceUID, 'UI', sopInst);
  setStr(meta, T.TransferSyntaxUID, 'UI', outTs);
  setStr(meta, 0x00020012, 'UI', '1.2.826.0.1.3680043.10.1458.1'); // implementation class
  setStr(meta, 0x00020013, 'SH', 'LIGHTBOX_1');
  const mo = new Out();
  for (const t of meta.tags()) writeElement(mo, meta.get(t)!);
  const metaBytes = mo.concat();
  const o = new Out();
  o.push(new Uint8Array(128));
  o.push(enc.encode('DICM'));
  o.tag(0x00020000); o.push(enc.encode('UL')); o.u16(4); o.u32(metaBytes.byteLength);
  o.push(metaBytes);
  writeDataSet(o, ds, false);
  return o.concat();
}

/** Deep clone a dataset (values are shared views; replace, don't mutate). */
export function cloneDataSet(ds: DataSet): DataSet {
  const r = new DataSet();
  r.charset = ds.charset;
  for (const [k, e] of ds.el) {
    r.el.set(k, { ...e, items: e.items?.map(cloneDataSet), frags: e.frags ? [...e.frags] : undefined });
  }
  return r;
}
