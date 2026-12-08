// Pixel data decoding: native, RLE, JPEG baseline/extended, JPEG lossless,
// JPEG-LS and JPEG 2000 (the last two via lazily loaded codecs).
import { DataSet, TS } from './parser';
import { T } from './dict';
import { Decoder as LosslessDecoder } from 'jpeg-lossless-decoder-js';
// @ts-ignore - plain JS decoder, no Node Buffer needed with useTArray
import jpegDecode from 'jpeg-js/lib/decoder.js';

export type Gray = Int8Array | Uint8Array | Int16Array | Uint16Array | Int32Array | Float32Array;
export interface Frame {
  w: number;
  h: number;
  color: boolean;
  data: Gray | Uint8Array; // color: RGB interleaved bytes
  min: number; // raw min/max (before rescale), gray only
  max: number;
}

export interface PixelInfo {
  rows: number; cols: number; spp: number; bitsAlloc: number; bitsStored: number;
  signed: boolean; photometric: string; planar: number; frames: number;
}

export function pixelInfo(ds: DataSet): PixelInfo {
  return {
    rows: ds.num(T.Rows, 0), cols: ds.num(T.Columns, 0),
    spp: ds.num(T.SamplesPerPixel, 1), bitsAlloc: ds.num(T.BitsAllocated, 16),
    bitsStored: ds.num(T.BitsStored, ds.num(T.BitsAllocated, 16)),
    signed: ds.num(T.PixelRepresentation, 0) === 1,
    photometric: ds.str(T.PhotometricInterpretation).toUpperCase() || 'MONOCHROME2',
    planar: ds.num(T.PlanarConfiguration, 0), frames: Math.max(1, ds.num(T.NumberOfFrames, 1)),
  };
}

export const TS_NAMES: Record<string, string> = {
  '1.2.840.10008.1.2': 'Implicit VR Little Endian',
  '1.2.840.10008.1.2.1': 'Explicit VR Little Endian',
  '1.2.840.10008.1.2.1.99': 'Deflated Explicit VR Little Endian',
  '1.2.840.10008.1.2.2': 'Explicit VR Big Endian',
  '1.2.840.10008.1.2.4.50': 'JPEG Baseline',
  '1.2.840.10008.1.2.4.51': 'JPEG Extended (12-bit)',
  '1.2.840.10008.1.2.4.57': 'JPEG Lossless',
  '1.2.840.10008.1.2.4.70': 'JPEG Lossless SV1',
  '1.2.840.10008.1.2.4.80': 'JPEG-LS Lossless',
  '1.2.840.10008.1.2.4.81': 'JPEG-LS Near-lossless',
  '1.2.840.10008.1.2.4.90': 'JPEG 2000 Lossless',
  '1.2.840.10008.1.2.4.91': 'JPEG 2000',
  '1.2.840.10008.1.2.4.201': 'HTJ2K Lossless',
  '1.2.840.10008.1.2.4.202': 'HTJ2K Lossless RPCL',
  '1.2.840.10008.1.2.4.203': 'HTJ2K',
  '1.2.840.10008.1.2.5': 'RLE Lossless',
};

// ---------- encapsulated frame extraction ----------
export function frameFragments(frags: Uint8Array[], bot: Uint8Array | undefined, frames: number, index: number): Uint8Array {
  if (frames <= 1) return concat(frags);
  if (frags.length === frames) return frags[index];
  if (bot && bot.byteLength >= frames * 4) {
    const dv = new DataView(bot.buffer, bot.byteOffset, bot.byteLength);
    const offs = Array.from({ length: frames }, (_, i) => dv.getUint32(i * 4, true));
    // map offsets to fragments (each fragment preceded by 8 byte item header)
    let pos = 0; const starts: number[] = [];
    for (const f of frags) { starts.push(pos); pos += 8 + f.byteLength; }
    const a = starts.indexOf(offs[index]);
    const b = index + 1 < frames ? starts.indexOf(offs[index + 1]) : frags.length;
    if (a >= 0) return concat(frags.slice(a, b < 0 ? frags.length : b));
  }
  // Fallback: split on JPEG SOI / J2K SOC markers
  const starts: number[] = [];
  frags.forEach((f, i) => {
    if ((f[0] === 0xff && (f[1] === 0xd8 || f[1] === 0x4f)) || (f[0] === 0x00 && f[1] === 0x00 && f[2] === 0x00 && f[3] === 0x0c)) starts.push(i);
  });
  if (starts.length === frames) return concat(frags.slice(starts[index], starts[index + 1] ?? frags.length));
  return frags[Math.min(index, frags.length - 1)];
}

