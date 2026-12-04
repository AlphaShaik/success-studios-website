/* Success Studios: recoloured to the brand (red/orange + studio violet).
   Reactive backgrounds, drop-in module (from the make-reactive-website skill).
   1. Liquid: a WebGL ripple simulation behind the page that ripples under the cursor or finger (all devices).
   2. Ink: on desktop, the white sections are painted by a WebGL layer; a blob of coloured ink follows the cursor
      across them and text outside cards turns white inside the ink.
   Load as a module:  <script type="module" src="assets/fx.js"></script>
   Needs: <section class="light"> for white sections; main/header/footer at z-index >= 2 (position relative/fixed).
   Brand colours live in the two fragment shaders: background blobs (viewMat) and the smoke palette (smoke()).
   Shaders use sin-free, bounded hashes: a fract(sin(x)*43758) hash with a time input overflows on 16-bit phone
   GPUs and turns the page into black-and-white static after a few minutes. Never put that hash back. */
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';

const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- styles ---------- */
document.head.insertAdjacentHTML('beforeend', `<style>
  #liquid { position: fixed; inset: 0; width: 100%; height: 100%; z-index: 0; display: block; pointer-events: none; }
  .liquid-on .aurora { display: none; }
  #inkLayer { position: fixed; inset: 0; width: 100%; height: 100%; z-index: 1; display: none; pointer-events: none; }
  .ink-on #inkLayer { display: block; }
  .ink-on section.light { background: transparent; }
  #inkText { position: fixed; inset: 0; z-index: 3; pointer-events: none; overflow: hidden; clip-path: polygon(0 0, 0 0, 0 0); }
  #inkText .ink-clone { position: absolute; left: 0; top: 0; margin: 0 !important; box-sizing: border-box; visibility: hidden; }
  #inkText .ink-clone, #inkText .ink-clone * { color: #fff !important; -webkit-text-fill-color: #fff; }
  #inkText .grad-text, #inkText .mark { background: none !important; }
  #inkText .eyebrow::before { background: #fff !important; }
  #inkText .qa, #inkText .qa:first-child { border-color: rgba(255,255,255,.35) !important; }
  #inkText .qa .pm { border-color: rgba(255,255,255,.45) !important; }
  #inkText .qa .pm::before, #inkText .qa .pm::after { background: #fff !important; }
  #inkText a { border-color: rgba(255,255,255,.5) !important; }
</style>`);

/* ---------- pointer ---------- */
const P = { x: innerWidth / 2, y: innerHeight * .4, px: innerWidth / 2, py: innerHeight * .4, vx: 0, vy: 0, moved: false, active: false };
const setP = (x, y) => { P.x = x; P.y = y; P.moved = true; P.active = true; };
addEventListener('pointermove', e => setP(e.clientX, e.clientY), { passive: true });
addEventListener('touchmove', e => { const t = e.touches[0]; if (t) setP(t.clientX, t.clientY); }, { passive: true });

