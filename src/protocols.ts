// Saved hanging protocols: "show this kind of study like this". Matched by modality and
// the words of the study description, so they follow from one patient to the next.
import type { Series, Study } from './model';

export interface ProtoPane { desc: string; modality: string; ww?: number; wc?: number; invert?: boolean; cmap?: string }
export interface Protocol { id: string; name: string; modality: string; words: string[]; rows: number; cols: number; panes: ProtoPane[] }

const KEY = 'lb.protocols';
export function loadProtocols(): Protocol[] {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; }
}
export function saveProtocols(list: Protocol[]) { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* ignore */ } }

export const words = (t: string) => [...new Set(t.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !/^\d+$/.test(w)))];
export const mainModality = (st: Study) => {
  const n = new Map<string, number>();
  for (const s of st.series) if (s.kind === 'image') n.set(s.modality, (n.get(s.modality) ?? 0) + s.images.length);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
};

/** The saved protocol for this study, if any: same main modality, and all its words in the description. */
export function protocolFor(st: Study): Protocol | undefined {
  const m = mainModality(st), w = new Set(words(st.desc));
  return loadProtocols()
    .filter((p) => p.modality === m && p.words.every((x) => w.has(x)))
    .sort((a, b) => b.words.length - a.words.length)[0];
}

/** Pick the series that best fits a saved pane. */
export function seriesForPane(p: ProtoPane, list: Series[], used: Set<Series>): Series | undefined {
  const want = new Set(words(p.desc));
  let best: Series | undefined, bs = -Infinity;
  for (const s of list) {
    if (s.kind !== 'image') continue;
    let k = s.desc.trim().toLowerCase() === p.desc.trim().toLowerCase() ? 20 : 0;
    if (s.modality === p.modality) k += 4;
    for (const x of words(s.desc)) if (want.has(x)) k += 2;
    if (used.has(s)) k -= 10;
    if (k > bs) { bs = k; best = s; }
  }
  return best;
}