function concat(a: Uint8Array[]): Uint8Array {
  if (a.length === 1) return a[0];
  const n = a.reduce((s, x) => s + x.byteLength, 0);
  const r = new Uint8Array(n); let o = 0;
  for (const x of a) { r.set(x, o); o += x.byteLength; }
  return r;
}

// ---------- RLE ----------
function decodeRLE(src: Uint8Array, info: PixelInfo): Uint8Array {
  const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
  const nseg = dv.getUint32(0, true);
  const offs: number[] = [];
  for (let i = 0; i < nseg; i++) offs.push(dv.getUint32(4 + i * 4, true));
  const bytesPerSample = info.bitsAlloc / 8;
  const npx = info.rows * info.cols;
  const out = new Uint8Array(npx * info.spp * bytesPerSample);
  for (let s = 0; s < nseg; s++) {
    const sample = Math.floor(s / bytesPerSample);
    const byteInSample = bytesPerSample - 1 - (s % bytesPerSample); // MSB first -> LE position
    const stride = info.spp * bytesPerSample;
    let o = sample * bytesPerSample + byteInSample;
    let i = offs[s];
    const end = s + 1 < nseg ? offs[s + 1] : src.byteLength;
    let px = 0;
    while (i < end && px < npx) {
      const n = (src[i++] << 24) >> 24;
      if (n >= 0) {
        for (let k = 0; k <= n && px < npx; k++, px++) { out[o] = src[i++]; o += stride; }
      } else if (n > -128) {
        const v = src[i++];
        for (let k = 0; k <= -n && px < npx; k++, px++) { out[o] = v; o += stride; }
      }
    }
  }
  return out;
}

// ---------- lazily loaded codecs ----------
const codecCache = new Map<string, Promise<any>>();
function loadScript(src: string): Promise<void> {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = () => res(); s.onerror = () => rej(new Error('Failed to load ' + src));
    document.head.appendChild(s);
  });
}
function b64(s: string): Uint8Array {
  const bin = atob(s); const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}
async function loadCodec(base: string, wasmGlobal: string, jsGlobal: string): Promise<any> {
  const root = new URL('codecs/', document.baseURI).href;
  const bins = () => ((window as any).__lbBin ?? {}) as Record<string, string>;
  try {
    if (typeof WebAssembly !== 'object') throw new Error('no wasm');
    await loadScript(root + base + 'wasm_bin.js');
    await loadScript(root + base + 'wasm_decode.js');
    const wasmBinary = b64(bins()[base + 'wasm']);
    return await (window as any)[wasmGlobal]({ wasmBinary, locateFile: (f: string) => root + f });
  } catch {
    // asm.js fallback (no WebAssembly needed); memory image supplied in-process
    await loadScript(root + base + 'js_mem.js');
    await loadScript(root + base + 'js_decode.js');
    const mem = b64(bins()[base + 'js']).buffer;
    const memoryInitializerRequest = { status: 200, response: mem, addEventListener() { /* response already present */ } };
    return await (window as any)[jsGlobal]({ memoryInitializerRequest, locateFile: (f: string) => root + f });
  }
}
function codec(name: 'j2k' | 'jls') {
  let p = codecCache.get(name);
  if (!p) {
    p = name === 'j2k' ? loadCodec('openjpeg', 'OpenJPEGWASM', 'OpenJPEGJS') : loadCodec('charls', 'CharLSWASM', 'CharLS');
    codecCache.set(name, p);
    p.catch(() => codecCache.delete(name));
  }
  return p;
}

