// Back up and restore the whole library: kept studies, key images, notes, measurements,
// saved layouts and settings. A backup is an ordinary ZIP of DICOM files plus a
// lightbox-backup.json manifest, so other software can read the scans too.
// Everything happens on this computer; nothing is uploaded.
import { Zip, ZipPassThrough, inflateSync, strToU8, strFromU8 } from 'fflate';
import * as store from './store';
import { saveFile } from './platform';

const MANIFEST = 'lightbox-backup.json';
// ZIP files without ZIP64 stop at 4 GB, so large libraries are split into parts
const PART_LIMIT = 3.5e9;

type Progress = (text: string, frac: number) => void;
interface Manifest {
  format: 'lightbox-backup'; version: 1; app: string; created: string;
  part: number; parts: number;
  studies: { dir: string; meta: store.SavedStudy }[];
  keys: { file: string; meta: Omit<store.KeyImage, 'png'> }[];
  storage?: Record<string, string>;
}

export class Cancelled extends Error {}

// ---------- writing ----------
interface Sink { write(b: Uint8Array): Promise<void>; close(): Promise<void> }

async function openSink(name: string): Promise<Sink> {
  const picker = (window as any).showSaveFilePicker;
  if (picker) {
    try {
      const fh = await picker({ suggestedName: name, types: [{ description: 'Lightbox Viewer backup', accept: { 'application/zip': ['.zip'] } }] });
      const w = await fh.createWritable();
      return { write: (b) => w.write(b), close: () => w.close() };
    } catch (e: any) {
      if (e?.name === 'AbortError') throw new Cancelled();
      // not allowed here (for example inside another page): fall back to a normal download
    }
  }
  const parts: Blob[] = [];
  return {
    write: async (b) => { parts.push(new Blob([b as BlobPart])); },
    close: async () => { if (!(await saveFile(name, new Blob(parts, { type: 'application/zip' }), 'application/zip'))) throw new Cancelled(); },
  };
}

function libraryStorage(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!;
      if (k.startsWith('lb.') && !k.startsWith('lb.update')) out[k] = localStorage.getItem(k) ?? '';
    }
  } catch { /* storage unavailable */ }
  return out;
}

/** What a backup would hold, for the settings page. */
export async function summary() {
  const studies = await store.listSaved();
  return { studies: studies.length, files: studies.reduce((n, s) => n + s.files, 0), bytes: studies.reduce((n, s) => n + s.bytes, 0) };
}

export async function backup(appVersion: string, progress: Progress): Promise<{ studies: number; parts: number }> {
  const studies = (await store.listSaved()).sort((a, b) => a.savedAt - b.savedAt);
  const keys = await store.listKeys();
  // plan the parts up front so each manifest can say "part 2 of 3"
  const plan: store.SavedStudy[][] = [[]];
  let size = 0;
  for (const s of studies) {
    if (size > 0 && size + s.bytes > PART_LIMIT) { plan.push([]); size = 0; }
    plan[plan.length - 1].push(s); size += s.bytes;
  }
  const total = Math.max(1, studies.reduce((n, s) => n + s.bytes, 0)), date = new Date().toISOString().slice(0, 10);
  let doneBytes = 0, n = 0;
  for (let p = 0; p < plan.length; p++) {
    const name = `lightbox-library-backup-${date}${plan.length > 1 ? `-part${p + 1}-of-${plan.length}` : ''}.zip`;
    progress(plan.length > 1 ? `Choose where to save part ${p + 1} of ${plan.length}…` : 'Choose where to save the backup…', doneBytes / total);
    const sink = await openSink(name);
    const queue: Uint8Array[] = [];
    let err: Error | null = null;
    const zip = new Zip((e, chunk) => { if (e) err = e; else queue.push(chunk); });
    const flush = async () => { if (err) throw err; while (queue.length) await sink.write(queue.shift()!); };
    const add = async (path: string, data: Uint8Array) => { const f = new ZipPassThrough(path); zip.add(f); f.push(data, true); await flush(); };

    const dirs = plan[p].map((s, i) => ({ dir: `studies/${String(i + 1).padStart(4, '0')}`, meta: s }));
    const first = p === 0;
    const manifest: Manifest = {
      format: 'lightbox-backup', version: 1, app: appVersion, created: new Date().toISOString(), part: p + 1, parts: plan.length,
      studies: dirs,
      keys: first ? keys.map(({ png, ...meta }) => ({ file: `key-images/${meta.id}.png`, meta })) : [],
      storage: first ? libraryStorage() : undefined,
    };
    await add(MANIFEST, strToU8(JSON.stringify(manifest, null, 1)));
    await add('README.txt', strToU8('Lightbox Viewer library backup.\r\nTo restore it, open Lightbox Viewer and choose Settings, then Restore from backup.\r\nThe studies folder holds ordinary DICOM files, which other DICOM software can open.\r\n'));
    if (first) for (const k of keys) await add(`key-images/${k.id}.png`, new Uint8Array(await k.png.arrayBuffer()));
    for (const { dir, meta } of dirs) {
      n++;
      progress(`Backing up study ${n} of ${studies.length}`, doneBytes / total);
      for (const f of await store.loadStudyFiles(meta.uid)) await add(`${dir}/${f.name}`, f.bytes);
      doneBytes += meta.bytes;
    }
    zip.end(); await flush();
    progress('Finishing…', doneBytes / total);
    await sink.close();
  }
  progress('Backup saved', 1);
  return { studies: studies.length, parts: plan.length };
}

