// 3D volume rendering (WebGL2 ray casting) with transfer-function presets.
import { Volume, volumeCenter } from './volume';
import { V3, cross, inv3, mul, norm, rotate, sub, dot } from './math';

interface Stop { v: number; c: [number, number, number]; a: number }
export interface VRPreset { name: string; mip?: boolean; stops: Stop[]; ct: boolean }

export const VR_PRESETS: VRPreset[] = [
  { name: 'Bone', ct: true, stops: [{ v: 120, c: [0.55, 0.25, 0.15], a: 0 }, { v: 250, c: [0.9, 0.75, 0.55], a: 0.25 }, { v: 600, c: [1, 0.97, 0.9], a: 0.7 }, { v: 1500, c: [1, 1, 1], a: 0.9 }] },
  { name: 'Skin & bone', ct: true, stops: [{ v: -600, c: [0.75, 0.5, 0.4], a: 0 }, { v: -400, c: [0.9, 0.65, 0.55], a: 0.12 }, { v: -100, c: [0.9, 0.7, 0.6], a: 0.12 }, { v: 150, c: [0.8, 0.6, 0.5], a: 0.0 }, { v: 300, c: [0.95, 0.9, 0.8], a: 0.6 }, { v: 1200, c: [1, 1, 1], a: 0.9 }] },
  { name: 'Contrast vessels', ct: true, stops: [{ v: 120, c: [0.6, 0.05, 0.05], a: 0 }, { v: 200, c: [0.9, 0.2, 0.15], a: 0.35 }, { v: 400, c: [1, 0.85, 0.7], a: 0.6 }, { v: 1200, c: [1, 1, 1], a: 0.85 }] },
  { name: 'Lung airways', ct: true, stops: [{ v: -1000, c: [0.4, 0.6, 0.9], a: 0 }, { v: -950, c: [0.5, 0.7, 1], a: 0.0 }, { v: -800, c: [0.6, 0.8, 1], a: 0.08 }, { v: -400, c: [0.9, 0.6, 0.5], a: 0.02 }, { v: -200, c: [0.9, 0.6, 0.5], a: 0 }] },
  { name: 'MIP', ct: true, mip: true, stops: [] },
  { name: 'Soft (MR)', ct: false, stops: [{ v: 0.15, c: [0.5, 0.35, 0.3], a: 0 }, { v: 0.35, c: [0.85, 0.7, 0.6], a: 0.15 }, { v: 0.7, c: [1, 0.95, 0.9], a: 0.6 }, { v: 1, c: [1, 1, 1], a: 0.8 }] },
];

const VS = `#version 300 es
in vec2 p; out vec2 uv; void main(){ uv=p; gl_Position=vec4(p,0.,1.); }`;
const FS = `#version 300 es
precision highp float; precision highp sampler3D;
in vec2 uv; out vec4 o;
uniform sampler3D vol; uniform sampler2D tf;
uniform mat3 P2T; uniform vec3 orgT; // patient(rel. centre) -> tex
uniform vec3 camR, camU, camF; uniform float half_; uniform vec2 aspect;
uniform float tfMin, tfMax, steps, shift, opac, bright; uniform int mip; uniform vec3 texel, cropLo, cropHi;
vec3 toTex(vec3 p){ return P2T*p + orgT; }
float val(vec3 t){ return texture(vol,t).r; }
void main(){
  vec3 ro = (camR*uv.x*aspect.x + camU*uv.y*aspect.y)*half_ - camF*half_*2.;
  vec3 rd = camF;
  vec3 to = toTex(ro), td = P2T*rd;
  vec3 inv = 1./td; vec3 t0=(cropLo-to)*inv, t1=(cropHi-to)*inv;
  vec3 tmin=min(t0,t1), tmax=max(t0,t1);
  float a=max(max(tmin.x,tmin.y),tmin.z), b=min(min(tmax.x,tmax.y),tmax.z);
  if(b<=max(a,0.)){ o=vec4(0.,0.,0.,1.); return; }
  a=max(a,0.);
  float dt=(b-a)/steps; float lenT=length(td)*dt;
  vec4 acc=vec4(0.); float mx=-1e9;
  float jit=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453);
  for(float i=0.;i<1024.;i++){
    if(i>=steps) break;
    float t=a+(i+jit)*dt; vec3 s=to+td*t;
    float v=val(s)+shift;
    if(mip==1){ mx=max(mx,v); continue; }
    float x=(v-tfMin)/(tfMax-tfMin);
    if(x<=0.||x>=1.) { if(x<=0.) continue; }
    vec4 c=texture(tf,vec2(clamp(x,0.,1.),.5));
    if(c.a<0.002) continue;
    vec3 g=vec3(val(s+vec3(texel.x,0,0))-val(s-vec3(texel.x,0,0)), val(s+vec3(0,texel.y,0))-val(s-vec3(0,texel.y,0)), val(s+vec3(0,0,texel.z))-val(s-vec3(0,0,texel.z)));
    vec3 n = normalize(transpose(P2T)*g + 1e-6);
    float d=abs(dot(n,camF)); float spec=pow(d,24.);
    vec3 col=c.rgb*(.25+.75*d)+vec3(.25)*spec;
    float al=1.-pow(1.-min(c.a*opac,.995), lenT*300.);
    acc.rgb+=(1.-acc.a)*al*col; acc.a+=(1.-acc.a)*al;
    if(acc.a>.97) break;
  }
  if(mip==1){ float x=clamp((mx-tfMin)/(tfMax-tfMin),0.,1.); o=vec4(vec3(x*bright),1.); return; }
  o=vec4(min(acc.rgb*bright,vec3(1.)),1.);
}`;