async function decodeWithCodec(name: 'j2k' | 'jls', data: Uint8Array): Promise<{ bytes: Uint8Array; bits: number; signed: boolean; comps: number }> {
  const M = await codec(name);
  const dec = name === 'j2k' ? new M.J2KDecoder() : new M.JpegLSDecoder();
  try {
    dec.getEncodedBuffer(data.byteLength).set(data);
    dec.decode();
    const fi = dec.getFrameInfo();
    const out = dec.getDecodedBuffer();
    return { bytes: new Uint8Array(out), bits: fi.bitsPerSample, signed: !!fi.isSigned, comps: fi.componentCount };
  } finally { dec.delete?.(); }
}

// ---------- main entry ----------
export async function decodeFrame(ds: DataSet, ts: string, index: number): Promise<Frame> {
  const info = pixelInfo(ds);
  const pix = ds.get(T.PixelData) ?? ds.get(T.FloatPixelData) ?? ds.get(T.DoubleFloatPixelData);
  if (!pix) throw new Error('No pixel data');
  const { rows, cols, spp } = info;
  const npx = rows * cols;
  let raw: Uint8Array; // native layout, little-endian
  let photometric = info.photometric;
  let bitsAlloc = info.bitsAlloc;
  let planar = info.planar;
  let signed = info.signed;

  if (pix.tag === T.FloatPixelData || pix.tag === T.DoubleFloatPixelData) {
    const b = pix.bytes!;
    const per = pix.tag === T.FloatPixelData ? 4 : 8;
    const off = index * npx * per;
    const dv = new DataView(b.buffer, b.byteOffset + off, npx * per);
    const f = new Float32Array(npx);
    for (let i = 0; i < npx; i++) f[i] = per === 4 ? dv.getFloat32(i * 4, true) : dv.getFloat64(i * 8, true);
    return finishGray(f, rows, cols, 1, 0);
  }

  if (pix.frags) {
    const data = frameFragments(pix.frags, pix.bot, info.frames, index);
    switch (ts) {
      case '1.2.840.10008.1.2.5':
        raw = decodeRLE(data, info); planar = 0; break;
      case '1.2.840.10008.1.2.4.50': case '1.2.840.10008.1.2.4.51': {
        if (info.bitsStored > 8) throw new Error('12-bit JPEG Extended is not supported yet');
        const d = jpegDecode(data, { useTArray: true, formatAsRGBA: false, colorTransform: spp === 3 ? adobeTransform(data) : false, tolerantDecoding: true });
        raw = d.data as Uint8Array;
        if (spp === 3) photometric = 'RGB'; // jpeg-js already converted YCbCr
        planar = 0; bitsAlloc = 8; break;
      }
      case '1.2.840.10008.1.2.4.57': case '1.2.840.10008.1.2.4.70': {
        const dec = new LosslessDecoder();
        const copy = data.slice().buffer;
        const out = dec.decode(copy, 0, copy.byteLength, bitsAlloc > 8 ? 2 : 1) as any;
        raw = new Uint8Array(out.buffer ?? out, out.byteOffset ?? 0, out.byteLength);
        planar = 0; break;
      }
      case '1.2.840.10008.1.2.4.80': case '1.2.840.10008.1.2.4.81': {
        const r = await decodeWithCodec('jls', data);
        raw = r.bytes; planar = 0; if (r.bits <= 8) bitsAlloc = 8;
        if (spp === 3 && photometric.startsWith('YBR')) photometric = 'RGB';
        break;
      }
      case '1.2.840.10008.1.2.4.90': case '1.2.840.10008.1.2.4.91':
      case '1.2.840.10008.1.2.4.201': case '1.2.840.10008.1.2.4.202': case '1.2.840.10008.1.2.4.203': {
        const r = await decodeWithCodec('j2k', data);
        raw = r.bytes; planar = 0; if (r.bits <= 8) bitsAlloc = 8; else bitsAlloc = 16;
        signed = signed || r.signed;
        if (spp === 3 && (photometric === 'YBR_ICT' || photometric === 'YBR_RCT')) photometric = 'RGB';
        break;
      }
      default:
        throw new Error('Unsupported compression: ' + (TS_NAMES[ts] ?? ts));
    }
  } else {
    const b = pix.bytes!;
    if (bitsAlloc === 1) {
      const startBit = index * npx;
      const out = new Uint8Array(npx);
      for (let i = 0; i < npx; i++) { const bit = startBit + i; out[i] = (b[bit >> 3] >> (bit & 7)) & 1; }
      return finishGray(out, rows, cols, 1, 0);
    }
    let frameBytes = npx * spp * (bitsAlloc / 8);
    if (photometric === 'YBR_FULL_422') frameBytes = npx * 2 * (bitsAlloc / 8);
    const off = index * frameBytes;
    raw = b.subarray(off, Math.min(b.byteLength, off + frameBytes));
    if (raw.byteLength < frameBytes) { const p = new Uint8Array(frameBytes); p.set(raw); raw = p; }
  }

  if (spp === 1 && photometric !== 'PALETTE COLOR') return grayFrom(raw, rows, cols, bitsAlloc, info.bitsStored, signed);
  return colorFrom(raw, ds, rows, cols, spp, bitsAlloc, info.bitsStored, photometric, planar);
}