// ---------- reading ----------
interface Entry { name: string; method: number; csize: number; off: number }

async function zipIndex(file: File): Promise<Map<string, Entry>> {
  const tailLen = Math.min(file.size, 65557);
  const tail = new Uint8Array(await file.slice(file.size - tailLen).arrayBuffer());
  const tv = new DataView(tail.buffer);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (tv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('This file is not a ZIP archive.');
  const cdSize = tv.getUint32(eocd + 12, true), cdOff = tv.getUint32(eocd + 16, true);
  const cd = new Uint8Array(await file.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const dv = new DataView(cd.buffer);
  const out = new Map<string, Entry>();
  for (let i = 0; i + 46 <= cd.length && dv.getUint32(i, true) === 0x02014b50;) {
    const nameLen = dv.getUint16(i + 28, true), extra = dv.getUint16(i + 30, true), comment = dv.getUint16(i + 32, true);
    const name = strFromU8(cd.subarray(i + 46, i + 46 + nameLen));
    out.set(name, { name, method: dv.getUint16(i + 10, true), csize: dv.getUint32(i + 20, true), off: dv.getUint32(i + 42, true) });
    i += 46 + nameLen + extra + comment;
  }
  return out;
}

async function readEntry(file: File, e: Entry): Promise<Uint8Array> {
  const lh = new DataView(await file.slice(e.off, e.off + 30).arrayBuffer());
  const start = e.off + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
  const data = new Uint8Array(await file.slice(start, start + e.csize).arrayBuffer());
  if (e.method === 0) return data;
  if (e.method === 8) return inflateSync(data);
  throw new Error('This backup uses a compression method Lightbox Viewer cannot read.');
}

/** Puts a backed-up value back without overwriting what is already on this computer. */
function mergeStorage(saved: Record<string, string>) {
  const keyOf = (x: any) => (x && typeof x === 'object' ? x.id ?? x.name ?? JSON.stringify(x) : JSON.stringify(x));
  for (const [k, v] of Object.entries(saved)) {
    try {
      const cur = localStorage.getItem(k);
      if (cur === null || cur === '' || cur === '[]' || cur === '{}') { localStorage.setItem(k, v); continue; }
      if (k === 'lb.prefs') continue; // keep this computer's settings
      const a = JSON.parse(cur), b = JSON.parse(v);
      if (Array.isArray(a) && Array.isArray(b)) {
        const seen = new Set(a.map(keyOf));
        localStorage.setItem(k, JSON.stringify([...a, ...b.filter((x) => !seen.has(keyOf(x)))]));
      } else if (a && b && typeof a === 'object' && typeof b === 'object') {
        localStorage.setItem(k, JSON.stringify({ ...b, ...a }));
      }
    } catch { /* not JSON, or storage full: keep what is here */ }
  }
}

export async function restore(files: File[], progress: Progress): Promise<{ studies: number; files: number; keys: number }> {
  const sets: { file: File; index: Map<string, Entry>; m: Manifest }[] = [];
  for (const file of files) {
    const index = await zipIndex(file);
    const me = index.get(MANIFEST);
    if (!me) throw new Error(`${file.name} is not a Lightbox Viewer backup. To view scans in a ZIP, use Open files instead.`);
    const m = JSON.parse(strFromU8(await readEntry(file, me))) as Manifest;
    if (m.format !== 'lightbox-backup') throw new Error(`${file.name} is not a Lightbox Viewer backup.`);
    sets.push({ file, index, m });
  }
  const totalFiles = Math.max(1, sets.reduce((n, s) => n + s.m.studies.reduce((k, x) => k + x.meta.files, 0), 0));
  let doneFiles = 0, added = 0, studiesTouched = 0, keysAdded = 0;
  const haveKeys = new Set((await store.listKeys()).map((k) => k.id));
  for (const { file, index, m } of sets) {
    for (const { dir, meta } of m.studies) {
      progress(`Restoring ${meta.desc || meta.modalities.join(' ') || 'study'}`, doneFiles / totalFiles);
      const have = await store.savedSops(meta.uid);
      const { files: _f, bytes: _b, savedAt: _s, ...info } = meta;
      let batch: { sop: string; bytes: Uint8Array }[] = [], batchBytes = 0, any = false;
      const flush = async () => { if (batch.length) { await store.saveFiles(info, batch); added += batch.length; any = true; } batch = []; batchBytes = 0; };
      for (const e of index.values()) {
        if (!e.name.startsWith(dir + '/')) continue;
        doneFiles++;
        const sop = e.name.slice(dir.length + 1).replace(/\.dcm$/i, '');
        if (have.has(sop)) continue;
        const bytes = await readEntry(file, e);
        batch.push({ sop, bytes }); batchBytes += bytes.byteLength;
        if (batch.length >= 200 || batchBytes > 150e6) { await flush(); progress(`Restoring ${meta.desc || 'study'}`, doneFiles / totalFiles); }
      }
      await flush();
      if (any) studiesTouched++;
    }
    for (const k of m.keys) {
      if (haveKeys.has(k.meta.id)) continue;
      const e = index.get(k.file); if (!e) continue;
      await store.putKey({ ...k.meta, png: new Blob([(await readEntry(file, e)) as BlobPart], { type: 'image/png' }) });
      keysAdded++;
    }
    if (m.storage) mergeStorage(m.storage);
  }
  progress('Restore finished', 1);
  return { studies: studiesTouched, files: added, keys: keysAdded };
}
