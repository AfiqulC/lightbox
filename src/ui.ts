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
/** A menu at a screen point (right-click). */
export function menuAt(x: number, y: number, build: (m: HTMLElement) => void) {
  closeMenu();
  const m = h('div', { class: 'menu ctx', role: 'menu' });
  build(m);
  document.body.appendChild(m);
  const mw = m.offsetWidth, mh = m.offsetHeight;
  m.style.left = `${Math.max(8, Math.min(innerWidth - mw - 8, x))}px`;
  m.style.top = `${Math.max(8, Math.min(innerHeight - mh - 8, y))}px`;
  openMenu = m;
  setTimeout(() => {
    const off = (e: Event) => { if (!m.contains(e.target as Node)) { closeMenu(); document.removeEventListener('pointerdown', off, true); } };
    document.addEventListener('pointerdown', off, true);
  });
}
export const menuHead = (t: string) => h('div', { class: 'mh' }, t);
export function menuItem(label: string, onClick: () => void, opts: { key?: string; on?: boolean; icon?: string; disabled?: boolean; danger?: boolean } = {}) {
  return h('button', { role: opts.on != null ? 'menuitemcheckbox' : 'menuitem', 'aria-checked': opts.on != null ? String(!!opts.on) : null, disabled: opts.disabled, class: [opts.on ? 'on' : '', opts.danger ? 'danger' : ''].join(' ').trim(), onclick: () => { closeMenu(); onClick(); } },
    h('span', { class: 'mi' }, opts.icon ? h('i', { html: opts.icon }) : null, label), opts.key ? h('kbd', {}, opts.key) : null);
}

// Quick tooltips for anything with data-tip (and optional data-key)
export function initTips() {
  const tip = h('div', { class: 'tip', role: 'tooltip' });
  document.body.appendChild(tip);
  let timer = 0, cur: HTMLElement | null = null;
  const hide = () => { clearTimeout(timer); tip.classList.remove('show'); cur = null; };
  document.addEventListener('pointerover', (e) => {
    const t = (e.target as HTMLElement).closest?.('[data-tip]') as HTMLElement | null;
    if (t === cur) return;
    hide();
    if (!t || e.pointerType === 'touch') return;
    cur = t;
    timer = window.setTimeout(() => {
      tip.textContent = t.dataset.tip!;
      if (t.dataset.key) tip.append(h('kbd', {}, t.dataset.key));
      tip.classList.add('show');
      const r = t.getBoundingClientRect();
      const w = tip.offsetWidth;
      tip.style.left = `${Math.max(6, Math.min(innerWidth - w - 6, r.left + r.width / 2 - w / 2))}px`;
      tip.style.top = `${r.bottom + 6}px`;
    }, 350);
  });
  document.addEventListener('pointerdown', hide, true);
  document.addEventListener('pointerout', (e) => { if (cur && !cur.contains(e.relatedTarget as Node)) hide(); });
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
  if (!t) return false;
  if (t.tagName === 'INPUT') return !/^(file|checkbox|radio|button|submit|range|color)$/i.test((t as HTMLInputElement).type);
  return t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable;
};