/** Adobe APP14 transform flag decides; without it assume YCbCr (JFIF default). */
function adobeTransform(d: Uint8Array): boolean {
  let i = 2;
  while (i + 4 < d.byteLength && d[i] === 0xff) {
    const m = d[i + 1];
    const l = (d[i + 2] << 8) | d[i + 3];
    if (m === 0xee && l >= 12 && d[i + 4] === 0x41 && d[i + 5] === 0x64) return d[i + 4 + 11] !== 0;
    if (m === 0xda) break;
    i += 2 + l;
  }
  return true;
}

function grayFrom(raw: Uint8Array, rows: number, cols: number, bitsAlloc: number, bitsStored: number, signed: boolean): Frame {
  const npx = rows * cols;
  let a: Gray;
  const aligned = (raw.byteOffset % (bitsAlloc / 8)) === 0;
  const buf = aligned ? raw : raw.slice();
  if (bitsAlloc === 8) {
    a = signed ? new Int8Array(buf.buffer, buf.byteOffset, npx) : new Uint8Array(buf.buffer, buf.byteOffset, npx);
  } else if (bitsAlloc === 16) {
    const u = new Uint16Array(buf.buffer, buf.byteOffset, Math.min(npx, buf.byteLength >> 1));
    if (signed) {
      const s = new Int16Array(npx);
      const sh = 32 - bitsStored;
      for (let i = 0; i < u.length; i++) s[i] = (u[i] << sh) >> sh;
      a = s;
    } else if (bitsStored < 16) {
      const m = (1 << bitsStored) - 1;
      const c = new Uint16Array(npx);
      for (let i = 0; i < u.length; i++) c[i] = u[i] & m;
      a = c;
    } else a = u;
  } else if (bitsAlloc === 32) {
    a = signed ? new Int32Array(buf.buffer, buf.byteOffset, npx) : new Float32Array(Uint32Array.from(new Uint32Array(buf.buffer, buf.byteOffset, npx)));
  } else throw new Error(`Unsupported bits allocated: ${bitsAlloc}`);
  return finishGray(a, rows, cols, 1, 0);
}

