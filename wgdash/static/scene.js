"use strict";
/* Mappa 3D della Panoramica: l'Italia (rilievo e foto satellitare veri) o il mondo, con il server VPN fisso alla sua sede.
   Il terreno è WebGL, senza librerie, e si ridisegna solo quando la vista cambia; dispositivi e cavi stanno in un SVG sopra. */

/* ---------- in comune con l'Orbita: oggetto acceso/spento (il cavo sta in common.js) ---------- */
/* due immagini sovrapposte: quando il dispositivo cade lo schermo si spegne piano, quando torna si accende */
function makeObject(p, was) {
  const link = svgEl("a", { href: "/host.html?id=" + encodeURIComponent(p.id), class: "orb " + (was || p.status) });
  const off = svgEl("image", { class: "o-off" }), on = svgEl("image", { class: "o-on" });
  link.append(off, on);
  let kind = "";
  return { link,
    show(q) {
      const k = peerKind(q);
      if (k !== kind) { kind = k; on.setAttribute("href", imageOf(k, true)); off.setAttribute("href", imageOf(k, false)); }
      const c = "orb " + q.status;
      if (link.getAttribute("class") !== c) link.setAttribute("class", c);
    },
    place(x, y, size) { for (const e of [off, on]) { e.setAttribute("x", (x - size / 2).toFixed(1)); e.setAttribute("y", (y - size * .78).toFixed(1)); e.setAttribute("width", size.toFixed(1)); e.setAttribute("height", size.toFixed(1)); } } };
}
function orbLabel(p, sub) { return p.name + ", " + sub + ", download " + fmtBps(p.down_bps) + ", upload " + fmtBps(p.up_bps); }

/* ---------- matrici (colonne, come le vuole WebGL) ---------- */
const V = {
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  norm: (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); },
};
function viewProj(eye, target, fov, aspect, near, far) {
  const f = V.norm(V.sub(target, eye)), s = V.norm(V.cross(f, [0, 0, 1])), u = V.cross(s, f), t = 1 / Math.tan(fov / 2);
  const a = t / aspect, c = (far + near) / (near - far), d = 2 * far * near / (near - far);
  const e = [-V.dot(s, eye), -V.dot(u, eye), V.dot(f, eye)];
  return [a * s[0], t * u[0], -c * f[0], f[0], a * s[1], t * u[1], -c * f[1], f[1], a * s[2], t * u[2], -c * f[2], f[2], a * e[0], t * e[1], c * e[2] + d, -e[2]];
}

const RAD = Math.PI / 180;
/* riquadro e rilievo usati per preparare le immagini: devono restare uguali a quelli di packaging/grafica */
const ITA = { lon0: 6, lon1: 19.5, lat0: 35.2, lat1: 47.8, ratio: 2051 / 2560, hmax: 4381.2, k: 9 / (12.6 * 111000) };
const EUR = { lon0: -11, lon1: 37, lat0: 27.5, lat1: 56.5, hmax: 4024.7 };        // il resto d'Europa e il Mediterraneo, meno dettagliati, fino ai bordi
const FOV = 32 * RAD;

const SHADERS = {
  italy: [`attribute vec3 p; attribute vec2 t; uniform mat4 m; varying vec2 v; varying float w; void main(){ v=t; gl_Position=m*vec4(p,1.); w=gl_Position.w; }`,
    `precision highp float; varying vec2 v; varying float w; uniform sampler2D a; uniform sampler2D b; uniform vec4 fit; uniform float far;
     void main(){ vec2 i=(v-fit.xy)*fit.zw, e=min(i,1.-i); float k=smoothstep(.025,.12,min(e.x*.8,e.y));
       vec3 c=texture2D(b,v).rgb; if(k>0.) c=mix(c,texture2D(a,i).rgb,k); c=pow(c,vec3(.80))*1.10;
       vec2 o=min(v,1.-v); float h=max(smoothstep(far,far*1.9,w)*.8,1.-smoothstep(0.,.05,min(o.x,o.y))); gl_FragColor=vec4(mix(c,vec3(.56,.66,.71),h),1.); }`],
  globe: [`attribute vec3 p; attribute vec2 t; uniform mat4 m; varying vec2 v; varying vec3 n; void main(){ v=t; n=p; gl_Position=m*vec4(p,1.); }`,
    `precision highp float; varying vec2 v; varying vec3 n; uniform sampler2D a; uniform sampler2D b; uniform vec3 sun; uniform vec3 eye;
     void main(){ vec3 N=normalize(n), E=normalize(eye-n); float l=dot(N,sun), day=smoothstep(-.12,.28,l);
       vec3 c=pow(texture2D(a,v).rgb,vec3(.68)); float sea=smoothstep(.02,.14,c.b-c.r);
       float sp=pow(max(dot(reflect(-sun,N),E),0.),38.)*sea*day;
       vec3 k=c*(.66+.82*max(l,0.)*day)+vec3(1.,.93,.8)*sp*.42; vec3 q=texture2D(b,v).rgb; k+=vec3(1.,.8,.5)*pow(q,vec3(1.5))*1.7*(1.-day);
       float r=pow(1.-max(dot(N,E),0.),3.2); k+=vec3(.28,.55,1.)*r*(.25+.75*day)*.85; gl_FragColor=vec4(k,1.); }`],
  halo: [`attribute vec3 p; attribute vec2 t; uniform mat4 m; varying vec2 v; void main(){ v=t; gl_Position=m*vec4(p,1.); }`,
    `precision highp float; varying vec2 v; void main(){ float d=length(v); float g=pow(clamp((1.22-d)/.22,0.,1.),3.)*.55*step(.9,d); gl_FragColor=vec4(vec3(.3,.58,1.)*g,g*.5); }`],
};