/* ============ liquid background ============ */
const liquidTick = (() => {
  const canvas = document.createElement('canvas'); canvas.id = 'liquid'; canvas.setAttribute('aria-hidden', 'true');
  document.body.prepend(canvas);
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' }); }
  catch (_) { canvas.remove(); return () => {}; }
  document.documentElement.classList.add('liquid-on');
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.setSize(innerWidth, innerHeight, false);

  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.PlaneGeometry(2, 2);
  const vert = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

  let SW = 0, SH = 0, rtA, rtB;
  const opts = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
  function makeTargets() {
    const aspect = innerWidth / innerHeight;
    SW = aspect >= 1 ? 320 : Math.round(320 * aspect);
    SH = aspect >= 1 ? Math.round(320 / aspect) : 320;
    rtA?.dispose(); rtB?.dispose();
    rtA = new THREE.WebGLRenderTarget(SW, SH, opts); rtB = new THREE.WebGLRenderTarget(SW, SH, opts);
  }
  makeTargets();

  const simMat = new THREE.ShaderMaterial({
    uniforms: { prev: { value: null }, texel: { value: new THREE.Vector2() }, drop: { value: new THREE.Vector3(-9, -9, 0) }, radius: { value: .02 }, aspect: { value: 1 } },
    vertexShader: vert,
    fragmentShader: `
      uniform sampler2D prev; uniform vec2 texel; uniform vec3 drop; uniform float radius; uniform float aspect; varying vec2 vUv;
      void main(){
        vec4 s = texture2D(prev, vUv);
        float avg = ( texture2D(prev, vUv + vec2(texel.x,0.)).r + texture2D(prev, vUv - vec2(texel.x,0.)).r
                    + texture2D(prev, vUv + vec2(0.,texel.y)).r + texture2D(prev, vUv - vec2(0.,texel.y)).r ) * .25;
        float vel = (s.g + (avg - s.r) * 2.0) * 0.985;
        float h = (s.r + vel) * 0.997;
        vec2 d = vUv - drop.xy; d.x *= aspect;
        float l = length(d);
        if (l < radius) h += drop.z * (0.5 + 0.5 * cos(3.14159 * l / radius));
        gl_FragColor = vec4(clamp(h, -1., 1.), clamp(vel, -1., 1.), 0., 1.);
      }`
  });
  const simScene = new THREE.Scene(); simScene.add(new THREE.Mesh(quad, simMat));

  const viewMat = new THREE.ShaderMaterial({
    uniforms: { tRipple: { value: null }, texel: { value: new THREE.Vector2() }, time: { value: 0 }, aspect: { value: 1 }, scroll: { value: 0 } },
    vertexShader: vert,
    fragmentShader: `
      uniform sampler2D tRipple; uniform vec2 texel; uniform float time; uniform float aspect; uniform float scroll; varying vec2 vUv;
      float H(vec2 p){ return texture2D(tRipple, p).r; }
      float blob(vec2 p, vec2 c, float s){ vec2 d = p - c; return exp(-dot(d,d) * s); }
      float hash(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
      void main(){
        vec2 e = texel * 1.5;
        vec2 n = vec2(H(vUv - vec2(e.x,0.)) - H(vUv + vec2(e.x,0.)), H(vUv - vec2(0.,e.y)) - H(vUv + vec2(0.,e.y)));
        vec2 uv = vUv + n * 0.35;
        vec2 p = vec2(uv.x * aspect, uv.y);
        float t = time * 0.08;
        float sc = scroll * 0.9;
        vec3 col = vec3(0.045, 0.038, 0.042);
        col += vec3(1.0, 0.23, 0.19) * 0.34 * blob(p, vec2(aspect * (0.22 + 0.10 * sin(t * 1.3)), 0.22 + 0.08 * cos(t * 1.7) + sc), 3.2);
        col += vec3(0.48, 0.25, 0.89) * 0.30 * blob(p, vec2(aspect * (0.74 + 0.08 * cos(t)), 0.62 + 0.10 * sin(t * 1.1) - sc * .6), 2.6);
        col += vec3(1.0, 0.50, 0.27) * 0.30 * blob(p, vec2(aspect * (0.45 + 0.15 * sin(t * .7)), 0.95 + sc * .4), 4.0);
        col += vec3(1.0, 0.70, 0.40) * 0.08 * blob(p, vec2(aspect * (0.9 + 0.05 * sin(t)), 0.08), 6.0);
        float l = dot(n, normalize(vec2(-0.55, 0.85)));
        col += vec3(1.0, 0.62, 0.38) * clamp(l * 9.0, 0.0, 0.45);
        col -= vec3(0.04, 0.03, 0.03) * clamp(-l * 9.0, 0.0, 1.0);
        col += (hash(vUv * 517.0 + fract(time * 0.37) * 61.0) - 0.5) * 0.025;
        gl_FragColor = vec4(max(col, 0.0), 1.0);
      }`
  });
  const viewScene = new THREE.Scene(); viewScene.add(new THREE.Mesh(quad, viewMat));

  function step(u, v, s, r = 0.022) {
    simMat.uniforms.prev.value = rtA.texture;
    simMat.uniforms.texel.value.set(1 / SW, 1 / SH);
    simMat.uniforms.aspect.value = innerWidth / innerHeight;
    simMat.uniforms.drop.value.set(u, v, s);
    simMat.uniforms.radius.value = r;
    renderer.setRenderTarget(rtB); renderer.render(simScene, cam);
    [rtA, rtB] = [rtB, rtA];
  }
  let splash = null;
  window.__splash = (x, y, s = .6) => { splash = { u: x / innerWidth, v: 1 - y / innerHeight, s }; };
  addEventListener('pointerdown', e => {
    if (e.target.closest('a, button, input, textarea, select, label, iframe, [data-no-splash]')) return;
    splash = { u: e.clientX / innerWidth, v: 1 - e.clientY / innerHeight, s: .35 };
  });
  addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight, false); makeTargets(); });

  let last = null, drip = 0;
  return (dt, t) => {
    if (splash) { step(splash.u, splash.v, splash.s, .05); splash = null; }
    if (P.moved) {
      const u = P.x / innerWidth, v = 1 - P.y / innerHeight;
      const sp = Math.min(Math.hypot(P.vx, P.vy) / 40, 1);
      if (last) step((u + last.u) / 2, (v + last.v) / 2, .015 + sp * .05);
      step(u, v, .015 + sp * .05);
      last = { u, v };
    } else { step(-9, -9, 0); step(-9, -9, 0); last = null; }
    drip -= dt;
    if (drip < 0) { drip = 1.2 + Math.random() * 2; step(Math.random(), Math.random(), .04, .015); }
    renderer.setRenderTarget(null);
    viewMat.uniforms.tRipple.value = rtA.texture;
    viewMat.uniforms.texel.value.set(1 / SW, 1 / SH);
    viewMat.uniforms.time.value = t;
    viewMat.uniforms.aspect.value = innerWidth / innerHeight;
    viewMat.uniforms.scroll.value = scrollY / Math.max(document.documentElement.scrollHeight - innerHeight, 1);
    renderer.render(viewScene, cam);
  };
})();