function finishGray(a: Gray, rows: number, cols: number, _s: number, _i: number): Frame {
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < a.length; i++) { const v = a[i]; if (v < min) min = v; if (v > max) max = v; }
  if (!isFinite(min)) { min = 0; max = 0; }
  return { w: cols, h: rows, color: false, data: a, min, max };
}

function colorFrom(raw: Uint8Array, ds: DataSet, rows: number, cols: number, spp: number, bitsAlloc: number, bitsStored: number, photometric: string, planar: number): Frame {
  const npx = rows * cols;
  const out = new Uint8Array(npx * 3);
  const bps = bitsAlloc / 8;
  const shift = Math.max(0, bitsStored - 8);
  const sample = (i: number) => {
    if (bps === 1) return raw[i];
    if (bps === 2) return (raw[i * 2] | (raw[i * 2 + 1] << 8)) >> shift;
    return ((raw[i * 4] | (raw[i * 4 + 1] << 8) | (raw[i * 4 + 2] << 16) | (raw[i * 4 + 3] << 24)) >>> 0) / 2 ** (bitsStored - 8);
  };
  if (photometric === 'PALETTE COLOR') {
    const lut = (descTag: number, dataTag: number) => {
      const d = ds.nums(descTag);
      const n = d[0] || 65536; const first = d[1] ?? 0; const bits = d[2] ?? 16;
      const e = ds.get(dataTag)!;
      const b = e.bytes!;
      const vals = bits === 8 && b.byteLength === n ? Array.from(b) : Array.from(new Uint16Array(b.slice().buffer)).map((v) => v >> 8);
      return { first, vals };
    };
    const R = lut(T.RedPaletteDescriptor, T.RedPaletteData), G = lut(T.GreenPaletteDescriptor, T.GreenPaletteData), B = lut(T.BluePaletteDescriptor, T.BluePaletteData);
    const pick = (L: { first: number; vals: number[] }, v: number) => L.vals[Math.max(0, Math.min(L.vals.length - 1, v - L.first))] ?? 0;
    for (let i = 0; i < npx; i++) {
      const v = sample(i);
      out[i * 3] = pick(R, v); out[i * 3 + 1] = pick(G, v); out[i * 3 + 2] = pick(B, v);
    }
    return { w: cols, h: rows, color: true, data: out, min: 0, max: 255 };
  }
  if (photometric === 'YBR_FULL_422' && raw.byteLength < npx * 3 * bps) {
    // Y1 Y2 Cb Cr per two pixels
    for (let i = 0, p = 0; p < npx; i += 4, p += 2) {
      const cb = sample(i + 2), cr = sample(i + 3);
      ybr(out, p, sample(i), cb, cr);
      ybr(out, p + 1, sample(i + 1), cb, cr);
    }
    return { w: cols, h: rows, color: true, data: out, min: 0, max: 255 };
  }
  const isYBR = photometric.startsWith('YBR');
  for (let i = 0; i < npx; i++) {
    let a: number, b: number, c: number;
    if (planar === 1) { a = sample(i); b = sample(i + npx); c = sample(i + 2 * npx); }
    else { a = sample(i * spp); b = sample(i * spp + 1); c = sample(i * spp + 2); }
    if (isYBR) ybr(out, i, a, b, c);
    else { out[i * 3] = a; out[i * 3 + 1] = b; out[i * 3 + 2] = c; }
  }
  return { w: cols, h: rows, color: true, data: out, min: 0, max: 255 };
}

function ybr(out: Uint8Array, p: number, y: number, cb: number, cr: number) {
  const r = y + 1.402 * (cr - 128);
  const g = y - 0.344136 * (cb - 128) - 0.714136 * (cr - 128);
  const b = y + 1.772 * (cb - 128);
  out[p * 3] = r < 0 ? 0 : r > 255 ? 255 : r;
  out[p * 3 + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
  out[p * 3 + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
}

export const isCompressed = (ts: string) => ![TS.ImplicitLE, TS.ExplicitLE, TS.ExplicitBE, TS.Deflate].includes(ts);
