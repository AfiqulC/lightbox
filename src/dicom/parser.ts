// DICOM Part 10 parser. Produces a tree of elements whose values are always
// stored little-endian (big-endian input is byte-swapped on read), so the rest
// of the app and the writer never need to care about byte order.
import { inflateSync } from 'fflate';
import { vrOf, T } from './dict';

export interface Element {
  tag: number;
  vr: string;
  bytes?: Uint8Array; // raw value, little endian
  items?: DataSet[]; // SQ
  frags?: Uint8Array[]; // encapsulated pixel data fragments (excluding BOT)
  bot?: Uint8Array; // basic offset table
  undef?: boolean; // was undefined length
}

export class DataSet {
  el = new Map<number, Element>();
  charset = '';
  get(tag: number) { return this.el.get(tag); }
  has(tag: number) { return this.el.has(tag); }
  set(e: Element) { this.el.set(e.tag, e); }
  delete(tag: number) { this.el.delete(tag); }
  tags() { return [...this.el.keys()].sort((a, b) => (a >>> 0) - (b >>> 0)); }

  str(tag: number): string {
    const e = this.el.get(tag);
    if (!e?.bytes) return '';
    return decodeText(e.bytes, e.vr, this.charset).replace(/[\0\s]+$/, '').replace(/^\s+/, '');
  }
  strs(tag: number): string[] {
    const s = this.str(tag);
    return s ? s.split('\\').map((x) => x.trim()) : [];
  }
  nums(tag: number): number[] {
    const e = this.el.get(tag);
    if (!e?.bytes) return [];
    return numValues(e);
  }
  num(tag: number, def = NaN): number {
    const v = this.nums(tag);
    return v.length ? v[0] : def;
  }
  seq(tag: number): DataSet[] { return this.el.get(tag)?.items ?? []; }
}

export interface DicomFile {
  name: string;
  meta: DataSet;
  ds: DataSet;
  ts: string; // transfer syntax of the source
  size: number;
  raw: Uint8Array; // original file bytes
}

const LONG_VR = new Set(['OB', 'OD', 'OF', 'OL', 'OV', 'OW', 'SQ', 'SV', 'UC', 'UN', 'UR', 'UT', 'UV']);
const SWAP2 = new Set(['US', 'SS', 'OW', 'AT']);
const SWAP4 = new Set(['UL', 'SL', 'FL', 'OF', 'OL', 'AT']);
const SWAP8 = new Set(['FD', 'OD', 'SV', 'UV', 'OV']);
const TEXT_VR = new Set(['AE', 'AS', 'CS', 'DA', 'DS', 'DT', 'IS', 'LO', 'LT', 'PN', 'SH', 'ST', 'TM', 'UC', 'UI', 'UR', 'UT']);

export const isTextVR = (vr: string) => TEXT_VR.has(vr);

const CHARSETS: Record<string, string> = {
  'ISO_IR 100': 'iso-8859-1', 'ISO 2022 IR 100': 'iso-8859-1',
  'ISO_IR 101': 'iso-8859-2', 'ISO_IR 109': 'iso-8859-3', 'ISO_IR 110': 'iso-8859-4',
  'ISO_IR 144': 'iso-8859-5', 'ISO_IR 127': 'iso-8859-6', 'ISO_IR 126': 'iso-8859-7',
  'ISO_IR 138': 'iso-8859-8', 'ISO_IR 148': 'iso-8859-9', 'ISO_IR 166': 'windows-874',
  'ISO_IR 192': 'utf-8', 'GB18030': 'gb18030', 'GBK': 'gbk', 'ISO_IR 13': 'shift_jis',
  'ISO 2022 IR 13': 'shift_jis', 'ISO 2022 IR 87': 'iso-2022-jp', 'ISO 2022 IR 149': 'euc-kr',
};
const decoders = new Map<string, TextDecoder>();
function decoder(label: string) {
  let d = decoders.get(label);
  if (!d) {
    try { d = new TextDecoder(label); } catch { d = new TextDecoder('iso-8859-1'); }
    decoders.set(label, d);
  }
  return d;
}

export function decodeText(b: Uint8Array, vr: string, charset: string): string {
  // Only person names and free text honour the character set.
  const special = vr === 'PN' || vr === 'LO' || vr === 'SH' || vr === 'LT' || vr === 'ST' || vr === 'UT' || vr === 'UC';
  let label = 'iso-8859-1';
  if (special && charset) {
    const parts = charset.split('\\').map((s) => s.trim()).filter(Boolean);
    const last = parts[parts.length - 1];
    label = CHARSETS[last] ?? CHARSETS[parts[0]] ?? 'iso-8859-1';
  }
  return decoder(label).decode(b);
}

