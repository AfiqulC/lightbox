// Presenting mode: full screen, no clutter, a laser pointer and a pen that fades.
import { h, showToast } from './ui';

type Mode = 'laser' | 'pen';
let active: null | { stop: () => void } = null;

export const isPresenting = () => !!active;

export function togglePresent(host: HTMLElement, onExit: () => void) {
  if (active) { active.stop(); return; }
  let mode: Mode = 'laser';
  const cv = h('canvas', { class: 'present-ink' }) as HTMLCanvasElement;
  const g = cv.getContext('2d')!;
  const dpr = () => window.devicePixelRatio || 1;
  const size = () => { const r = host.getBoundingClientRect(); cv.width = r.width * dpr(); cv.height = r.height * dpr(); };
  const strokes: { pts: [number, number][]; t: number }[] = [];
  const trail: { x: number; y: number; t: number }[] = [];
  let drawing: { pts: [number, number][]; t: number } | null = null;
  let colour = '#ff3b3b';
  const FADE = 6000;
  const btn = (label: string, key: string, run: () => void) => h('button', { class: 'pr-b', 'data-tip': `${label} (${key})`, onclick: run }, label);
  const bLaser = btn('Laser', 'L', () => setMode('laser'));
  const bPen = btn('Pen', 'P', () => setMode('pen'));
  const colours = ['#ff3b3b', '#ffd23b', '#3bdc7a', '#4cb8ff'].map((c) => {
    const b = h('button', { class: 'pr-c', style: { background: c }, 'aria-label': `Pen colour ${c}` });
    b.onclick = () => { colour = c; setMode('pen'); bar.querySelectorAll('.pr-c').forEach((x) => x.classList.toggle('on', x === b)); };
    return b;
  });
  colours[0].classList.add('on');
  const bar = h('div', { class: 'present-bar', role: 'toolbar', 'aria-label': 'Presenting' },
    h('span', { class: 'pr-dot' }), h('b', {}, 'Presenting'), bLaser, bPen, ...colours,
    btn('Clear', 'C', () => { strokes.length = 0; }),
    btn('Exit', 'Esc', () => stop()));
  function setMode(m: Mode) {
    mode = m;
    bLaser.classList.toggle('on', m === 'laser'); bPen.classList.toggle('on', m === 'pen');
    cv.classList.toggle('pen', m === 'pen');
  }
  const local = (e: PointerEvent) => { const r = host.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as [number, number]; };
  const onMove = (e: PointerEvent) => {
    const [x, y] = local(e);
    if (mode === 'laser') trail.push({ x, y, t: performance.now() });
    if (drawing) drawing.pts.push([x, y]);
  };
  const onDown = (e: PointerEvent) => {
    if (mode !== 'pen' || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    cv.setPointerCapture(e.pointerId);
    drawing = { pts: [local(e)], t: Infinity }; strokes.push(drawing);
  };
  const onUp = () => { if (drawing) { drawing.t = performance.now(); drawing = null; } };
  // pen strokes remember their colour
  const colourOf = new WeakMap<object, string>();
  cv.addEventListener('pointerdown', (e) => { onDown(e); if (drawing) colourOf.set(drawing, colour); });
  cv.addEventListener('pointerup', onUp);
  cv.addEventListener('pointercancel', onUp);
  // with the pen, the wheel still scrolls the image underneath
  cv.addEventListener('wheel', (e) => {
    cv.style.pointerEvents = 'none';
    const under = document.elementFromPoint(e.clientX, e.clientY);
    cv.style.pointerEvents = '';
    under?.dispatchEvent(new WheelEvent('wheel', e));
    e.preventDefault();
  }, { passive: false });
  document.addEventListener('pointermove', onMove, true);

  let raf = 0;
  const frame = () => {
    raf = requestAnimationFrame(frame);
    const now = performance.now(), d = dpr();
    g.setTransform(d, 0, 0, d, 0, 0);
    g.clearRect(0, 0, cv.width, cv.height);
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (let i = strokes.length - 1; i >= 0; i--) {
      const s = strokes[i];
      const age = now - s.t;
      if (age > FADE) { strokes.splice(i, 1); continue; }
      g.globalAlpha = age < FADE - 1500 ? 1 : Math.max(0, (FADE - age) / 1500);
      g.strokeStyle = colourOf.get(s) ?? colour; g.lineWidth = 4; g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 4;
      g.beginPath(); s.pts.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke();
    }
    g.shadowBlur = 0; g.globalAlpha = 1;
    while (trail.length && now - trail[0].t > 350) trail.shift();
    if (mode === 'laser' && trail.length) {
      for (let i = 1; i < trail.length; i++) {
        const a = trail[i - 1], b = trail[i], f = 1 - (now - b.t) / 350;
        g.strokeStyle = `rgba(255,40,40,${0.5 * f})`; g.lineWidth = 6 * f + 1;
        g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
      }
      const p = trail[trail.length - 1];
      const grd = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, 14);
      grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.25, 'rgba(255,40,40,1)'); grd.addColorStop(1, 'rgba(255,0,0,0)');
      g.fillStyle = grd; g.beginPath(); g.arc(p.x, p.y, 14, 0, Math.PI * 2); g.fill();
    }
  };
  const onKey = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (k === 'escape') { stop(); }
    else if (k === 'l') setMode('laser');
    else if (k === 'p' && !e.shiftKey) setMode('pen');
    else if (k === 'c') strokes.length = 0;
    else return;
    e.preventDefault(); e.stopImmediatePropagation();
  };
  window.addEventListener('keydown', onKey, true);
  const ro = new ResizeObserver(size); ro.observe(host);
  host.append(cv, bar);
  document.body.classList.add('presenting');
  document.documentElement.requestFullscreen?.().catch(() => {});
  const onFs = () => { if (!document.fullscreenElement && active) { /* leaving full screen keeps presenting */ } };
  document.addEventListener('fullscreenchange', onFs);
  size(); setMode('laser'); frame();
  showToast('Presenting: L laser, P pen, C clear, Esc to finish. The mouse wheel still scrolls.');
  function stop() {
    cancelAnimationFrame(raf); ro.disconnect();
    window.removeEventListener('keydown', onKey, true);
    document.removeEventListener('pointermove', onMove, true);
    document.removeEventListener('fullscreenchange', onFs);
    cv.remove(); bar.remove();
    document.body.classList.remove('presenting');
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    active = null; onExit();
  }
  active = { stop };
}
