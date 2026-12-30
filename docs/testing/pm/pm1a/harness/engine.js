// PM1a proof-of-concept renderer (NOT part of the app). Raw WebGL2: a source pass at the output size, then N perspective/mesh-warped,
// masked surfaces with an edge-blend ramp. Frame id is encoded in the top-left pixels so a consumer can verify which frame it shows.
(function () {
  const QUAD_VS = `#version 300 es
  in vec2 p; out vec2 uv; void main(){ uv = p*.5+.5; gl_Position = vec4(p,0,1); }`;
  const SRC_FS = `#version 300 es
  precision highp float; in vec2 uv; out vec4 o; uniform float t; uniform int mode; uniform int iters; uniform sampler2D vid;
  vec3 pal(float a){ return .5+.5*cos(6.28318*(a+vec3(0.,.33,.67))); }
  void main(){
    if(mode==0){ o=vec4(.1,.35,.6,1); return; }                                   // solid
    if(mode==1){ vec2 g=floor(uv*vec2(16.,9.)); float c=mod(g.x+g.y,2.); float bar=step(abs(uv.x-fract(t*.25)),.01);
      o=vec4(mix(vec3(c*.6+.1),vec3(1,.2,.2),bar),1); return; }                     // moving pattern
    if(mode==2){ o=texture(vid,vec2(uv.x,1.-uv.y)); return; }                       // video
    vec2 z=(uv-.5)*vec2(1.78,1.); float a=0.;                                       // generative shader, cost scales with iters
    for(int i=0;i<256;i++){ if(i>=iters) break; z=abs(z)/clamp(dot(z,z),.12,4.)-vec2(.82+.08*sin(t*.3),.62); a+=length(z)*.012; }
    o=vec4(pal(a+t*.05),1); }`;
  const SURF_VS = `#version 300 es
  in vec3 p; in vec2 st; out vec3 q; out vec2 local; uniform vec4 rect; uniform float t; uniform float warp;
  void main(){ local=st; vec2 v=p.xy;
    v.x+=warp*.06*sin(3.14159*v.y)*sin(t+rect.x*7.); v.y+=warp*.05*sin(3.14159*v.x)*cos(t*.8+rect.y*5.);  // mesh warp
    float w=p.z; q=vec3(st*w,w);                                                                          // perspective-correct input coords
    gl_Position=vec4((rect.xy+v*rect.zw)*2.-1.,0,1); }`;
  const SURF_FS = `#version 300 es
  precision highp float; in vec3 q; in vec2 local; out vec4 o; uniform sampler2D src; uniform vec4 crop; uniform int mask; uniform float blend;
  void main(){ vec2 uv=q.xy/q.z; vec4 c=texture(src,crop.xy+uv*crop.zw); float a=1.;
    if(mask==1) a=1.-smoothstep(.46,.5,distance(local,vec2(.5)));
    if(mask==2) a=smoothstep(0.,.08,local.x)*smoothstep(0.,.08,local.y);
    if(blend>0.){ float e=clamp(min(local.x,1.-local.x)/blend,0.,1.); a*=pow(e,1./2.2); }   // gamma-aware edge ramp
    o=vec4(c.rgb*a,a); }`;

  function compile(gl, vs, fs) {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }

  window.createEngine = function (canvas, cfg) {
    const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: false, powerPreference: "high-performance", desynchronized: false });
    if (!gl) throw new Error("no webgl2");
    const E = { gl, frame: 0, lost: false, restored: 0, gpuMs: [] };
    let R;
    function init() {
      const t0 = performance.now();
      const src = compile(gl, QUAD_VS, SRC_FS), surf = compile(gl, SURF_VS, SURF_FS);
      const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      // one subdivided mesh (32x32) with a perspective quad: top edge narrowed
      const N = 32, v = [], idx = [];
      for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
        const s = i / N, tt = j / N, inset = .18 * tt, w = 1 / (1 - 2 * inset);
        v.push(inset + s * (1 - 2 * inset), tt, w, s, tt);
      }
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = j * (N + 1) + i; idx.push(a, a + 1, a + N + 1, a + 1, a + N + 2, a + N + 1); }
      const mesh = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, mesh); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
      const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
      const mkTex = (w, h) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        for (const [k, val] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, val); return t; };
      const tex = mkTex(canvas.width, canvas.height), vid = mkTex(2, 2);
      const fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      const u = (p, n) => gl.getUniformLocation(p, n);
      R = { src, surf, quad, mesh, ib, count: idx.length, tex, vid, fbo, timer: gl.getExtension("EXT_disjoint_timer_query_webgl2"), queries: [],
        U: { t: u(src, "t"), mode: u(src, "mode"), iters: u(src, "iters"), st: u(surf, "t"), rect: u(surf, "rect"), crop: u(surf, "crop"), mask: u(surf, "mask"), blend: u(surf, "blend"), warp: u(surf, "warp") },
        A: { p: gl.getAttribLocation(src, "p"), sp: gl.getAttribLocation(surf, "p"), st: gl.getAttribLocation(surf, "st") } };
      E.compileMs = performance.now() - t0;
    }
    init();
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); E.lost = true; E.lostAt = performance.now(); });
    canvas.addEventListener("webglcontextrestored", () => { init(); E.lost = false; E.restored++; E.recoveryMs = performance.now() - E.lostAt; });

    E.draw = function (tSec, video) {
      if (E.lost || gl.isContextLost()) return false;
      E.frame++;
      let q = null;
      if (R.timer && R.queries.length < 4) { q = gl.createQuery(); gl.beginQuery(R.timer.TIME_ELAPSED_EXT, q); }
      const surfaces = cfg.surfaces | 0;
      if (cfg.mode === 2 && video && video.readyState >= 2) { gl.bindTexture(gl.TEXTURE_2D, R.vid); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video); }
      gl.bindFramebuffer(gl.FRAMEBUFFER, surfaces ? R.fbo : null); gl.viewport(0, 0, canvas.width, canvas.height); gl.disable(gl.BLEND);
      gl.useProgram(R.src); gl.bindTexture(gl.TEXTURE_2D, R.vid); gl.uniform1f(R.U.t, tSec); gl.uniform1i(R.U.mode, cfg.mode); gl.uniform1i(R.U.iters, cfg.iters || 24);
      gl.bindBuffer(gl.ARRAY_BUFFER, R.quad); gl.enableVertexAttribArray(R.A.p); gl.vertexAttribPointer(R.A.p, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.disableVertexAttribArray(R.A.p);
      if (surfaces) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(R.surf); gl.bindTexture(gl.TEXTURE_2D, R.tex); gl.bindBuffer(gl.ARRAY_BUFFER, R.mesh); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, R.ib);
        gl.enableVertexAttribArray(R.A.sp); gl.vertexAttribPointer(R.A.sp, 3, gl.FLOAT, false, 20, 0); gl.enableVertexAttribArray(R.A.st); gl.vertexAttribPointer(R.A.st, 2, gl.FLOAT, false, 20, 12);
        const cols = Math.ceil(Math.sqrt(surfaces)), rows = Math.ceil(surfaces / cols);
        for (let i = 0; i < surfaces; i++) {
          const x = (i % cols) / cols, y = Math.floor(i / cols) / rows;
          gl.uniform4f(R.U.rect, x, y, 1 / cols * 1.04, 1 / rows * 1.04); gl.uniform4f(R.U.crop, x, y, 1 / cols, 1 / rows);
          gl.uniform1i(R.U.mask, i % 3); gl.uniform1f(R.U.blend, i % cols === 0 ? .15 : 0); gl.uniform1f(R.U.warp, 1); gl.uniform1f(R.U.st, tSec);
          gl.drawElements(gl.TRIANGLES, R.count, gl.UNSIGNED_SHORT, 0);
        }
        gl.disableVertexAttribArray(R.A.sp); gl.disableVertexAttribArray(R.A.st);
      }
      // frame id: 16 blocks of 4x4 px, top-left, black/white
      gl.disable(gl.BLEND); gl.enable(gl.SCISSOR_TEST);
      for (let b = 0; b < 16; b++) { const c = (E.frame >> b) & 1; gl.scissor(b * 4, canvas.height - 4, 4, 4); gl.clearColor(c, c, c, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
      gl.disable(gl.SCISSOR_TEST);
      if (q) { gl.endQuery(R.timer.TIME_ELAPSED_EXT); R.queries.push(q); }
      if (R.timer) while (R.queries.length && gl.getQueryParameter(R.queries[0], gl.QUERY_RESULT_AVAILABLE)) {
        const d = R.queries.shift(); if (!gl.getParameter(R.timer.GPU_DISJOINT_EXT)) E.gpuMs.push(gl.getQueryParameter(d, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(d); }
      return true;
    };
    return E;
  };
  const probe = document.createElement("canvas"); probe.width = 64; probe.height = 4; const pg = probe.getContext("2d", { willReadFrequently: true });
  window.readFrameId = function (source) { pg.drawImage(source, 0, 0, 64, 4, 0, 0, 64, 4); const d = pg.getImageData(0, 0, 64, 4).data; let id = 0; for (let b = 0; b < 16; b++) if (d[(64 + b * 4 + 1) * 4] > 127) id |= 1 << b; return id; };
  window.stats = function (a) { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), p = (q) => +s[Math.min(s.length - 1, Math.floor(s.length * q))].toFixed(2); return { n: s.length, mean: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2), p50: p(.5), p95: p(.95), p99: p(.99), max: p(1) }; };
})();