export function numValues(e: Element): number[] {
  const b = e.bytes!;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out: number[] = [];
  const n = (size: number) => Math.floor(b.byteLength / size);
  switch (e.vr) {
    case 'US': for (let i = 0; i < n(2); i++) out.push(dv.getUint16(i * 2, true)); break;
    case 'SS': for (let i = 0; i < n(2); i++) out.push(dv.getInt16(i * 2, true)); break;
    case 'UL': for (let i = 0; i < n(4); i++) out.push(dv.getUint32(i * 4, true)); break;
    case 'SL': for (let i = 0; i < n(4); i++) out.push(dv.getInt32(i * 4, true)); break;
    case 'FL': for (let i = 0; i < n(4); i++) out.push(dv.getFloat32(i * 4, true)); break;
    case 'FD': for (let i = 0; i < n(8); i++) out.push(dv.getFloat64(i * 8, true)); break;
    case 'AT': for (let i = 0; i < n(4); i++) out.push(((dv.getUint16(i * 4, true) << 16) | dv.getUint16(i * 4 + 2, true)) >>> 0); break;
    case 'IS': case 'DS': case 'UN': case 'LO': case 'SH': case 'CS': {
      const s = decoder('iso-8859-1').decode(b).replace(/\0/g, '');
      for (const p of s.split('\\')) { const v = parseFloat(p); if (!isNaN(v)) out.push(v); }
      break;
    }
    default: break;
  }
  return out;
}

class Reader {
  pos = 0;
  dv: DataView;
  constructor(public b: Uint8Array, public le: boolean, public implicit: boolean) {
    this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }
  u16() { const v = this.dv.getUint16(this.pos, this.le); this.pos += 2; return v; }
  u32() { const v = this.dv.getUint32(this.pos, this.le); this.pos += 4; return v; }
  tag() { const g = this.u16(); const e = this.u16(); return ((g << 16) | e) >>> 0; }
  get left() { return this.b.byteLength - this.pos; }
}

function swapCopy(src: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(src.byteLength);
  for (let i = 0; i + size <= src.byteLength; i += size)
    for (let j = 0; j < size; j++) out[i + j] = src[i + size - 1 - j];
  return out;
}

function fixEndian(bytes: Uint8Array, vr: string): Uint8Array {
  if (vr === 'AT') return swapCopy(bytes, 2); // two 16-bit halves, order preserved
  if (SWAP2.has(vr)) return swapCopy(bytes, 2);
  if (SWAP4.has(vr)) return swapCopy(bytes, 4);
  if (SWAP8.has(vr)) return swapCopy(bytes, 8);
  return bytes;
}

interface ParseOpts { stopAtPixels?: boolean; }

function parseDataSet(r: Reader, end: number, charset: string, opts: ParseOpts, inItem: boolean): DataSet {
  const ds = new DataSet();
  ds.charset = charset;
  while (r.pos < end && r.left >= 8) {
    const start = r.pos;
    const tag = r.tag();
    if (tag === T.ItemDelim) { r.u32(); if (inItem) break; continue; }
    if (tag === T.SeqDelim) { r.u32(); r.pos = start; break; }
    let vr: string;
    let len: number;
    if (r.implicit) {
      vr = vrOf(tag);
      len = r.u32();
    } else {
      vr = String.fromCharCode(r.b[r.pos], r.b[r.pos + 1]);
      r.pos += 2;
      if (!/^[A-Z]{2}$/.test(vr)) {
        // Broken explicit VR: fall back to implicit for this element
        r.pos -= 2; vr = vrOf(tag); len = r.u32();
      } else if (LONG_VR.has(vr)) { r.pos += 2; len = r.u32(); }
      else len = r.u16();
    }
    if (vr.includes(' ') || vr.length !== 2) vr = 'UN';
    if (tag === T.PixelData && opts.stopAtPixels) break;
    const undef = len === 0xffffffff;
    if (tag === T.PixelData && undef) {
      ds.set(parseEncapsulated(r, vr));
      continue;
    }
    // sequences (or UN / implicit unknowns with undefined length => sequence)
    if (vr === 'SQ' || (undef && (vr === 'UN' || r.implicit))) {
      const sub = (vr === 'UN' && !r.implicit) ? new Reader(r.b, true, true) : r;
      if (sub !== r) sub.pos = r.pos;
      const items = parseSequence(sub, undef ? r.b.byteLength : sub.pos + len, ds.charset, opts);
      if (sub !== r) r.pos = sub.pos;
      ds.set({ tag, vr: 'SQ', items, undef });
      continue;
    }
    if (undef) throw new Error('Unexpected undefined length');
    if (len > r.left) { // truncated file: keep what we have
      ds.set({ tag, vr, bytes: r.b.subarray(r.pos, r.b.byteLength) });
      r.pos = r.b.byteLength;
      break;
    }
    let bytes = r.b.subarray(r.pos, r.pos + len);
    r.pos += len;
    if (!r.le) bytes = fixEndian(bytes, vr);
    ds.set({ tag, vr, bytes });
    if (tag === T.SpecificCharacterSet) ds.charset = decodeText(bytes, 'CS', '').trim();
  }
  return ds;
}

