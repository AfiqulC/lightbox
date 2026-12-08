// Host integration: saving files and desktop install, working both inside
// Claude (artifact capabilities) and as a plain web page / desktop app.
type Claude = { use(name: string): Promise<any> };
const claude = (window as any).claude as Claude | undefined;

let downloadsP: Promise<any> | null = null;
function downloads() {
  if (!downloadsP) downloadsP = claude?.use ? claude.use('downloads').catch(() => null) : Promise.resolve(null);
  return downloadsP;
}

export let toast: (msg: string, kind?: 'ok' | 'err') => void = (m) => console.log(m);
export function setToast(f: typeof toast) { toast = f; }

export async function saveFile(filename: string, data: Uint8Array | Blob | string, mime = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data as BlobPart], { type: mime });
  const d = await downloads();
  if (d?.save) {
    try {
      await d.save({ filename, data: blob });
      toast(`Saved ${filename}`, 'ok');
      return true;
    } catch (e: any) {
      if (e?.code && /declin|cancel|abort/i.test(String(e.code) + e.message)) { toast('Save cancelled'); return false; }
      // fall through to plain download
    }
  }
  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    toast(`Saved ${filename}`, 'ok');
    return true;
  } catch {
    toast('This browser blocked the download', 'err');
    return false;
  }
}

export async function desktopInstall(): Promise<{ state: string; request?: () => void; open?: () => void } | null> {
  if (!claude?.use) return null;
  try {
    const d = await claude.use('desktop');
    if (!d?.install) return null;
    const state = await d.install.state();
    return { state, request: () => d.install.request(), open: () => d.install.open?.() };
  } catch { return null; }
}
