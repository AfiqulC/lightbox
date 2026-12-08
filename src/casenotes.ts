// Your own teaching cases: a diagnosis, history, findings and tags attached to a study.
// Kept in this browser (localStorage), and written into exported case ZIPs as lightbox-case.json.
export interface CaseNote {
  title?: string;
  diagnosis?: string;
  history?: string;
  findings?: string;
  teaching?: string;
  tags?: string[];
  updated?: number;
}

const KEY = 'lb.case.';
export function getNote(uid: string): CaseNote | null {
  try { const t = localStorage.getItem(KEY + uid); return t ? JSON.parse(t) : null; } catch { return null; }
}
export function setNote(uid: string, n: CaseNote | null) {
  try {
    const empty = !n || !(n.title || n.diagnosis || n.history || n.findings || n.teaching || n.tags?.length);
    if (empty) localStorage.removeItem(KEY + uid);
    else localStorage.setItem(KEY + uid, JSON.stringify({ ...n, updated: Date.now() }));
  } catch { /* storage full or blocked */ }
}
/** Text to search: title, diagnosis, tags and the rest. */
export function noteText(uid: string): string {
  const n = getNote(uid);
  return n ? [n.title, n.diagnosis, n.history, n.findings, n.teaching, ...(n.tags ?? [])].filter(Boolean).join(' ') : '';
}
export function allTags(): string[] {
  const out = new Set<string>();
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(KEY)) for (const t of getNote(k.slice(KEY.length))?.tags ?? []) out.add(t);
    }
  } catch { /* ignore */ }
  return [...out].sort((a, b) => a.localeCompare(b));
}
export const parseTags = (s: string) => [...new Set(s.split(/[,;]/).map((t) => t.trim()).filter(Boolean))];

/** The file stored alongside the DICOM in an exported case. */
export interface CaseFile { lightboxCase: 1; studies: { uid: string; note: CaseNote }[] }
export const CASE_JSON = 'lightbox-case.json';
export function isCaseJson(name: string) { return name.split('/').pop() === CASE_JSON; }