function parseSequence(r: Reader, end: number, charset: string, opts: ParseOpts): DataSet[] {
  const items: DataSet[] = [];
  while (r.pos < end && r.left >= 8) {
    const tag = r.tag();
    const len = r.u32();
    if (tag === T.SeqDelim) break;
    if (tag !== T.ItemTag) { // malformed: stop
      r.pos = Math.min(end, r.b.byteLength);
      break;
    }
    const itemEnd = len === 0xffffffff ? r.b.byteLength : r.pos + len;
    items.push(parseDataSet(r, itemEnd, charset, opts, true));
    if (len !== 0xffffffff) r.pos = itemEnd;
  }
  return items;
}

function parseEncapsulated(r: Reader, vr: string): Element {
  const frags: Uint8Array[] = [];
  let bot: Uint8Array | undefined;
  let first = true;
  while (r.left >= 8) {
    const tag = r.tag();
    const len = r.u32();
    if (tag === T.SeqDelim) break;
    if (tag !== T.ItemTag) break;
    const l = Math.min(len, r.left);
    const data = r.b.subarray(r.pos, r.pos + l);
    r.pos += l;
    if (first) { bot = data; first = false; } else frags.push(data);
  }
  return { tag: T.PixelData, vr: vr === 'UN' ? 'OB' : vr, frags, bot, undef: true };
}

export const TS = {
  ImplicitLE: '1.2.840.10008.1.2',
  ExplicitLE: '1.2.840.10008.1.2.1',
  Deflate: '1.2.840.10008.1.2.1.99',
  ExplicitBE: '1.2.840.10008.1.2.2',
};

export function parseDicom(buf: ArrayBuffer | Uint8Array, name = ''): DicomFile {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let pos = 0;
  const meta = new DataSet();
  const hasPreamble = b.byteLength > 132 && b[128] === 0x44 && b[129] === 0x49 && b[130] === 0x43 && b[131] === 0x4d;
  if (hasPreamble) pos = 132;
  else if (b.byteLength > 4 && b[0] === 0x44 && b[1] === 0x49 && b[2] === 0x43 && b[3] === 0x4d) pos = 4;

  // file meta: explicit LE, group 0002
  {
    const r = new Reader(b, true, false);
    r.pos = pos;
    while (r.left >= 8 && r.dv.getUint16(r.pos, true) === 0x0002) {
      const tag = r.tag();
      let vr = String.fromCharCode(b[r.pos], b[r.pos + 1]);
      let len: number;
      if (!/^[A-Z]{2}$/.test(vr)) { vr = vrOf(tag); len = r.u32(); }
      else { r.pos += 2; if (LONG_VR.has(vr)) { r.pos += 2; len = r.u32(); } else len = r.u16(); }
      meta.set({ tag, vr, bytes: b.subarray(r.pos, r.pos + len) });
      r.pos += len;
    }
    pos = r.pos;
  }

  let ts = meta.str(T.TransferSyntaxUID);
  if (!ts) ts = sniffSyntax(b, pos);
  if (!hasPreamble && meta.el.size === 0 && !looksLikeDicom(b, pos)) throw new Error('Not a DICOM file');

  let body = b;
  let start = pos;
  if (ts === TS.Deflate) {
    body = inflateSync(b.subarray(pos));
    start = 0;
  }
  const le = ts !== TS.ExplicitBE;
  const implicit = ts === TS.ImplicitLE;
  const r = new Reader(body, le, implicit);
  r.pos = start;
  const ds = parseDataSet(r, body.byteLength, '', {}, false);
  // Big-endian 32-bit pixel data: words were swapped as 16-bit; swap halves too.
  const pd = ds.get(T.PixelData);
  if (!le && pd?.bytes && ds.num(T.BitsAllocated) === 32 && pd.vr === 'OW') {
    const s = pd.bytes.slice();
    for (let i = 0; i + 4 <= s.length; i += 4) { const a = s[i], b = s[i + 1]; s[i] = s[i + 2]; s[i + 1] = s[i + 3]; s[i + 2] = a; s[i + 3] = b; }
    pd.bytes = s;
  }
  return { name, meta, ds, ts, size: b.byteLength, raw: b };
}

function sniffSyntax(b: Uint8Array, pos: number): string {
  if (b.byteLength < pos + 8) return TS.ImplicitLE;
  const g = b[pos] | (b[pos + 1] << 8);
  const vr = String.fromCharCode(b[pos + 4], b[pos + 5]);
  const explicit = /^[A-Z]{2}$/.test(vr);
  if (g > 0x00ff && (g & 0xff) === 0) return explicit ? TS.ExplicitBE : TS.ImplicitLE; // e.g. 0x0800 => BE
  return explicit ? TS.ExplicitLE : TS.ImplicitLE;
}

function looksLikeDicom(b: Uint8Array, pos: number): boolean {
  if (b.byteLength < pos + 8) return false;
  const g = b[pos] | (b[pos + 1] << 8);
  const gb = (b[pos] << 8) | b[pos + 1];
  return [0x0008, 0x0010, 0x0018, 0x0020, 0x0028].includes(g) || [0x0008].includes(gb);
}