export class VRView {
  el = document.createElement('div');
  canvas = document.createElement('canvas');
  gl: WebGL2RenderingContext | null;
  prog!: WebGLProgram;
  tex!: WebGLTexture; tfTex!: WebGLTexture;
  R: V3 = [1, 0, 0]; U: V3 = [0, 0, 1]; F: V3 = [0, 1, 0];
  zoom = 1; shift = 0; opacity = 1; brightness = 1;
  cropLo: V3 = [0, 0, 0]; cropHi: V3 = [1, 1, 1];
  preset: VRPreset;
  private P2T!: number[]; private orgT!: V3; private half = 100; private texel: V3 = [0, 0, 0];
  private raf = 0; private lowRes = false; private idle = 0;
  private sel = document.createElement('div');

  constructor(public vol: Volume) {
    this.el.className = 'vr';
    this.el.appendChild(this.canvas);
    const ct = vol.series.modality === 'CT';
    this.preset = VR_PRESETS.find((p) => p.ct === ct) ?? VR_PRESETS[0];
    this.sel.className = 'vr-presets';
    this.sel.setAttribute('role', 'radiogroup');
    this.sel.setAttribute('aria-label', '3D preset');
    for (const p of VR_PRESETS.filter((p) => p.ct === ct || p.mip)) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = p.name; b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(p === this.preset)); if (p === this.preset) b.classList.add('on');
      b.addEventListener('pointerdown', (e) => e.stopPropagation());
      b.onclick = (e) => {
        e.stopPropagation();
        this.preset = p; this.shift = 0; this.uploadTF(); this.request();
        for (const o of this.sel.children) { const on = o === b; o.classList.toggle('on', on); o.setAttribute('aria-checked', String(on)); }
      };
      this.sel.appendChild(b);
    }
    this.el.appendChild(this.sel);
    this.el.appendChild(this.panel());
    this.gl = this.canvas.getContext('webgl2', { preserveDrawingBuffer: true });
    if (!this.gl) {
      const m = document.createElement('p'); m.className = 'vr-msg'; m.textContent = '3D needs WebGL2, which this browser does not provide.'; this.el.appendChild(m);
      return;
    }
    this.init();
    this.bind();
  }

  private init() {
    const gl = this.gl!;
    const sh = (t: number, src: string) => { const s = gl.createShader(t)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader'); return s; };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
    this.prog = p;
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(p, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    // downsample volume to <= 256 per axis
    const v = this.vol; const [nx, ny, nz] = v.dims;
    const f = Math.max(1, Math.ceil(Math.max(nx, ny, nz) / 256));
    const fz = Math.max(1, Math.ceil(nz / 384));
    const dx = Math.ceil(nx / f), dy = Math.ceil(ny / f), dz = Math.ceil(nz / fz);
    const data = new Float32Array(dx * dy * dz);
    for (let z = 0; z < dz; z++) for (let y = 0; y < dy; y++) for (let x = 0; x < dx; x++)
      data[(z * dy + y) * dx + x] = v.data[(Math.min(nz - 1, z * fz) * ny + Math.min(ny - 1, y * f)) * nx + Math.min(nx - 1, x * f)];
    if (!v.series.modality.startsWith('CT')) { const r = Math.max(1e-6, v.max - v.min); for (let i = 0; i < data.length; i++) data[i] = (data[i] - v.min) / r; }
    this.tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_3D, this.tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.R16F, dx, dy, dz, 0, gl.RED, gl.FLOAT, data);
    for (const [k, val] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_3D, k, val);
    this.texel = [1 / dx, 1 / dy, 1 / dz];
    // patient (relative to centre) -> texture coordinates
    const c = volumeCenter(v);
    const A = mul(v.ax[0], v.sp[0] * nx), B = mul(v.ax[1], v.sp[1] * ny), C = mul(v.kv, nz);
    const inv = inv3(A, B, C); // rows
    // tex = inv * (p - origin') where origin' is position of tex (0,0,0) = voxel (-0.5,-0.5,-0.5)
    const o0 = sub(sub(sub(v.origin, mul(v.ax[0], v.sp[0] * 0.5)), mul(v.ax[1], v.sp[1] * 0.5)), mul(v.kv, 0.5));
    const d0 = sub(c, o0);
    this.orgT = [dot(inv[0], d0), dot(inv[1], d0), dot(inv[2], d0)];
    // column-major mat3 for GLSL
    this.P2T = [inv[0][0], inv[1][0], inv[2][0], inv[0][1], inv[1][1], inv[2][1], inv[0][2], inv[1][2], inv[2][2]];
    this.half = Math.max(Math.hypot(...A), Math.hypot(...B), Math.hypot(...C)) * 0.6;
    this.tfTex = gl.createTexture()!;
    this.uploadTF();
  }

  private uploadTF() {
    const gl = this.gl; if (!gl) return;
    const N = 256, px = new Uint8Array(N * 4);
    const st = this.preset.stops;
    if (st.length) {
      const lo = st[0].v, hi = st[st.length - 1].v;
      for (let i = 0; i < N; i++) {
        const v = lo + ((hi - lo) * i) / (N - 1);
        let k = 0; while (k < st.length - 2 && v > st[k + 1].v) k++;
        const a = st[k], b = st[k + 1] ?? a;
        const t = b.v === a.v ? 0 : Math.max(0, Math.min(1, (v - a.v) / (b.v - a.v)));
        px[i * 4] = 255 * (a.c[0] + (b.c[0] - a.c[0]) * t); px[i * 4 + 1] = 255 * (a.c[1] + (b.c[1] - a.c[1]) * t);
        px[i * 4 + 2] = 255 * (a.c[2] + (b.c[2] - a.c[2]) * t); px[i * 4 + 3] = 255 * (a.a + (b.a - a.a) * t);
      }
    }
    gl.bindTexture(gl.TEXTURE_2D, this.tfTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, N, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  }

  /** Brightness, opacity and crop box controls. */
  private panel(): HTMLElement {
    const wrap = document.createElement('div'); wrap.className = 'vr-adj';
    const toggle = document.createElement('button'); toggle.type = 'button'; toggle.className = 'vr-adj-b'; toggle.textContent = 'Adjust';
    toggle.setAttribute('aria-expanded', 'false');
    const box = document.createElement('div'); box.className = 'vr-panel'; box.hidden = true;
    toggle.onclick = (e) => { e.stopPropagation(); box.hidden = !box.hidden; toggle.setAttribute('aria-expanded', String(!box.hidden)); toggle.classList.toggle('on', !box.hidden); };
    for (const x of [wrap, box]) { x.addEventListener('pointerdown', (e) => e.stopPropagation()); x.addEventListener('wheel', (e) => e.stopPropagation()); }
    const inputs: (() => void)[] = [];
    const slider = (label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void) => {
      const row = document.createElement('label'); row.className = 'vr-row';
      const t = document.createElement('span'); t.textContent = label;
      const r = document.createElement('input'); r.type = 'range'; r.min = String(min); r.max = String(max); r.step = String(step); r.value = String(get());
      r.oninput = () => { set(+r.value); this.request(true); };
      inputs.push(() => { r.value = String(get()); });
      row.append(t, r); box.append(row);
    };
    const head = (t: string) => { const h = document.createElement('div'); h.className = 'vr-h'; h.textContent = t; box.append(h); };
    head('Look');
    slider('Brightness', 0.4, 2.5, 0.05, () => this.brightness, (v) => { this.brightness = v; });
    slider('Opacity', 0.1, 3, 0.05, () => this.opacity, (v) => { this.opacity = v; });
    slider('Threshold', -400, 400, 5, () => (this.vol.series.modality === 'CT' ? this.shift : this.shift * 1000), (v) => { this.shift = this.vol.series.modality === 'CT' ? v : v / 1000; });
    head('Crop');
    // name each texture axis after the patient direction it mostly follows
    const names = ['Left–right', 'Front–back', 'Head–foot'];
    const dirs = [this.vol.ax[0], this.vol.ax[1], this.vol.kv].map((d) => { const a = d.map(Math.abs); return names[a.indexOf(Math.max(...a))]; });
    for (let i = 0; i < 3; i++) {
      slider(`${dirs[i]} from`, 0, 0.95, 0.01, () => this.cropLo[i], (v) => { this.cropLo[i] = Math.min(v, this.cropHi[i] - 0.03); });
      slider(`${dirs[i]} to`, 0.05, 1, 0.01, () => this.cropHi[i], (v) => { this.cropHi[i] = Math.max(v, this.cropLo[i] + 0.03); });
    }
    const reset = document.createElement('button'); reset.type = 'button'; reset.className = 'vr-reset'; reset.textContent = 'Reset';
    reset.onclick = (e) => { e.stopPropagation(); this.opacity = 1; this.brightness = 1; this.shift = 0; this.cropLo = [0, 0, 0]; this.cropHi = [1, 1, 1]; inputs.forEach((f) => f()); this.request(); };
    box.append(reset);
    wrap.append(toggle, box);
    return wrap;
  }
  resize() { this.request(); }
  request(low = false) {
    this.lowRes = low;
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.render());
    if (low) { clearTimeout(this.idle); this.idle = window.setTimeout(() => this.request(false), 180); }
  }
  render() {
    const gl = this.gl; if (!gl) return;
    const r = this.el.getBoundingClientRect();
    const dpr = Math.min(2, devicePixelRatio || 1) * (this.lowRes ? 0.5 : 1);
    const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.prog);
    const U = (n: string) => gl.getUniformLocation(this.prog, n);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_3D, this.tex); gl.uniform1i(U('vol'), 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.tfTex); gl.uniform1i(U('tf'), 1);
    gl.uniformMatrix3fv(U('P2T'), false, this.P2T);
    gl.uniform3fv(U('orgT'), this.orgT);
    gl.uniform3fv(U('camR'), this.R); gl.uniform3fv(U('camU'), this.U); gl.uniform3fv(U('camF'), this.F);
    gl.uniform1f(U('half_'), this.half / this.zoom);
    const ar = w / h;
    gl.uniform2f(U('aspect'), ar > 1 ? ar : 1, ar > 1 ? 1 : 1 / ar);
    const st = this.preset.stops;
    const ct = this.vol.series.modality === 'CT';
    if (this.preset.mip) { gl.uniform1f(U('tfMin'), ct ? this.vol.wc - this.vol.ww / 2 : 0); gl.uniform1f(U('tfMax'), ct ? this.vol.wc + this.vol.ww / 2 : 1); }
    else { gl.uniform1f(U('tfMin'), st[0].v); gl.uniform1f(U('tfMax'), st[st.length - 1].v); }
    gl.uniform1f(U('shift'), this.shift);
    gl.uniform1f(U('opac'), this.opacity); gl.uniform1f(U('bright'), this.brightness);
    gl.uniform3fv(U('cropLo'), this.cropLo); gl.uniform3fv(U('cropHi'), this.cropHi);
    gl.uniform1i(U('mip'), this.preset.mip ? 1 : 0);
    gl.uniform3fv(U('texel'), this.texel);
    gl.uniform1f(U('steps'), this.lowRes ? 220 : 520);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private bind() {
    let last: [number, number] | null = null; let btn = 0;
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('pointerdown', (e) => { last = [e.clientX, e.clientY]; btn = e.button; this.canvas.setPointerCapture(e.pointerId); });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!last) return;
      const dx = e.clientX - last[0], dy = e.clientY - last[1];
      last = [e.clientX, e.clientY];
      if (btn === 2 || e.shiftKey) {
        this.shift -= dy * (this.vol.series.modality === 'CT' ? 2 : 0.003);
      } else {
        const a = dx * 0.01, b = dy * 0.01;
        this.R = norm(rotate(this.R, this.U, -a)); this.F = norm(rotate(this.F, this.U, -a));
        this.U = norm(rotate(this.U, this.R, -b)); this.F = norm(rotate(this.F, this.R, -b));
        this.F = norm(cross(this.R, this.U)); this.F = [-this.F[0], -this.F[1], -this.F[2]];
        this.F = norm(cross(this.U, this.R));
      }
      this.request(true);
    });
    const up = () => { last = null; };
    this.canvas.addEventListener('pointerup', up); this.canvas.addEventListener('pointercancel', up);
    this.canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom = Math.max(0.3, Math.min(8, this.zoom * Math.exp(-e.deltaY / 500))); this.request(true); }, { passive: false });
  }
  setView(name: 'A' | 'P' | 'L' | 'R' | 'S' | 'I') {
    const m: Record<string, [V3, V3]> = { A: [[1, 0, 0], [0, 0, 1]], P: [[-1, 0, 0], [0, 0, 1]], L: [[0, 1, 0], [0, 0, 1]], R: [[0, -1, 0], [0, 0, 1]], S: [[1, 0, 0], [0, -1, 0]], I: [[1, 0, 0], [0, 1, 0]] };
    [this.R, this.U] = m[name]; this.F = norm(cross(this.U, this.R)); this.request();
  }
  snapshot(): HTMLCanvasElement { this.render(); return this.canvas; }
  destroy() {
    cancelAnimationFrame(this.raf);
    const gl = this.gl; if (gl) { gl.deleteTexture(this.tex); gl.deleteTexture(this.tfTex); gl.getExtension('WEBGL_lose_context')?.loseContext(); }
  }
}
