// Small DOM helpers: elements, menus, modal dialogs, toast.
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, any> = {}, ...kids: (Node | string | null | undefined | false)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v; // only ever used with our own static markup
    else if (k.startsWith('on')) (e as any)[k] = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const k of kids) if (k != null && k !== false) e.append(k as any);
  return e;
}

let openMenu: HTMLElement | null = null;
export function closeMenu() { openMenu?.remove(); openMenu = null; }
export function menu(anchor: HTMLElement, build: (m: HTMLElement) => void) {
  const wasMine = openMenu?.dataset.anchor === anchor.id && anchor.id;
  closeMenu();
  if (wasMine) return;
  const m = h('div', { class: 'menu', role: 'menu' });
  m.dataset.anchor = anchor.id;
  build(m);
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  const mw = m.offsetWidth, mh = m.offsetHeight;
  m.style.left = `${Math.max(8, Math.min(innerWidth - mw - 8, r.left))}px`;
  m.style.top = `${Math.min(innerHeight - mh - 8, r.bottom + 4)}px`;
  openMenu = m;
  setTimeout(() => {
    const off = (e: Event) => { if (!m.contains(e.target as Node)) { closeMenu(); document.removeEventListener('pointerdown', off, true); } };
    document.addEventListener('pointerdown', off, true);
  });
}
export function menuItem(label: string, onClick: () => void, opts: { key?: string; on?: boolean } = {}) {
  return h('button', { role: 'menuitemcheckbox', class: opts.on ? 'on' : '', onclick: () => { closeMenu(); onClick(); } }, h('span', {}, label), opts.key ? h('kbd', {}, opts.key) : null);
}

export interface Dialog { el: HTMLElement; body: HTMLElement; foot: HTMLElement; close(): void }
export function dialog(title: string, opts: { narrow?: boolean; onclose?: () => void } = {}): Dialog {
  const root = document.getElementById('modal-root')!;
  const body = h('div', { class: 'dlg-b' });
  const foot = h('div', { class: 'dlg-f' });
  const closeBtn = h('button', { class: 'icon-btn', 'aria-label': 'Close', html: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>' });
  const box = h('div', { class: 'dialog' + (opts.narrow ? ' narrow' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'dlg-h' }, h('h2', {}, title), closeBtn), body, foot);
  const scrim = h('div', { class: 'scrim' }, box);
  const close = () => { scrim.remove(); document.removeEventListener('keydown', esc, true); opts.onclose?.(); };
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  document.addEventListener('keydown', esc, true);
  closeBtn.onclick = close;
  scrim.addEventListener('pointerdown', (e) => { if (e.target === scrim) close(); });
  root.appendChild(scrim);
  return { el: box, body, foot, close };
}

let toastTimer = 0;
export function showToast(msg: string, kind?: 'ok' | 'err') {
  const t = document.getElementById('toast')!;
  t.textContent = msg;
  t.className = 'show' + (kind === 'err' ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { t.className = ''; }, kind === 'err' ? 5000 : 2600);
}

export const isTyping = (e: Event) => {
  const t = e.target as HTMLElement;
  return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
};
