// Local study library kept in this browser's IndexedDB. Nothing leaves the computer.
export interface SavedStudy {
  uid: string;
  patientName: string; patientId: string; birthDate: string; sex: string;
  date: string; desc: string; accession: string;
  modalities: string[];
  series: number; files: number; bytes: number;
  savedAt: number;
}

const DB = 'lightbox-library', VER = 2;
let dbP: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  if (dbP) return dbP;
  dbP = new Promise((res) => {
    try {
      if (!('indexedDB' in window)) return res(null);
      const r = indexedDB.open(DB, VER);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('studies')) d.createObjectStore('studies', { keyPath: 'uid' });
        if (!d.objectStoreNames.contains('files')) d.createObjectStore('files', { autoIncrement: true }).createIndex('study', 'study');
        if (!d.objectStoreNames.contains('keys')) d.createObjectStore('keys', { keyPath: 'id' });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(null);
      r.onblocked = () => res(null);
    } catch { res(null); }
  });
  return dbP;
}
const done = (t: IDBTransaction) => new Promise<void>((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error ?? new Error('Storage full or blocked')); });
const req = <T>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function storeAvailable() { return !!(await open()); }

export async function listSaved(): Promise<SavedStudy[]> {
  const d = await open(); if (!d) return [];
  try { return (await req(d.transaction('studies').objectStore('studies').getAll())) as SavedStudy[]; } catch { return []; }
}

/** Adds files to a saved study (merging with what is already stored). */
export async function saveFiles(meta: Omit<SavedStudy, 'files' | 'bytes' | 'savedAt'>, files: { sop: string; bytes: Uint8Array }[]) {
  const d = await open(); if (!d || !files.length) return false;
  const t = d.transaction(['studies', 'files'], 'readwrite');
  const ss = t.objectStore('studies'), fs = t.objectStore('files');
  const prev = (await req(ss.get(meta.uid))) as SavedStudy | undefined;
  let bytes = prev?.bytes ?? 0;
  for (const f of files) { fs.add({ study: meta.uid, sop: f.sop, bytes: f.bytes }); bytes += f.bytes.byteLength; }
  const mods = new Set([...(prev?.modalities ?? []), ...meta.modalities]);
  ss.put({ ...meta, modalities: [...mods], files: (prev?.files ?? 0) + files.length, bytes, savedAt: Date.now() } satisfies SavedStudy);
  await done(t);
  return true;
}

export async function loadStudyFiles(uid: string): Promise<{ name: string; bytes: Uint8Array }[]> {
  const d = await open(); if (!d) return [];
  const rows = (await req(d.transaction('files').objectStore('files').index('study').getAll(uid))) as { sop: string; bytes: Uint8Array }[];
  return rows.map((r) => ({ name: r.sop + '.dcm', bytes: r.bytes }));
}

export async function savedSops(uid: string): Promise<Set<string>> {
  const d = await open(); if (!d) return new Set();
  const rows = (await req(d.transaction('files').objectStore('files').index('study').getAll(uid))) as { sop: string }[];
  return new Set(rows.map((r) => r.sop));
}

export async function deleteSaved(uid: string) {
  const d = await open(); if (!d) return;
  const t = d.transaction(['studies', 'files'], 'readwrite');
  t.objectStore('studies').delete(uid);
  const idx = t.objectStore('files').index('study');
  const keys = await req(idx.getAllKeys(uid));
  for (const k of keys) t.objectStore('files').delete(k);
  await done(t);
}

export async function usage(): Promise<{ used: number; quota: number } | null> {
  try { const e = await navigator.storage?.estimate?.(); return e ? { used: e.usage ?? 0, quota: e.quota ?? 0 } : null; } catch { return null; }
}

// ---------- key images ----------
export interface KeyImage {
  id: string; study: string; series: string; imgId: string; index: number;
  ww: number; wc: number; invert: boolean; cmap: string;
  caption: string; label: string; created: number;
  png: Blob;
}
export async function listKeys(): Promise<KeyImage[]> {
  const d = await open(); if (!d) return [];
  try { return ((await req(d.transaction('keys').objectStore('keys').getAll())) as KeyImage[]).sort((a, b) => a.created - b.created); } catch { return []; }
}
export async function putKey(k: KeyImage) {
  const d = await open(); if (!d) return false;
  const t = d.transaction('keys', 'readwrite'); t.objectStore('keys').put(k); await done(t); return true;
}
export async function deleteKey(id: string) {
  const d = await open(); if (!d) return;
  const t = d.transaction('keys', 'readwrite'); t.objectStore('keys').delete(id); await done(t);
}