function Scene3D(box, moreText, onFail) {
  const canvas = el("canvas", "scene-gl"), svg = svgEl("svg", { class: "scene-svg", role: "group" });
  canvas.setAttribute("aria-hidden", "true");
  box.append(canvas, svg);
  const defs = svgEl("defs", {}), blur = svgEl("filter", { id: "wireBlur", x: "-20%", y: "-20%", width: "140%", height: "140%" });
  blur.append(svgEl("feGaussianBlur", { stdDeviation: "3" })); defs.append(blur);
  const gRadar = svgEl("g", { class: "radar" }), gWire = svgEl("g", {}), gPin = svgEl("g", {}), gObj = svgEl("g", {}), gCap = svgEl("g", {});
  gRadar.append(...[0, 1, 2].map((i) => svgEl("circle", { r: 100, class: "rd" + i })));
  svg.append(defs, gRadar, gPin, gWire, gObj, gCap);
  const srvImg = svgEl("image", { href: imageOf("server"), class: "srv" }), srvT = svgEl("text", { class: "orb-name", "text-anchor": "middle" }), srvS = svgEl("text", { class: "orb-sub", "text-anchor": "middle" }), srvCap = svgEl("g", { class: "orb-cap" });
  srvCap.append(srvT, srvS); srvS.textContent = "server VPN";

  let gl = null, res = {}, W = 0, H = 0, M = null, eye = [0, 0, 1], raf = 0, wanted = "auto", mode = "", last = null, layoutSig = "", heights = null, alive = true, started = false;
  const cam = { italy: null, world: null }, nodes = new Map(), calm = matchMedia("(prefers-reduced-motion: reduce)");
  let home = { lat: 41.9028, lon: 12.4964, name: "Roma" };

  /* ---------- WebGL ---------- */
  function program(name) {
    const p = gl.createProgram();
    SHADERS[name].forEach((src, i) => { const s = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); });
    gl.bindAttribLocation(p, 0, "p"); gl.bindAttribLocation(p, 1, "t"); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error("shader " + name);
    return p;
  }
  function mesh(data, index) {
    const b = gl.createBuffer(), i = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, i); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
    return { b, i, n: index.length };
  }
  /* griglia sulle coordinate us × vs della foto; fn(u, v, dati, posto) scrive la posizione del punto */
  function gridMesh(us, vs, fn) {
    const nx = us.length, ny = vs.length, d = new Float32Array(nx * ny * 5), ix = new Uint32Array((nx - 1) * (ny - 1) * 6); let k = 0, q = 0;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { fn(us[i], vs[j], d, k); d[k + 3] = us[i]; d[k + 4] = vs[j]; k += 5; }
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i, b = a + nx; ix[q++] = a; ix[q++] = b; ix[q++] = a + 1; ix[q++] = a + 1; ix[q++] = b; ix[q++] = b + 1; }
    return mesh(d, ix);
  }
  const even = (n, a, b) => Array.from({ length: n + 1 }, (_, i) => a + (b - a) * i / n);
  /* la foto si decomprime fuori dal filo principale: la pagina resta pronta ai comandi */
  async function loadImage(src) { const r = await fetch(src); if (!r.ok) throw new Error(src); return createImageBitmap(await r.blob()); }
  function relief(img, hmax) {
    const c = el("canvas"), w = c.width = img.width, h = c.height = img.height, x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, w, h).data, v = new Float32Array(w * h); for (let i = 0; i < v.length; i++) v[i] = (d[i * 4] / 255) ** 2 * hmax;
    return { w, h, v };
  }
  function texture(img, wrap) {
    const t = gl.createTexture(), max = gl.getParameter(gl.MAX_TEXTURE_SIZE); let src = img;
    if (Math.max(img.width, img.height) > max) { const c = el("canvas"), f = max / Math.max(img.width, img.height); c.width = img.width * f; c.height = img.height * f; c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); src = c; }
    gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap ? gl.REPEAT : gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const an = gl.getExtension("EXT_texture_filter_anisotropic");
    if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(an.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    return t;
  }
  function openGl() {
    gl = canvas.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: "low-power" });
    if (!gl) return false;
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    res = {}; return true;
  }
  /* le immagini di Italia e mondo si scaricano solo quando servono davvero */
  async function need(m) {
    if (res[m]) return res[m].ready;
    const r = res[m] = { ok: false }, mine = gl;
    r.ready = (async () => {
      if (m === "italy") {
        const [a, h, b, g] = await Promise.all(["italia", "italia-rilievo", "europa", "europa-rilievo"].map((n) => loadImage("/img/" + n + ".webp" + IMG_V)));
        if (gl !== mine || gl.isContextLost()) return;
        if (!heights) heights = { it: relief(h, ITA.hmax), eu: relief(g, EUR.hmax) };
        r.prog = program("italy"); r.tex = [texture(a), texture(b)];
        // maglia fitta sull'Italia, larga intorno
        const U = (l) => (l - EUR.lon0) / (EUR.lon1 - EUR.lon0), Y = (l) => (EUR.lat1 - l) / (EUR.lat1 - EUR.lat0), u0 = U(ITA.lon0), u1 = U(ITA.lon1), v0 = Y(ITA.lat1), v1 = Y(ITA.lat0);
        r.fit = [u0, v0, 1 / (u1 - u0), 1 / (v1 - v0)];
        r.mesh = gridMesh([...even(90, 0, u0), ...even(270, u0, u1).slice(1), ...even(90, u1, 1).slice(1)], [...even(70, 0, v0), ...even(337, v0, v1).slice(1), ...even(50, v1, 1).slice(1)], (u, v, d, k) => {
          const p = (u - u0) * r.fit[2], q = (v - v0) * r.fit[3]; d[k] = (p - .5) * ITA.ratio; d[k + 1] = .5 - q; d[k + 2] = groundZ(p, q);
        });
      } else {
        const [a, b] = await Promise.all([loadImage("/img/mondo.webp" + IMG_V), loadImage("/img/mondo-notte.webp" + IMG_V)]);
        if (gl !== mine || gl.isContextLost()) return;
        r.prog = program("globe"); r.tex = [texture(a, true), texture(b, true)];
        r.mesh = gridMesh(even(128, 0, 1), even(64, 0, 1), (u, v, d, k) => d.set(sph(u * 360 - 180, 90 - v * 180, 1), k));
        r.halo = program("halo");
      }
      r.ok = true; paint();
    })();
    r.ready.catch(() => { if (gl === mine && !gl.isContextLost()) fail(); });
    return r.ready;
  }
  function fail() { if (!alive) return; alive = false; onFail(); }
  canvas.addEventListener("webglcontextlost", (ev) => { ev.preventDefault(); });
  canvas.addEventListener("webglcontextrestored", () => { if (openGl()) { need(mode || "italy"); paint(); } });

  /* ---------- geografia ---------- */
  function sample(t, u, v) {
    const w = t.w, h = t.v, x = Math.max(0, Math.min(w - 1.001, u * w - .5)), y = Math.max(0, Math.min(t.h - 1.001, v * t.h - .5)), i = x | 0, j = y | 0, a = x - i, b = y - j, k = j * w + i;
    return (h[k] * (1 - a) + h[k + 1] * a) * (1 - b) + (h[k + w] * (1 - a) + h[k + w + 1] * a) * b;
  }
  /* quota del terreno; u e v sono quelle della foto d'Italia e fuori da 0..1 si legge il rilievo europeo */
  function groundZ(u, v) {
    if (!heights) return 0;
    const e = Math.min(u, 1 - u, v, 1 - v), k = Math.max(0, Math.min(1, (e - .025) / .095));
    const out = k < 1 ? sample(heights.eu, (ITA.lon0 + u * (ITA.lon1 - ITA.lon0) - EUR.lon0) / (EUR.lon1 - EUR.lon0), (EUR.lat1 - ITA.lat1 + v * (ITA.lat1 - ITA.lat0)) / (EUR.lat1 - EUR.lat0)) : 0;
    return (k > 0 ? sample(heights.it, u, v) * k + out * (1 - k) : out) * ITA.k;
  }
  const sph = (lon, lat, r) => [r * Math.cos(lat * RAD) * Math.cos(lon * RAD), r * Math.cos(lat * RAD) * Math.sin(lon * RAD), r * Math.sin(lat * RAD)];
  const uvOf = (g) => [(g.lon - ITA.lon0) / (ITA.lon1 - ITA.lon0), (ITA.lat1 - g.lat) / (ITA.lat1 - ITA.lat0)];
  const inItaly = (g) => { const [u, v] = uvOf(g); return u > .03 && u < .97 && v > .03 && v < .97; };
  function ground(g, up) {
    if (mode === "world") return sph(g.lon, g.lat, 1 + (up || 0));
    const [u, v] = uvOf(g); return [(u - .5) * ITA.ratio, .5 - v, groundZ(u, v) + (up || 0)];
  }
  /* da punto 3D a pixel; [x, y, visibile] */
  function px(P) {
    const x = M[0] * P[0] + M[4] * P[1] + M[8] * P[2] + M[12], y = M[1] * P[0] + M[5] * P[1] + M[9] * P[2] + M[13], w = M[3] * P[0] + M[7] * P[1] + M[11] * P[2] + M[15];
    return [(x / w * .5 + .5) * W, (.5 - y / w * .5) * H, mode !== "world" || V.dot(P, eye) > 1];
  }
  /* punti dell'arco fra dispositivo e server, e la loro ombra a terra */
  function arc(g) {
    const n = 26, hi = [], lo = [];
    if (mode === "world") {
      const A = sph(g.lon, g.lat, 1), B = sph(home.lon, home.lat, 1), om = Math.acos(Math.max(-1, Math.min(1, V.dot(A, B)))), so = Math.sin(om);
      for (let i = 0; i <= n; i++) {
        const t = i / n, a = om < 1e-4 ? 1 - t : Math.sin((1 - t) * om) / so, b = om < 1e-4 ? t : Math.sin(t * om) / so, r = 1 + Math.sin(Math.PI * t) * om * .2;
        const P = [A[0] * a + B[0] * b, A[1] * a + B[1] * b, A[2] * a + B[2] * b]; lo.push(P); hi.push(P.map((v) => v * r));
      }
    } else {
      const A = ground(g), B = ground(home), len = Math.hypot(A[0] - B[0], A[1] - B[1]);
      for (let i = 0; i <= n; i++) {
        const t = i / n, x = A[0] + (B[0] - A[0]) * t, y = A[1] + (B[1] - A[1]) * t, z = groundZ(x / ITA.ratio + .5, .5 - y);
        lo.push([x, y, z]); hi.push([x, y, Math.max(z, A[2] + (B[2] - A[2]) * t + Math.sin(Math.PI * t) * len * .34)]);
      }
    }
    return [hi, lo];
  }

  /* ---------- telecamera ---------- */
  function defaults(m) {
    const a = W / H;
    if (m === "italy") return { x: a < .9 ? -.03 : .0, y: a < .9 ? -.02 : -.025, yaw: -9 * RAD, pitch: (a < .9 ? 60 : 54) * RAD, d: a < .9 ? Math.min(2.7, 1.45 / a) : 1.24 };
    // mondo: si guarda il punto di mezzo fra il server e chi è all'estero
    const P = [sph(home.lon, home.lat, 1)]; for (const n of nodes.values()) if (n.abroad) P.push(sph(n.geo.lon, n.geo.lat, 1));
    if (P.length > 2) P.push(...Array(P.length - 2).fill(P[0]));
    let c = V.norm([0, 1, 2].map((i) => P.reduce((s, p) => s + p[i], 0))); if (!P.length || !isFinite(c[0])) c = P[0];
    const wide = Math.max(...P.map((p) => Math.acos(Math.max(-1, Math.min(1, V.dot(p, c))))));
    return { lon: Math.atan2(c[1], c[0]) / RAD, lat: Math.max(-50, Math.min(55, Math.asin(c[2]) / RAD * .82)), d: Math.max(2.7, Math.min(5.2, (2.6 + wide * 1.1) * Math.max(1, 1.2 / a))) };
  }
  function aim() {
    const c = cam[mode], a = W / H;
    if (mode === "italy") { const t = [c.x, c.y, 0], cp = Math.cos(c.pitch); eye = [t[0] + c.d * Math.sin(c.yaw) * cp, t[1] - c.d * Math.cos(c.yaw) * cp, c.d * Math.sin(c.pitch)]; M = viewProj(eye, t, FOV, a, .05, 10); }
    else { eye = sph(c.lon, c.lat, c.d); M = viewProj(eye, [0, 0, 0], FOV, a, .1, 20); }
  }
  function limit() {
    const c = cam[mode];
    if (mode === "italy") { c.yaw = Math.max(-.6, Math.min(.6, c.yaw)); c.d = Math.max(.4, Math.min(Math.max(1.6, defaults("italy").d * 1.1), c.d)); c.pitch = Math.max((c.d > 1.3 ? 46 : 38) * RAD, Math.min(86 * RAD, c.pitch)); }
    else { c.lat = Math.max(-80, Math.min(80, c.lat)); c.d = Math.max(1.45, Math.min(5.5, c.d)); }
  }
  let fly = null;
  const arrived = new Set();          // viste con le immagini già scaricate: prima di allora la telecamera aspetta
  function flyTo(to, ms) {
    if (calm.matches || !ms) { cam[mode] = to; fly = null; return paint(); }
    const from = Object.assign({}, cam[mode]);
    if (mode === "world") to = Object.assign({}, to, { lon: from.lon + ((to.lon - from.lon + 540) % 360 + 360) % 360 - 180 });
    fly = { from, to, t0: performance.now(), ms }; paint();
  }

  /* ---------- disegno ---------- */
  function bind(m) {
    gl.bindBuffer(gl.ARRAY_BUFFER, m.b); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.i);
    gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
  }
  /* dove si trova il sole adesso: la parte di mondo in ombra è quella vera */
  function sunDir() {
    const d = new Date(), day = (Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5;
    return sph(-(d.getUTCHours() + d.getUTCMinutes() / 60 - 12) * 15, -23.44 * Math.cos(2 * Math.PI * (day + 10) / 365.24), 1);
  }
  function draw() {
    raf = 0;
    if (!W || !mode || box.offsetParent === null) return;
    if (fly) {
      const t = Math.min(1, (performance.now() - fly.t0) / fly.ms), e = 1 - (1 - t) ** 3, c = {};
      for (const k in fly.to) c[k] = fly.from[k] + (fly.to[k] - fly.from[k]) * e;
      cam[mode] = c; if (t >= 1) fly = null; else paint();
    }
    aim();
    const r = res[mode];
    if (gl && !gl.isContextLost()) {
      gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (r && r.ok) {
        const u = (n) => gl.getUniformLocation(r.prog, n);
        if (mode === "world") drawHalo(r);
        gl.useProgram(r.prog); gl.uniformMatrix4fv(u("m"), false, M);
        r.tex.forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(u(i ? "b" : "a"), i); });
        if (mode === "italy") { gl.uniform4fv(u("fit"), r.fit); gl.uniform1f(u("far"), Math.max(2, cam.italy.d * 1.5)); }
        if (mode === "world") { gl.uniform3fv(u("sun"), sunDir()); gl.uniform3fv(u("eye"), eye); }
        bind(r.mesh); gl.drawElements(gl.TRIANGLES, r.mesh.n, gl.UNSIGNED_INT, 0);
        box.classList.add("ready");
      }
    }
    overlay();
  }
  function drawHalo(r) {
    const f = V.norm(eye), s = V.norm(V.cross([0, 0, 1], f)), u = V.cross(f, s), d = Math.hypot(...eye), k = d / Math.sqrt(d * d - 1), z = 1.25, q = [];
    for (const [x, y] of [[-z, -z], [z, -z], [-z, z], [z, z]]) q.push(s[0] * x * k + u[0] * y * k, s[1] * x * k + u[1] * y * k, s[2] * x * k + u[2] * y * k, x, y);
    if (r.hm) { gl.deleteBuffer(r.hm.b); gl.deleteBuffer(r.hm.i); }
    r.hm = mesh(new Float32Array(q), new Uint32Array([0, 1, 2, 2, 1, 3]));
    gl.useProgram(r.halo); gl.uniformMatrix4fv(gl.getUniformLocation(r.halo, "m"), false, M); bind(r.hm);
    gl.disable(gl.DEPTH_TEST); gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_INT, 0); gl.enable(gl.DEPTH_TEST);
  }
  function paint() { if (!raf && alive) raf = requestAnimationFrame(draw); }

  /* ---------- dispositivi ---------- */
  const small = () => W < 640;
  const srvSize = () => (small() ? 78 : Math.min(150, W * .1, H * .2));
  const objSize = () => (small() ? 58 : Math.min(112, W * .074, H * .15)) * (nodes.size > 9 ? .84 : 1);
  const pathOf = (pts) => pts.length ? "M" + pts.map((p) => p[0].toFixed(1) + " " + p[1].toFixed(1)).join("L") : "";

  /* Chi è nella stessa città finirebbe uno sull'altro: gli oggetti si allargano intorno al punto vero, il cavo resta attaccato. */
  function arrange() {
    const c = cam[mode]; cam[mode] = fly ? fly.to : c; aim();
    const [hx, hy] = px(ground(home)), S = objSize(), ss = srvSize(), list = [...nodes.values()].filter((n) => n.shown), wx = Math.max(S, small() ? Math.min(13, Math.max(8, ...list.map((n) => n.name.length))) * 7.6 + 6 : Math.min(168, Math.max(12, ...list.map((n) => n.name.length)) * 8.2 + 12)), wy = S * .78 + (small() ? 34 : 42);
    list.sort((a, b) => (a.id < b.id ? -1 : 1));
    list.forEach((n, i) => {
      const [ax, ay] = px(ground(n.geo)); n.ax = ax; n.ay = ay;
      let dx = ax - hx, dy = ay - hy; const l = Math.hypot(dx, dy), a = i * 2.39996 + .6;
      if (l < 70) { dx = Math.cos(a); dy = Math.sin(a); n.x = ax + dx * ss * .9; n.y = ay + dy * ss * .7; } else { n.x = ax + Math.cos(a) * 3; n.y = ay + Math.sin(a) * 3; }
    });
    const push = (A, bx, by, w, h, f) => {
      const dx = A.x - bx, dy = A.y - by, ox = w - Math.abs(dx), oy = h - Math.abs(dy);
      if (ox <= 0 || oy <= 0) return false;
      if (ox < oy) A.x += (dx < 0 ? -1 : 1) * ox * f; else A.y += (dy < 0 ? -1 : 1) * oy * f;
      return true;
    };
    for (let k = 0; k < 260; k++) {
      const pull = k < 170 ? .03 : 0;
      for (const n of list) { n.x += (n.ax - n.x) * pull; n.y += (n.ay - n.y) * pull; }
      for (let i = 0; i < list.length; i++) {
        push(list[i], hx, hy - ss * .1, (wx + ss) / 2 + 2, ss * .5 + wy * .6, .6);
        for (let j = i + 1; j < list.length; j++) { const A = list[i], B = list[j], x = A.x, y = A.y; if (push(A, B.x, B.y, wx, wy, .5)) { B.x -= A.x - x; B.y -= A.y - y; } }
      }
      for (const n of list) { n.x = Math.max(wx / 2 + (small() ? 14 : 4), Math.min(W - wx / 2 - (small() ? 14 : 4), n.x)); n.y = Math.max(S * .78 + 6 + topPad(), Math.min(H - S * .22 - 42, n.y)); }
    }
    for (const n of list) { n.ox = n.x - n.ax; n.oy = n.y - n.ay; }
    cam[mode] = c; aim();
  }
  const topPad = () => (document.body.classList.contains("wall") ? 84 : 46);

  function overlay() {
    const S = objSize(), ss = srvSize(), [hx, hy, hv] = px(ground(home));
    srvImg.setAttribute("x", hx - ss / 2); srvImg.setAttribute("y", hy - ss * .8); srvImg.setAttribute("width", ss); srvImg.setAttribute("height", ss);
    srvT.setAttribute("x", hx); srvS.setAttribute("x", hx); srvT.setAttribute("y", hy + ss * .27 + 2); srvS.setAttribute("y", hy + ss * .27 + (small() ? 16 : 19));
    const flat = mode === "world" ? .5 : Math.sin(cam.italy.pitch), rk = ss / 100;
    gRadar.setAttribute("transform", "translate(" + hx.toFixed(1) + " " + hy.toFixed(1) + ") scale(" + rk.toFixed(3) + " " + (rk * flat).toFixed(3) + ")"); gRadar.style.display = hv ? "" : "none";
    srvImg.style.visibility = srvCap.style.visibility = hv ? "" : "hidden";
    const order = [{ y: hy, e: srvImg }];
    for (const n of nodes.values()) {
      const [ax, ay, av] = n.shown ? px(ground(n.geo)) : [0, 0, false], vis = n.shown && av;
      n.obj.link.style.display = n.cap.style.display = vis ? "" : "none"; n.pin.style.display = vis ? "" : "none";
      n.wire.g.style.display = vis && hv ? "" : "none";
      if (!vis) continue;
      const x = ax + n.ox, y = ay + n.oy;
      n.obj.place(x, y, S); order.push({ y, e: n.obj.link });
      n.t1.setAttribute("x", x); n.t2.setAttribute("x", x); n.t1.setAttribute("y", y + S * .22 + 6); n.t2.setAttribute("y", y + S * .22 + (small() ? 20 : 23));
      n.pin.setAttribute("transform", "translate(" + ax.toFixed(1) + " " + ay.toFixed(1) + ")" + (n.geo.src === "gps" ? "" : " scale(1 " + flat.toFixed(3) + ")"));
      if (hv) {
        const lift = (pts) => pts.map((P, i) => { const q = px(P), t = 1 - i / (pts.length - 1), f = t * t; return [q[0] + n.ox * f, q[1] + n.oy * f]; });
        n.wire.path(pathOf(lift(n.arc[0])), pathOf(lift(n.arc[1])));
      }
    }
    order.sort((a, b) => a.y - b.y);
    order.forEach((o, i) => { if (gObj.children[i] !== o.e) gObj.insertBefore(o.e, gObj.children[i] || null); });
  }

  function makeNode(p) {
    const was = p.status === "online" && nodes.size && started ? "offline" : null;
    const n = { id: p.id, name: p.name, wire: makeCable(gWire, was || p.status), obj: makeObject(p, was), pin: svgEl("g", { class: "geo-pin" }), cap: svgEl("g", { class: "orb-cap" }), t1: svgEl("text", { class: "orb-name", "text-anchor": "middle" }), t2: svgEl("text", { class: "orb-sub", "text-anchor": "middle" }), ox: 0, oy: 0 };
    // mirino = posizione mandata dal telefono; cerchio tratteggiato = zona stimata dall'indirizzo IP
    n.pin.append(svgEl("circle", { r: 30, class: "zone" }), svgEl("circle", { r: 15, class: "aim" }), svgEl("path", { class: "aim", d: "M0-22V-9M0 22V9M-22 0H-9M22 0H9" }), svgEl("circle", { r: 9, class: "hit" }), svgEl("circle", { r: 3.4, class: "p2" }));
    n.cap.append(n.t1, n.t2); gPin.append(n.pin); gObj.append(n.obj.link); gCap.append(n.cap);
    return n;
  }
  function dropNode(n) { n.wire.g.remove(); n.pin.remove(); n.obj.link.remove(); n.cap.remove(); nodes.delete(n.id); }

  function geoOf(p) {
    const g = p.geo;
    if (g && g.scope === "public" && g.lat !== null && g.lon !== null) return { lat: g.lat, lon: g.lon, city: g.city || countryName(g.cc, g.country), cc: g.cc, src: g.src || "ip", t: g.gps_t };
    return p.endpoint ? { lat: home.lat, lon: home.lon, city: g && g.scope === "private" ? "rete locale" : "posizione ignota", cc: "IT", src: "" } : null;   // mai collegato: non ha un posto sulla mappa
  }
  const isAbroad = (g) => !!g && !!g.cc && !["IT", "SM", "VA"].includes(g.cc);

  function update(peers, losing, where) {
    last = [peers, losing, where];
    if (where && where.lat !== undefined) home = where;
    if (!alive || !box.clientWidth) return;
    if (!gl && !openGl()) return fail();
    resize();
    const rank = { online: 0, recent: 1, offline: 2, suspended: 3 }, abroad = peers.filter((p) => (p.status === "online" || p.status === "recent") && isAbroad(geoOf(p)));
    const m = wanted === "auto" ? (abroad.length ? "world" : "italy") : wanted, changed = m !== mode;
    if (changed) { mode = m; fly = null; layoutSig = ""; box.classList.toggle("world", m === "world"); need(m); }
    // chi disegnare: prima i collegati, poi gli altri, finché c'è posto
    const max = small() ? 7 : 14, can = peers.filter((p) => { const g = geoOf(p); return g && (m === "world" || inItaly(g)); });
    const pick = can.slice().sort((a, b) => (rank[a.status] - rank[b.status]) || (a.name < b.name ? -1 : 1)).slice(0, max), ids = new Set(pick.map((p) => p.id));
    for (const n of [...nodes.values()]) if (!ids.has(n.id)) dropNode(n);
    for (const p of pick) {
      let n = nodes.get(p.id); if (!n) { n = makeNode(p); nodes.set(p.id, n); }
      n.geo = geoOf(p); n.shown = true; n.abroad = abroad.includes(p);
    }
    const sig = JSON.stringify([m, W, H, home.lat, home.lon, [...nodes.values()].map((n) => [n.id, n.geo.lat, n.geo.lon]).sort()]);
    if (sig !== layoutSig) {
      layoutSig = sig;
      const to = defaults(m);
      if (!cam[m]) { cam[m] = m === "italy" ? Object.assign({}, to, { d: to.d * 1.25, yaw: to.yaw - .25, pitch: 76 * RAD }) : Object.assign({}, to, { lon: to.lon - 50, d: to.d * 1.35 }); started = true; need(m).then(() => { arrived.add(m); if (mode === m) flyTo(defaults(m), 1100); }).catch(() => {}); fly = null; const c = cam[m]; cam[m] = to; arrange(); cam[m] = c; }
      else { if (!touched && (m === "world" || changed) && arrived.has(m)) flyTo(to, 1200); arrange(); }
      for (const n of nodes.values()) n.arc = arc(n.geo);
    }
    for (const p of pick) {
      const n = nodes.get(p.id), bad = losing(p), lim = small() ? 13 : 20;
      const pos = !n.geo.city ? "" : n.geo.src === "gps" ? n.geo.city + ", " + ageOf(n.geo.t) : (n.geo.src === "ip" && W >= 900 ? "zona di " : "") + n.geo.city;
      const sub = bad ? "perde il " + String(p.q.loss).replace(".", ",") + " %" : p.status !== "online" ? STATUS_LABEL[p.status].toLowerCase() + (pos ? ", " + pos : "")
        : [pos, W >= 900 && p.q && p.q.rtt !== null ? Math.round(p.q.rtt) + " ms" : ""].filter(Boolean).join(", ");
      const name = p.name.length > lim ? p.name.slice(0, lim - 1) + "…" : p.name;
      if (n.t1.textContent !== name) n.t1.textContent = name;
      if (n.t2.textContent !== sub) { n.t2.textContent = sub; n.obj.link.setAttribute("aria-label", orbLabel(p, sub)); }
      n.cap.setAttribute("class", "orb-cap " + p.status + (bad ? " bad" : "")); if (n.was && n.was !== "online" && p.status === "online") n.hello = Date.now();
      n.was = p.status; n.pin.setAttribute("class", "geo-pin " + (n.geo.src || "none") + " " + p.status + (Date.now() - (n.hello || 0) < 3500 ? " hello" : ""));
      const cls = "wire " + p.status + (bad ? " bad" : "");
      if (n.wire.g.getAttribute("class") !== cls) requestAnimationFrame(() => { n.wire.g.setAttribute("class", cls); });
      requestAnimationFrame(() => n.obj.show(p));
      n.wire.traffic(p.status === "online" ? p.down_bps : 0, p.status === "online" ? p.up_bps : 0, small() ? .7 : .85);
    }
    if (srvT.textContent !== home.name) srvT.textContent = home.name;
    if (!srvCap.isConnected) { gObj.append(srvImg); gCap.append(srvCap); }
    const out = m === "italy" ? abroad.filter((p) => !ids.has(p.id)).length : 0, never = peers.filter((p) => !geoOf(p)).length, rest = can.length - pick.length, say = [];
    if (out) say.push(out === 1 ? "Un dispositivo è collegato dall'estero: passa a Mondo per vederlo." : out + " dispositivi sono collegati dall'estero: passa a Mondo per vederli.");
    if (rest > 0) say.push("Qui ne vedi " + pick.length + ", " + (rest === 1 ? "un altro è" : "altri " + rest + " sono") + " nell'elenco.");
    if (never) say.push(never === 1 ? "Un dispositivo non si è mai collegato e non ha una posizione." : never + " dispositivi non si sono mai collegati e non hanno una posizione.");
    const t = say.join(" "); if (moreText.textContent !== t) moreText.textContent = t;
    svg.setAttribute("aria-label", (m === "world" ? "Mondo" : "Italia") + " in 3D: " + peers.filter((p) => p.status === "online").length + " dispositivi collegati al server di " + home.name);
    paint();
  }
  function resize() {
    const w = box.clientWidth, h = box.clientHeight;
    if (w === W && h === H) return;
    W = w; H = h;
    const r = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(w * r); canvas.height = Math.round(h * r);
    svg.setAttribute("viewBox", "0 0 " + w + " " + h);
    if (mode && cam[mode] && !touched) { cam[mode] = defaults(mode); fly = null; }
    layoutSig = "";
  }

  /* ---------- mouse, dita, tastiera ---------- */
  let touched = false, drag = null, moved = 0; const ptr = new Map();
  const touch = () => { touched = true; fly = null; };
  function zoom(f) { if (!cam[mode]) return; touch(); const c = cam[mode]; if (mode === "world") c.d = 1 + (c.d - 1) * f; else c.d *= f; limit(); paint(); }
  function turn(dx, dy) {
    const c = cam[mode]; if (!c) return;
    if (mode === "world") { const k = (c.d - 1) * 34 / H; c.lon -= dx * k; c.lat += dy * k; } else { c.yaw -= dx * .0045; c.pitch += dy * .004; }
    limit(); paint();
  }
  svg.addEventListener("pointerdown", (ev) => { if (ev.button) return; ptr.set(ev.pointerId, [ev.clientX, ev.clientY]); drag = [ev.clientX, ev.clientY]; moved = 0; });
  addEventListener("pointermove", (ev) => {
    if (!ptr.has(ev.pointerId) || !cam[mode]) return;
    const old = [...ptr.values()].map((v) => v.slice()); ptr.set(ev.pointerId, [ev.clientX, ev.clientY]);
    if (ptr.size === 2) { const now = [...ptr.values()], d = (p) => Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]) || 1; moved = 99; return zoom(d(old) / d(now)); }
    const dx = ev.clientX - drag[0], dy = ev.clientY - drag[1]; drag = [ev.clientX, ev.clientY]; moved += Math.abs(dx) + Math.abs(dy);
    if (moved > 5) { touch(); svg.classList.add("grab"); turn(dx, ev.pointerType === "touch" ? 0 : dy); }
  });
  const up = (ev) => { ptr.delete(ev.pointerId); drag = ptr.size ? [...ptr.values()][0].slice() : null; svg.classList.remove("grab"); };
  addEventListener("pointerup", up); addEventListener("pointercancel", up);
  svg.addEventListener("click", (ev) => { if (moved > 5) { ev.preventDefault(); ev.stopPropagation(); } }, true);
  svg.addEventListener("dragstart", (ev) => ev.preventDefault());
  // la rotella scorre la pagina; con Ctrl (o a parete, dove la pagina non scorre) ingrandisce
  svg.addEventListener("wheel", (ev) => { if (!ev.ctrlKey && !document.body.classList.contains("wall")) return; ev.preventDefault(); zoom(Math.exp(Math.max(-200, Math.min(200, ev.deltaY)) * .0016)); }, { passive: false });
  if (window.ResizeObserver) new ResizeObserver(() => { if (last && box.clientWidth) update(...last); }).observe(box);
  setInterval(() => { if (mode === "world" && !document.hidden) paint(); }, 60000);             // il sole si sposta

  return { update, zoom,
    view(v) { wanted = v; touched = false; if (last) { if (cam[v]) cam[v] = null; layoutSig = ""; update(...last); } },
    reset() { touched = false; if (mode) flyTo(defaults(mode), 700); },
    get mode() { return mode; } };
}