/* ============ ink in the white sections (desktop only) ============ */
(() => {
  const secs0 = [...document.querySelectorAll('section.light')];
  if (reduce || !secs0.length || !matchMedia('(pointer: fine) and (min-width: 900px)').matches) return;
  const cv = document.createElement('canvas'); cv.id = 'inkLayer'; cv.setAttribute('aria-hidden', 'true');
  document.getElementById('liquid') ? document.getElementById('liquid').after(cv) : document.body.prepend(cv);
  const gl = cv.getContext('webgl2', { antialias: false, alpha: true, premultipliedAlpha: true });
  if (!gl) { cv.remove(); return; }
  const S = 4, N = 10, G = 8, WG = 16;   // sections drawn at once, trail points, field grid step, warp grid step (css px)

  const hs = (x, y) => { const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return v - Math.floor(v); };
  const nz = (x, y) => { const ix = Math.floor(x), iy = Math.floor(y); let fx = x - ix, fy = y - iy;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const a = hs(ix, iy), b = hs(ix + 1, iy), c = hs(ix, iy + 1), d = hs(ix + 1, iy + 1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy; };
  const fbm3 = (x, y) => { let v = 0, am = .5; for (let i = 0; i < 3; i++) { v += am * nz(x, y); const nx = 1.6 * x - 1.2 * y; y = 1.2 * x + 1.6 * y; x = nx; am *= .5; } return v; };

  const fs = `#version 300 es
  precision highp float;
  uniform vec2 uRes; uniform float uTime; uniform float uQ;
  uniform sampler2D uField; uniform vec4 uGrid; uniform float uStep; uniform float uAA; uniform int uHas;
  uniform vec4 uRect[${S}]; uniform int uCount;
  out vec4 o;
  float h(vec2 p){ vec3 p3 = fract(vec3(mod(p, 289.).xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
  float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
    return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
  const mat2 R = mat2(1.6, 1.2, -1.2, 1.6);
  float fbm(vec2 p){ float v = 0., a = .5; for (int i = 0; i < 4; i++){ v += a * n(p); p = R * p; a *= .5; } return v; }
  float fieldAt(vec2 c){
    if (uHas == 0) return 0.;
    vec2 g = (c - uGrid.xy) / uStep;
    if (g.x < 0. || g.y < 0. || g.x > uGrid.z - 1. || g.y > uGrid.w - 1.) return 0.;
    return texture(uField, (g + .5) / uGrid.zw).r;
  }
  vec3 smoke(vec2 uv, vec2 sc){
    float t = uTime * .05; uv *= 1.6;
    vec2 q = vec2(fbm(uv + vec2(0., t)), fbm(uv + vec2(5.2, 1.3) - t));
    vec2 r = vec2(fbm(uv + 4. * q + vec2(1.7, 9.2) + t * 1.4), fbm(uv + 4. * q + vec2(8.3, 2.8) - t * 1.1));
    float d = fbm(uv * 1.7 + 4.2 * r);
    float lit = smoothstep(.18, .72, d);
    float detail = fbm(uv * 6. + 2. * r + t * 2.);
    float hh = clamp(sc.x * .95 + sc.y * .3 - .18 + (fbm(uv * .5 + q * .5 + vec2(t * .5, -t * .3)) - .5) * 1.3, 0., 1.);
    vec3 c = mix(vec3(.30, .10, .62), vec3(1., .20, .17), smoothstep(0., .4, hh));
    c = mix(c, vec3(1., .45, .24), smoothstep(.38, .72, hh));
    c = mix(c, vec3(1., .74, .40), smoothstep(.78, 1., hh) * .9);
    c = mix(c, vec3(.55, .30, 1.), smoothstep(.62, .86, q.y) * .35);
    c *= .08 + 1.15 * lit * (.7 + .5 * detail);
    c += pow(lit, 3.) * .28 * mix(vec3(1., .88, .85), vec3(1., .92, .8), hh);
    return c; }
  void main(){
    vec2 p = gl_FragCoord.xy;
    bool inside = false;
    for (int i = 0; i < ${S}; i++){
      if (i >= uCount) break;
      vec4 r = uRect[i];
      if (p.x >= r.x && p.x <= r.z && p.y >= r.y && p.y <= r.w) inside = true;
    }
    if (!inside) { o = vec4(0.); return; }
    vec2 css = vec2(p.x, uRes.y - p.y) / uQ;
    float m  = uHas == 0 ? 0. : clamp((fieldAt(css) - 1.) / uAA + .5, 0., 1.);
    float sh = uHas == 0 ? 0. : clamp((fieldAt(css - vec2(16., 14.)) - 1.) / (uAA * 2.) + .5, 0., 1.);
    vec3 col = vec3(1.) - sh * .06;
    if (m > 0.) col = mix(col, smoke(p / uRes.y, p / uRes), m);
    o = vec4(col, 1.);
  }`;
  const vs = `#version 300 es
  in vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }`;
  const mk = (t, src) => { const x = gl.createShader(t); gl.shaderSource(x, src); gl.compileShader(x);
    if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
  const prog = gl.createProgram();
  try { gl.attachShader(prog, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, mk(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog)); }
  catch (e) { console.warn('ink layer off:', e.message); cv.remove(); return; }
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const aL = gl.getAttribLocation(prog, 'a'); gl.enableVertexAttribArray(aL); gl.vertexAttribPointer(aL, 2, gl.FLOAT, false, 0, 0);
  const U = k => gl.getUniformLocation(prog, k);
  const uRes = U('uRes'), uTime = U('uTime'), uQ = U('uQ'), uField = U('uField'), uGrid = U('uGrid'), uStep = U('uStep'),
        uAA = U('uAA'), uHas = U('uHas'), uRect = U('uRect'), uCount = U('uCount');
  const ftex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, ftex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.clearColor(0, 0, 0, 0);
  document.documentElement.classList.add('ink-on');

  /* --- which text turns white: headings, paragraphs and lists in a white section that aren't inside a card
         (anything with its own background or border box) --- */
  const isCard = el => { const cs = getComputedStyle(el);
    return (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent') || cs.backgroundImage !== 'none' || cs.boxShadow !== 'none'; };
  const TEXT = 'h1, h2, h3, h4, p, ul, ol, blockquote, .eyebrow, .crumbs, .qa-list, .faq-side';
  const picks = [];
  for (const sec of secs0) {
    for (const el of sec.querySelectorAll(TEXT)) {
      if (picks.some(p => p.contains(el))) continue;
      let card = false;
      for (let a = el; a && a !== sec; a = a.parentElement) if (a !== el && isCard(a)) { card = true; break; }
      if (card || el.closest('.btn, .pkg, .t-track, .t-card, iframe')) continue;
      if (!el.textContent.trim()) continue;
      picks.push(el);
    }
  }
  const STY = ['font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-transform', 'text-align', 'word-spacing',
               'white-space', 'display', 'gap', 'grid-template-columns', 'justify-content', 'align-items', 'flex-wrap', 'padding-left', 'padding-right',
               'padding-top', 'padding-bottom', 'list-style-type', 'text-indent', 'max-width'];
  const copyStyles = (src, c) => {   // the copy lives outside its section, so give it the original's computed type styles
    const a = [src, ...src.querySelectorAll('*')], b = [c, ...c.querySelectorAll('*')];
    a.forEach((s, i) => { const d = b[i]; if (!d) return; const cs = getComputedStyle(s);
      for (const k of STY) d.style.setProperty(k, cs.getPropertyValue(k));
      if (i) d.style.setProperty('margin', cs.getPropertyValue('margin')); });
  };
  const layer = document.createElement('div'); layer.id = 'inkText'; layer.className = 'light'; layer.setAttribute('aria-hidden', 'true');
  document.body.appendChild(layer);
  const items = picks.map(src => {
    const c = src.cloneNode(true);
    c.removeAttribute('id'); c.querySelectorAll('[id]').forEach(e => e.removeAttribute('id'));
    c.classList.remove('reveal', 'is-in'); c.classList.add('ink-clone');
    c.querySelectorAll('.reveal').forEach(e => e.classList.remove('reveal'));
    c.querySelectorAll('a, button').forEach(e => e.setAttribute('tabindex', '-1'));
    layer.appendChild(c);
    copyStyles(src, c);
    const so = [...src.querySelectorAll('.qa')], co = [...c.querySelectorAll('.qa')];
    so.forEach((q, i) => new MutationObserver(() => { co[i].className = q.className; }).observe(q, { attributes: true, attributeFilter: ['class'] }));
    return { src, c, w: 0, clipped: false };
  });
  addEventListener('resize', () => items.forEach(it => copyStyles(it.src, it.c)));
  document.fonts && document.fonts.ready.then(() => items.forEach(it => copyStyles(it.src, it.c)));

  let q = 1, qMax = 1, W = 0, H = 0;
  const setScale = v => { q = Math.max(.45, Math.min(qMax, v)); W = Math.floor(innerWidth * q); H = Math.floor(innerHeight * q); cv.width = W; cv.height = H; gl.viewport(0, 0, W, H); };
  const resize = () => { qMax = Math.min(devicePixelRatio || 1, 1, Math.sqrt(1.6e6 / (innerWidth * innerHeight))); setScale(qMax); };
  addEventListener('resize', resize); resize();

  const pts = Array.from({ length: N }, () => ({ x: P.x, y: P.y })), rad = new Float32Array(N);
  const rectA = new Float32Array(S * 4), px = new Uint8Array(4);
  let field = new Float32Array(0), warpX = new Float32Array(0), warpY = new Float32Array(0);
  let size = 0, gpu = 4, frameNo = 0, lastTune = 0, drew = false, layerOn = false;

  function trace(bx, by, gw, gh) {   // marching squares over the field grid -> closed loops (css px)
    const segs = [], pos = new Map(), adj = new Map();
    const val = (i, j) => field[j * gw + i] - 1;
    const H_ = (i, j) => (j * gw + i) * 2, V_ = (i, j) => (j * gw + i) * 2 + 1;
    const put = (id, x, y) => { if (!pos.has(id)) pos.set(id, [x, y]); };
    const seg = (a, b) => { const k = segs.length; segs.push([a, b]);
      (adj.get(a) || adj.set(a, []).get(a)).push(k); (adj.get(b) || adj.set(b, []).get(b)).push(k); };
    for (let j = 0; j < gh - 1; j++) for (let i = 0; i < gw - 1; i++) {
      const tl = val(i, j), tr = val(i + 1, j), br = val(i + 1, j + 1), bl = val(i, j + 1);
      const k = (tl > 0 ? 8 : 0) | (tr > 0 ? 4 : 0) | (br > 0 ? 2 : 0) | (bl > 0 ? 1 : 0);
      if (k === 0 || k === 15) continue;
      const x0 = bx + i * G, y0 = by + j * G;
      const T = H_(i, j), B = H_(i, j + 1), L = V_(i, j), R = V_(i + 1, j);
      put(T, x0 + G * tl / (tl - tr), y0); put(B, x0 + G * bl / (bl - br), y0 + G);
      put(L, x0, y0 + G * tl / (tl - bl)); put(R, x0 + G, y0 + G * tr / (tr - br));
      const ctr = (tl + tr + br + bl) > 0;
      switch (k) {
        case 1: seg(L, B); break;  case 2: seg(B, R); break;  case 3: seg(L, R); break;  case 4: seg(T, R); break;
        case 5: if (ctr) { seg(T, L); seg(B, R); } else { seg(T, R); seg(L, B); } break;
        case 6: seg(T, B); break;  case 7: seg(T, L); break;  case 8: seg(T, L); break;  case 9: seg(T, B); break;
        case 10: if (ctr) { seg(T, R); seg(L, B); } else { seg(T, L); seg(B, R); } break;
        case 11: seg(T, R); break; case 12: seg(L, R); break; case 13: seg(B, R); break; case 14: seg(L, B); break;
      }
    }
    const used = new Uint8Array(segs.length), loops = [];
    for (let s0 = 0; s0 < segs.length; s0++) {
      if (used[s0]) continue;
      const loop = []; let sIdx = s0, from = segs[s0][0];
      while (sIdx !== undefined && !used[sIdx]) {
        used[sIdx] = 1; loop.push(pos.get(from));
        const [a, b] = segs[sIdx]; const to = a === from ? b : a;
        from = to; sIdx = (adj.get(to) || []).find(k => !used[k]);
      }
      if (loop.length > 2) loops.push(loop);
    }
    return loops;
  }
  const pathOf = (loops, ox, oy) => loops.map(l => 'M' + l.map(([x, y]) => (x - ox).toFixed(1) + ' ' + (y - oy).toFixed(1)).join('L') + 'Z').join('');

  function draw(now) {
    requestAnimationFrame(draw);
    if (document.hidden) return;
    const t = now / 1000;
    let count = 0, over = false;
    for (const sec of secs0) {
      if (count >= S) break;
      const r = sec.getBoundingClientRect();
      if (r.bottom <= 0 || r.top >= innerHeight) continue;
      if (P.active && P.x >= r.left && P.x <= r.right && P.y >= r.top && P.y <= r.bottom) over = true;
      rectA.set([r.left * q, H - r.bottom * q, r.right * q, H - r.top * q], count * 4);
      count++;
    }
    if (!count) { if (drew) { gl.clear(gl.COLOR_BUFFER_BIT); drew = false; } hideText(); return; }
    drew = true;

    size += ((over ? 1 : 0) - size) * .08;
    pts[0].x += (P.x - pts[0].x) * .16; pts[0].y += (P.y - pts[0].y) * .16;
    for (let i = 1; i < N; i++) { pts[i].x += (pts[i - 1].x - pts[i].x) * .32; pts[i].y += (pts[i - 1].y - pts[i].y) * .32; }
    const base = Math.max(120, Math.min(200, Math.min(innerWidth, innerHeight) * .17)) * size;
    for (let i = 0; i < N; i++) rad[i] = base * (1 - (i / N) * .7);

    let has = 0, loops = null, bx = 0, by = 0, gw = 0, gh = 0;
    if (base > 6) {
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (let i = 0; i < N; i++) { const e = rad[i] * 2.1; x0 = Math.min(x0, pts[i].x - e); y0 = Math.min(y0, pts[i].y - e); x1 = Math.max(x1, pts[i].x + e); y1 = Math.max(y1, pts[i].y + e); }
      const M = 135; bx = Math.floor((x0 - M) / WG) * WG; by = Math.floor((y0 - M) / WG) * WG;
      const ex = Math.ceil((x1 + M) / WG) * WG, ey = Math.ceil((y1 + M) / WG) * WG;
      gw = (ex - bx) / G + 1; gh = (ey - by) / G + 1;
      const ww = (ex - bx) / WG + 1, wh = (ey - by) / WG + 1;
      if (warpX.length < ww * wh) { warpX = new Float32Array(ww * wh); warpY = new Float32Array(ww * wh); }
      if (field.length < gw * gh) field = new Float32Array(gw * gh);
      for (let j = 0; j < wh; j++) for (let i = 0; i < ww; i++) {
        const x = bx + i * WG, y = by + j * WG, k = j * ww + i;
        warpX[k] = (fbm3(x * .0028 + t * .09, y * .0028 + t * .09) - .5) * 200 + (nz(x * .011 + 3.1 + t * .2, y * .011 + 3.1 + t * .2) - .5) * 40;
        warpY[k] = (fbm3(x * .0028 + 7.3 - t * .08, y * .0028 + 7.3 - t * .08) - .5) * 200 + (nz(x * .011 + 9.4 - t * .18, y * .011 + 9.4 - t * .18) - .5) * 40;
      }
      const sub = WG / G;
      for (let j = 0; j < gh; j++) {
        const wj = Math.min(Math.floor(j / sub), wh - 2), fy = j / sub - wj;
        for (let i = 0; i < gw; i++) {
          const wi = Math.min(Math.floor(i / sub), ww - 2), fx = i / sub - wi, k = wj * ww + wi;
          const dx = (warpX[k] * (1 - fx) + warpX[k + 1] * fx) * (1 - fy) + (warpX[k + ww] * (1 - fx) + warpX[k + ww + 1] * fx) * fy;
          const dy = (warpY[k] * (1 - fx) + warpY[k + 1] * fx) * (1 - fy) + (warpY[k + ww] * (1 - fx) + warpY[k + ww + 1] * fx) * fy;
          const x = bx + i * G + dx, y = by + j * G + dy;
          let f = 0;
          for (let n = 0; n < N; n++) { const ax = x - pts[n].x, ay = y - pts[n].y; f += rad[n] * rad[n] / (ax * ax + ay * ay + 1); }
          field[j * gw + i] = f * .26;
        }
      }
      for (let i = 0; i < gw; i++) { field[i] = 0; field[(gh - 1) * gw + i] = 0; }
      for (let j = 0; j < gh; j++) { field[j * gw] = 0; field[j * gw + gw - 1] = 0; }
      gl.bindTexture(gl.TEXTURE_2D, ftex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, gw, gh, 0, gl.RED, gl.FLOAT, field.subarray(0, gw * gh));
      has = 1;
      loops = trace(bx, by, gw, gh);
    }

    gl.uniform2f(uRes, W, H); gl.uniform1f(uTime, t); gl.uniform1f(uQ, q);
    gl.uniform4f(uGrid, bx, by, gw, gh); gl.uniform1f(uStep, G); gl.uniform1i(uHas, has);
    gl.uniform1f(uAA, 3 / Math.max(rad[0] * q, 30));   // a tiny radius made uAA huge and tinted the whole section
    gl.uniform4fv(uRect, rectA); gl.uniform1i(uCount, count);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, ftex); gl.uniform1i(uField, 0);
    const timed = ++frameNo % 20 === 0, t0 = timed ? performance.now() : 0;
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (timed) {
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); gpu += (performance.now() - t0 - gpu) * .35;
      if (now - lastTune > 1200) {
        if (gpu > 9 && q > .46) { setScale(q * .85); lastTune = now; }
        else if (gpu < 4 && q < qMax) { setScale(q * 1.08); lastTune = now; }
      }
    }

    if (!loops || !loops.length) { hideText(); return; }
    layer.style.clipPath = `path(evenodd, '${pathOf(loops, 0, 0)}')`; layerOn = true;
    const gx1 = bx + (gw - 1) * G, gy1 = by + (gh - 1) * G;
    for (const it of items) {
      const r = it.src.getBoundingClientRect();
      const hit = r.right > bx && r.left < gx1 && r.bottom > by && r.top < gy1 && r.bottom > 0 && r.top < innerHeight
                  && !it.src.closest('.reveal:not(.is-in)');
      if (!hit) { if (it.clipped) { it.src.style.clipPath = ''; it.c.style.visibility = 'hidden'; it.clipped = false; } continue; }
      if (Math.abs(it.w - r.width) > .5) { it.c.style.width = r.width + 'px'; it.w = r.width; }
      it.c.style.transform = `translate3d(${r.left}px, ${r.top}px, 0)`;
      it.c.style.visibility = 'visible';
      it.src.style.clipPath = `path(evenodd, 'M-9999 -9999H9999V9999H-9999Z${pathOf(loops, r.left, r.top)}')`;
      it.clipped = true;
    }
  }
  function hideText() {
    if (layerOn) { layer.style.clipPath = ''; layerOn = false; }
    for (const it of items) if (it.clipped) { it.src.style.clipPath = ''; it.c.style.visibility = 'hidden'; it.clipped = false; }
  }
  requestAnimationFrame(draw);
})();

/* ---------- one loop for the liquid ---------- */
let lastT = performance.now();
(function loop(now) {
  const dt = Math.min((now - lastT) / 1000, .05); lastT = now;
  P.vx = P.x - P.px; P.vy = P.y - P.py; P.px = P.x; P.py = P.y;
  if (!document.hidden) liquidTick(dt, now / 1000);
  P.moved = false;
  requestAnimationFrame(loop);
})(lastT);
