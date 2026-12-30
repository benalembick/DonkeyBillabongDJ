/**
 * WebGL2 compositor for the mapping canvas: each surface is one textured mesh with perspective-correct coordinates and a shader mask.
 * Generated sources are small 2D canvases, shared by surfaces that look the same and uploaded at most once per frame.
 */
import { effectById, effectKey, paletteStops, vdjProgram, HEAD as FX_HEAD } from "./effects";
import type { MediaPool } from "./media";
import { bounds, fitFactors, homography, outline, surfaceMesh, MAX_MASK_POINTS, type MappingProject, type Surface } from "./model";
import { modulationFor, ZERO_SIGNALS, type Signals } from "./music";

export interface FrameInput {
  time: number; beat: number; programCanvas: HTMLCanvasElement | null; programVersion: number; media: MediaPool | null;
  /** Music signals for effects and per-surface reactions, and the show intensity that scales the reactions. */
  signals?: Signals; spectrum?: number[]; intensity?: number;
  /** Saved VDJ visuals chosen for individual shapes. */
  visual?: (id: string) => { canvas: HTMLCanvasElement; version: number } | null;
}
interface Picture { w: number; h: number }
const SIZE = 512, FX_SIZE = 384;
const MASKS = { none: 0, ellipse: 1, diamond: 2, rounded: 3, star: 4, custom: 5 } as const;
const FX_VS = `#version 300 es
in vec2 position; out vec2 vUv;
void main(){ vUv = position*0.5+0.5; gl_Position = vec4(position, 0.0, 1.0); }`;
const STRIP_VS = `#version 300 es
in vec2 position; in vec2 uvIn; out vec2 vUv; out float vAcross;
void main(){ vUv = vec2(uvIn.x, 0.5); vAcross = uvIn.y; gl_Position = vec4(position.x*2.0-1.0, 1.0-position.y*2.0, 0.0, 1.0); }`;
interface Fx { program: WebGLProgram; params: number[] | null }
interface Target { tex: WebGLTexture; fbo: WebGLFramebuffer; seen: number; phase: number; last: number }
const ANIMATED = new Set(["gradient", "sweep", "rings", "plasma", "beat"]);

const VS = `#version 300 es
in vec2 aPos; in vec3 aUvq; out vec3 vUvq;
void main(){ vUvq=aUvq; gl_Position=vec4(aPos.x*2.0-1.0, 1.0-aPos.y*2.0, 0.0, 1.0); }`;
const FS = `#version 300 es
precision highp float;
in vec3 vUvq; out vec4 o;
uniform sampler2D uTex; uniform mat3 uInput; uniform vec2 uFit; uniform vec2 uFlip; uniform int uMask; uniform float uFeather, uOpacity, uBright; uniform bool uInvert, uCut;
uniform vec2 uPoly[${MAX_MASK_POINTS}]; uniform int uPolyN;
uniform vec4 uCol; uniform float uGamma; // brightness, contrast, saturation, hue (turns)
float polyDist(vec2 p){ // p and the points are in 0..1 surface space
  float d=dot(p-uPoly[0],p-uPoly[0]), s=1.0;
  for(int i=0;i<${MAX_MASK_POINTS};i++){ if(i>=uPolyN) break; int j=i==0?uPolyN-1:i-1;
    vec2 e=uPoly[j]-uPoly[i], w=p-uPoly[i], b=w-e*clamp(dot(w,e)/max(dot(e,e),1e-9),0.0,1.0); d=min(d,dot(b,b));
    bvec3 c=bvec3(p.y>=uPoly[i].y, p.y<uPoly[j].y, e.x*w.y>e.y*w.x); if(all(c)||all(not(c))) s=-s; }
  return s*sqrt(d);
}
vec3 adjust(vec3 c){
  if(uCol.w!=0.0){ float a=uCol.w*6.2831853; vec3 k=vec3(0.57735); c=c*cos(a)+cross(k,c)*sin(a)+k*dot(k,c)*(1.0-cos(a)); }
  c=mix(vec3(dot(c,vec3(0.2126,0.7152,0.0722))), c, uCol.z);
  c=(c-0.5)*uCol.y+0.5;
  return pow(clamp(c*uCol.x,0.0,1.0), vec3(1.0/uGamma));
}
float maskDist(vec2 p){ // signed distance in -1..1 local space, negative inside
  if(uMask==1) return length(p)-1.0;
  if(uMask==2) return (abs(p.x)+abs(p.y)-1.0)*0.7071;
  if(uMask==3){ vec2 q=abs(p)-vec2(0.65); return length(max(q,0.0))+min(max(q.x,q.y),0.0)-0.35; }
  float a=atan(p.x,-p.y), seg=6.2831853/5.0; float k=abs(mod(a, seg)-seg*0.5)/(seg*0.5); return length(p)-mix(0.42,1.0,k);
}
void main(){
  vec2 local=vUvq.xy/vUvq.z;
  float alpha=uOpacity;
  if(uMask!=0){ float d=uMask==5 ? polyDist(local)*2.0 : maskDist(local*2.0-1.0); float f=max(uFeather*2.0, fwidth(d)); float m=1.0-smoothstep(-f, 0.0, d); alpha*=uInvert?1.0-m:m; }
  else if(uFeather>0.0){ vec2 e=min(local,1.0-local); alpha*=smoothstep(0.0, uFeather, min(e.x,e.y)); }
  vec2 f=(local-0.5)*uFit+0.5;
  vec2 e2=min(f,1.0-f); if(!uCut) alpha*=step(-0.0005, min(e2.x,e2.y)); // outside the picture (letterboxed or shrunk)
  vec3 s=uInput*vec3(mix(f, 1.0-f, uFlip),1.0);
  vec4 t=texture(uTex, s.xy/s.z); if(!uCut) alpha*=t.a;
  vec3 c=uCut?vec3(0.0):adjust(t.rgb)*uBright;
  o=vec4(c*alpha, alpha);
}`;

function sourceKey(s: Surface): string {
  const c = s.source;
  if (c.type === "vdj") return `vdj:${c.visual ?? ""}`;
  if (c.type === "cutout") return c.type;
  if (c.type === "media") return "media-empty";
  return `${c.type}|${c.color}|${c.color2}|${c.speed}|${c.type === "number" ? s.name : ""}`;
}
function rgba(hex: string, a: number): string { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; }

/** Draw one generated source. `t` is seconds already scaled by the surface's speed. */
export function drawSource(x: CanvasRenderingContext2D, s: Surface, t: number, beat: number): void {
  const { type, color, color2, speed } = s.source; const W = SIZE, H = SIZE;
  const fill = (c: string | CanvasGradient) => { x.fillStyle = c; x.fillRect(0, 0, W, H); };
  switch (type) {
    case "solid": fill(color); break;
    case "gradient": {
      const a = t * 0.6, cx = W / 2, cy = H / 2, dx = Math.cos(a) * cx, dy = Math.sin(a) * cy; const g = x.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
      g.addColorStop(0, color); g.addColorStop(1, color2); fill(g); break;
    }
    case "grid": {
      fill("#000"); x.strokeStyle = color; x.lineWidth = 4;
      for (let i = 0; i <= 8; i++) { const p = Math.min(W - 2, Math.max(2, (i * W) / 8)); x.beginPath(); x.moveTo(p, 0); x.lineTo(p, H); x.moveTo(0, p); x.lineTo(W, p); x.stroke(); }
      x.beginPath(); x.moveTo(0, 0); x.lineTo(W, H); x.moveTo(W, 0); x.lineTo(0, H); x.stroke(); x.beginPath(); x.arc(W / 2, H / 2, W / 4, 0, Math.PI * 2); x.stroke();
      x.font = "bold 34px system-ui"; x.textBaseline = "middle"; x.textAlign = "center"; x.fillStyle = color;
      for (const [label, px, py] of [["TL", 36, 36], ["TR", W - 36, 36], ["BR", W - 36, H - 36], ["BL", 36, H - 36], ["▲ TOP", W / 2, 40]] as const) x.fillText(label, px, py);
      break;
    }
    case "checker": for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { x.fillStyle = (r + c) % 2 ? color2 : color; x.fillRect((c * W) / 8, (r * H) / 8, W / 8, H / 8); } break;
    case "bars": ["#ffffff", "#ffff00", "#00ffff", "#00ff00", "#ff00ff", "#ff0000", "#0000ff", "#000000"].forEach((c, i) => { x.fillStyle = c; x.fillRect((i * W) / 8, 0, W / 8 + 1, H); }); break;
    case "sweep": {
      fill(color2); x.fillStyle = color; const step = W / 4, off = (t * 90) % step;
      for (let i = -2; i < 8; i++) { const p = i * step + off; x.beginPath(); x.moveTo(p, 0); x.lineTo(p + step / 2, 0); x.lineTo(p + step / 2 - H / 3, H); x.lineTo(p - H / 3, H); x.fill(); }
      break;
    }
    case "rings": {
      fill("#000"); x.lineWidth = 18;
      for (let i = 0; i < 6; i++) { const k = (i / 6 + t * 0.18) % 1; x.strokeStyle = rgba(i % 2 ? color : color2, 1 - k); x.beginPath(); x.arc(W / 2, H / 2, k * W * 0.7, 0, Math.PI * 2); x.stroke(); }
      break;
    }
    case "plasma": {
      fill("#000");
      for (let i = 0; i < 6; i++) {
        const px = W / 2 + Math.sin(t * (0.31 + i * 0.07) + i * 1.7) * W * 0.4, py = H / 2 + Math.cos(t * (0.27 + i * 0.05) + i * 2.9) * H * 0.4;
        const g = x.createRadialGradient(px, py, 0, px, py, W * 0.45); const c = i % 2 ? color : color2; g.addColorStop(0, rgba(c, 0.85)); g.addColorStop(1, rgba(c, 0));
        x.globalCompositeOperation = "lighter"; fill(g);
      }
      x.globalCompositeOperation = "source-over"; break;
    }
    case "beat": {
      // A gentle swell on each beat: brightness stays between 55% and 100%, so it never strobes. Speed halves or doubles the rate.
      const b = beat * (speed >= 2 ? 2 : speed < 1 && speed > 0 ? 0.5 : speed > 0 ? 1 : 0); const k = 0.55 + 0.45 * Math.pow(1 - (b - Math.floor(b)), 2);
      fill("#000"); x.globalAlpha = k; const g = x.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, W * 0.72); g.addColorStop(0, color); g.addColorStop(1, color2); fill(g); x.globalAlpha = 1; break;
    }
    case "number": {
      fill(color2); x.strokeStyle = color; x.lineWidth = 16; x.strokeRect(8, 8, W - 16, H - 16); x.fillStyle = color; x.textAlign = "center"; x.textBaseline = "middle";
      x.font = "bold 72px system-ui"; x.fillText(s.name.slice(0, 14), W / 2, H / 2, W - 60); x.font = "bold 44px system-ui"; x.fillText("▲ TOP", W / 2, 70); break;
    }
    case "media": {
      fill("#141a26"); x.strokeStyle = "#6f7f99"; x.lineWidth = 6; x.setLineDash([22, 16]); x.strokeRect(20, 20, W - 40, H - 40); x.setLineDash([]);
      x.fillStyle = "#c8d3e6"; x.textAlign = "center"; x.textBaseline = "middle"; x.font = "bold 46px system-ui"; x.fillText("Drop a picture", W / 2, H / 2 - 30); x.fillText("or video here", W / 2, H / 2 + 30); break;
    }
    default: fill("#000");
  }
}

export class MappingRenderer {
  private gl: WebGL2RenderingContext;
  private program!: WebGLProgram;
  private buffer!: WebGLBuffer;
  private indices!: WebGLBuffer;
  private u: Record<string, WebGLUniformLocation | null> = {};
  private textures = new Map<string, { tex: WebGLTexture; canvas: HTMLCanvasElement | null; stamp: number; seen: number; w: number; h: number }>();
  private frame = 0;
  private attrs = { pos: 0, uvq: 1 };
  private fx = new Map<string, Fx | null>();
  private targets = new Map<string, Target>();
  private quad!: WebGLBuffer;
  private strip!: WebGLBuffer;
  private restored = () => { this.textures.clear(); this.fx.clear(); this.targets.clear(); this.setup(); };
  private lost = (e: Event) => e.preventDefault();

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: "low-power" });
    if (!gl) throw new Error("WebGL2 is not available, so the mapping canvas cannot be drawn.");
    this.gl = gl;
    canvas.addEventListener("webglcontextlost", this.lost); canvas.addEventListener("webglcontextrestored", this.restored);
    this.setup();
  }
  private setup(): void {
    const gl = this.gl;
    const compile = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) ?? "shader"); return s; };
    const p = gl.createProgram()!; gl.attachShader(p, compile(gl.VERTEX_SHADER, VS)); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p);
    this.program = p; this.buffer = gl.createBuffer()!; this.indices = gl.createBuffer()!;
    this.attrs = { pos: gl.getAttribLocation(p, "aPos"), uvq: gl.getAttribLocation(p, "aUvq") };
    for (const n of ["uTex", "uInput", "uFit", "uFlip", "uMask", "uFeather", "uOpacity", "uBright", "uInvert", "uCut", "uPoly", "uPolyN", "uCol", "uGamma"]) this.u[n] = gl.getUniformLocation(p, n);
    this.quad = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, this.quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.strip = gl.createBuffer()!;
  }
  /** Compiles an effect once; null (and a console note) if its shader is rejected, so one bad effect cannot stop the output. */
  private effectProgram(id: string): Fx | null {
    const gl = this.gl; const found = this.fx.get(id); if (found !== undefined) return found;
    const def = effectById(id); const vdj = def.kind === "vdj" ? vdjProgram(def.code) : null;
    const vs = def.kind === "outline" ? STRIP_VS : FX_VS;
    const fs = vdj ? vdj.fragment
      : def.kind === "outline" ? `${FX_HEAD}in float vAcross; void main(){ vec2 uv=vUv; vec3 c=vec3(0.0);\n${def.code}\nfloat a=smoothstep(1.0,0.0,abs(vAcross)); c*=a; o=vec4(enc(c), 1.0); }`
      : `${FX_HEAD}void main(){ vec2 uv = vec2(vUv.x, 1.0 - vUv.y); vec2 p = uv - 0.5; vec3 c = vec3(0.0);\n${def.code}\no = vec4(enc(c), 1.0); }`;
    let out: Fx | null = null;
    const compile = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader"); return s; };
    try {
      const p = gl.createProgram()!; gl.attachShader(p, compile(gl.VERTEX_SHADER, vs)); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
      gl.bindAttribLocation(p, 0, "position"); gl.bindAttribLocation(p, 1, "uvIn"); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "link");
      out = { program: p, params: vdj?.params ?? null };
    } catch (e) { if (!gl.isContextLost()) console.warn(`mapping effect ${id} failed to compile: ${(e as Error).message}`); }
    this.fx.set(id, out); return out;
  }
  private uniforms(fx: Fx, s: Surface, input: FrameInput, phase: number): void {
    const gl = this.gl, at = (n: string) => gl.getUniformLocation(fx.program, n), sig = input.signals ?? ZERO_SIGNALS, src = s.source;
    gl.uniform1fv(at("uPal[0]"), paletteStops(src));
    gl.uniform4f(at("uAud"), sig.bass, sig.mid, sig.treble, sig.level);
    if (fx.params) { // the VDJ uniform block
      const spec = new Float32Array(64); for (let i = 0; i < 64; i++) spec[i] = (input.spectrum?.[i] ?? 0) / 255;
      gl.uniform2f(at("uRes"), FX_SIZE, FX_SIZE); gl.uniform1f(at("uPhase"), phase); gl.uniform1fv(at("uSpec[0]"), spec); gl.uniform1fv(at("uPeak[0]"), spec);
      gl.uniform4f(at("uAud2"), sig.beat * 0.6, sig.bar, sig.beat, sig.level <= 0.001 ? 1 : 0); gl.uniform4f(at("uMod"), sig.bass * 0.6, 0, sig.mid * 0.4, 0);
      gl.uniform3f(at("uBg"), 0, 0, 0); gl.uniform1f(at("uBright"), 0.9); gl.uniform1f(at("uVar"), 0); gl.uniform1fv(at("uP[0]"), fx.params);
    } else {
      gl.uniform1f(at("uT"), phase); gl.uniform1f(at("uP1"), src.p1); gl.uniform1f(at("uP2"), src.p2); gl.uniform1f(at("uBeat"), sig.beat); gl.uniform1f(at("uBar"), ((input.beat % 4) + 4) % 4);
    }
  }
  /** Time runs forward at the surface's speed; changing speed does not jump the animation. */
  private advance(t: Target, s: Surface, time: number): void {
    if (t.last >= 0) t.phase += Math.max(0, Math.min(0.2, time - t.last)) * s.source.speed; else t.phase = time * s.source.speed;
    t.last = time;
  }
  private target(key: string, sized: boolean): Target {
    const gl = this.gl; let t = this.targets.get(key); if (t) return t;
    const tex = gl.createTexture()!, fbo = gl.createFramebuffer()!;
    if (sized) {
      gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, FX_SIZE, FX_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    t = { tex, fbo, seen: 0, phase: 0, last: -1 }; this.targets.set(key, t); return t;
  }
  /** Render every library picture the visible surfaces need, once each, before the surfaces are drawn. */
  private renderEffects(project: MappingProject, input: FrameInput): void {
    const gl = this.gl;
    for (const s of project.surfaces) {
      if (!s.visible || s.opacity <= 0 || s.source.type !== "effect") continue;
      const def = effectById(s.source.effect); if (def.kind === "outline") continue;
      const t = this.target(effectKey(s.source), true); if (t.seen === this.frame) continue;
      t.seen = this.frame; this.advance(t, s, input.time);
      const fx = this.effectProgram(def.id); if (!fx) continue;
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.viewport(0, 0, FX_SIZE, FX_SIZE); gl.disable(gl.BLEND); gl.useProgram(fx.program);
      this.uniforms(fx, s, input, t.phase);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quad); gl.enableVertexAttribArray(0); gl.disableVertexAttribArray(1); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  /** A glowing band along the surface's real edge (straight or curved). Width is in output terms, so it matches on every shape. */
  private drawOutline(project: MappingProject, s: Surface, input: FrameInput, alpha: number): void {
    const gl = this.gl, fx = this.effectProgram(s.source.effect); if (!fx) return;
    const key = `edge|${s.id}`, t = this.target(key, false); t.seen = this.frame; this.advance(t, s, input.time);
    const pts = outline(s), W = project.output.width, H = project.output.height, half = (4 + s.source.p1 * 28) * s.source.scale;
    let total = 0; const len = pts.map((p, i) => { const q = pts[(i + 1) % pts.length]!; const d = Math.hypot((q.x - p.x) * W, (q.y - p.y) * H); total += d; return d; });
    const data: number[] = []; let run = 0;
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length]!; const d = len[i] || 1; const nx = (-(q.y - p.y) * H / d) * half / W, ny = ((q.x - p.x) * W / d) * half / H;
      const u0 = run / total, u1 = (run + len[i]!) / total; run += len[i]!;
      const a = [p.x + nx, p.y + ny, u0, 1], b = [p.x - nx, p.y - ny, u0, -1], c = [q.x + nx, q.y + ny, u1, 1], e = [q.x - nx, q.y - ny, u1, -1];
      data.push(...a, ...b, ...c, ...c, ...b, ...e);
    });
    gl.useProgram(fx.program); this.uniforms(fx, s, input, t.phase);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.strip); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STREAM_DRAW);
    gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
    // Additive: outlines are light laid over whatever is behind them.
    gl.enable(gl.BLEND); gl.blendColor(0, 0, 0, alpha * project.brightness); gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE); gl.drawArrays(gl.TRIANGLES, 0, data.length / 4);
  }
  private texture(s: Surface, input: FrameInput): Picture {
    const gl = this.gl;
    const media = s.source.type === "media" ? input.media?.frame(s.id) ?? null : null;
    const key = media ? `media:${media.key}` : sourceKey(s);
    let e = this.textures.get(key);
    const fresh = !e;
    if (!e) {
      const tex = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, media?.video ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR);
      let canvas: HTMLCanvasElement | null = null;
      if (s.source.type !== "vdj" && !media) { canvas = document.createElement("canvas"); canvas.width = canvas.height = SIZE; }
      e = { tex, canvas, stamp: -1, seen: 0, w: SIZE, h: SIZE }; this.textures.set(key, e);
    }
    gl.bindTexture(gl.TEXTURE_2D, e.tex);
    if (e.seen === this.frame) return e;
    e.seen = this.frame;
    const upload = (src: TexImageSource, mip = true) => { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); if (mip) gl.generateMipmap(gl.TEXTURE_2D); };
    if (media) {
      if (fresh || e.stamp !== media.version) { upload(media.el, !media.video); e.stamp = media.version; e.w = media.w; e.h = media.h; }
    } else if (s.source.type === "vdj") {
      const own = s.source.visual ? input.visual?.(s.source.visual) ?? null : null;
      const c = s.source.visual ? own?.canvas ?? null : input.programCanvas, version = own ? own.version : input.programVersion;
      if (c && c.width && (fresh || e.stamp !== version)) { upload(c); e.stamp = version; e.w = c.width; e.h = c.height; }
      else if (!c && (fresh || e.stamp !== -2)) { const p = s.source.visual ? placeholder("VDJ visual", "loading or unavailable") : placeholder("VDJ Program", "not running"); upload(p); e.stamp = -2; e.w = p.width; e.h = p.height; }
    } else if (fresh || (ANIMATED.has(s.source.type) && s.source.speed > 0)) {
      drawSource(e.canvas!.getContext("2d")!, s, input.time * s.source.speed, input.beat); upload(e.canvas!);
    }
    return e;
  }
  render(project: MappingProject, input: FrameInput): void {
    const gl = this.gl; if (gl.isContextLost()) return;
    this.frame++;
    gl.activeTexture(gl.TEXTURE0);
    this.renderEffects(project, input);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    for (const s of project.surfaces) {
      if (!s.visible || s.opacity <= 0) continue;
      const m = modulationFor(s, input.signals ?? ZERO_SIGNALS, input.intensity ?? 1);
      const isEffect = s.source.type === "effect";
      if (isEffect && effectById(s.source.effect).kind === "outline") { this.drawOutline(project, s, input, s.opacity * m.alpha); continue; }
      const mesh = surfaceMesh(s); if (!mesh.indices.length) continue;
      let picture: Picture = { w: FX_SIZE, h: FX_SIZE };
      gl.useProgram(this.program); gl.enable(gl.BLEND); gl.uniform1i(this.u.uTex!, 0);
      if (isEffect) gl.bindTexture(gl.TEXTURE_2D, this.target(effectKey(s.source), true).tex); else picture = this.texture(s, input);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indices);
      gl.enableVertexAttribArray(this.attrs.pos); gl.enableVertexAttribArray(this.attrs.uvq);
      gl.vertexAttribPointer(this.attrs.pos, 2, gl.FLOAT, false, 20, 0); gl.vertexAttribPointer(this.attrs.uvq, 3, gl.FLOAT, false, 20, 8);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(mesh.vertices.flatMap((v) => [v.x, v.y, v.u, v.v, v.q])), gl.STREAM_DRAW);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(mesh.indices), gl.STREAM_DRAW);
      const cut = s.source.type === "cutout";
      // Aspect handling compares the chosen part of the picture with the surface as it sits in the output frame.
      const src = s.source, chosen = bounds(src.input), box = bounds(s.points);
      const sourceAspect = (chosen.w * picture.w) / Math.max(1e-6, chosen.h * picture.h);
      const surfaceAspect = (box.w * project.output.width) / Math.max(1e-6, box.h * project.output.height);
      const real = src.type === "vdj" || src.type === "media";
      const [fx, fy] = fitFactors(sourceAspect, surfaceAspect, real ? src.fit : "stretch", src.scale * m.zoom);
      gl.uniformMatrix3fv(this.u.uInput!, true, homography(src.input));
      gl.uniform2f(this.u.uFit!, fx, fy);
      gl.uniform2f(this.u.uFlip!, src.flipX ? 1 : 0, src.flipY ? 1 : 0);
      gl.uniform1i(this.u.uMask!, MASKS[s.mask.shape]); gl.uniform1f(this.u.uFeather!, s.mask.feather); gl.uniform1i(this.u.uInvert!, s.mask.invert ? 1 : 0);
      gl.uniform1f(this.u.uOpacity!, s.opacity * m.alpha); gl.uniform1f(this.u.uBright!, project.brightness); gl.uniform1i(this.u.uCut!, cut ? 1 : 0);
      const poly = s.mask.shape === "custom" && s.mask.points.length >= 3;
      if (s.mask.shape === "custom" && !poly) gl.uniform1i(this.u.uMask!, 0);
      if (poly) { gl.uniform2fv(this.u.uPoly!, s.mask.points.flatMap((p) => [p.x, p.y])); gl.uniform1i(this.u.uPolyN!, s.mask.points.length); }
      const c = s.colour; gl.uniform4f(this.u.uCol!, c.brightness * m.bright, c.contrast, c.saturation, c.hue + m.hue); gl.uniform1f(this.u.uGamma!, c.gamma);
      gl.blendEquation(!cut && s.blend === "lighten" ? gl.MAX : gl.FUNC_ADD);
      if (cut || s.blend === "normal") gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      else if (s.blend === "add" || s.blend === "lighten") gl.blendFunc(gl.ONE, gl.ONE);
      else if (s.blend === "multiply") gl.blendFunc(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA);
      else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
      gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0);
      gl.blendEquation(gl.FUNC_ADD);
    }
    for (const [key, t] of this.targets) if (this.frame - t.seen > 90) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); this.targets.delete(key); }
    for (const [key, e] of this.textures) if (this.frame - e.seen > 90) { gl.deleteTexture(e.tex); this.textures.delete(key); }
  }
  dispose(): void {
    this.canvas.removeEventListener("webglcontextlost", this.lost); this.canvas.removeEventListener("webglcontextrestored", this.restored);
    for (const e of this.textures.values()) this.gl.deleteTexture(e.tex);
    this.textures.clear();
    for (const t of this.targets.values()) { this.gl.deleteTexture(t.tex); this.gl.deleteFramebuffer(t.fbo); }
    for (const f of this.fx.values()) if (f) this.gl.deleteProgram(f.program);
    this.targets.clear(); this.fx.clear(); this.gl.deleteBuffer(this.quad); this.gl.deleteBuffer(this.strip); this.gl.deleteBuffer(this.buffer); this.gl.deleteBuffer(this.indices); this.gl.deleteProgram(this.program);
  }
}

const holders = new Map<string, HTMLCanvasElement>();
/** What a VDJ surface shows before there is a picture for it. */
function placeholder(title: string, detail: string): HTMLCanvasElement {
  const had = holders.get(title); if (had) return had;
  const holder = document.createElement("canvas"); holders.set(title, holder); holder.width = 640; holder.height = 360;
  const x = holder.getContext("2d")!; x.fillStyle = "#10131c"; x.fillRect(0, 0, 640, 360); x.strokeStyle = "#2d8cff"; x.lineWidth = 6; x.strokeRect(3, 3, 634, 354);
  x.fillStyle = "#e8ebf1"; x.textAlign = "center"; x.font = "bold 46px system-ui"; x.fillText(title, 320, 170); x.font = "26px system-ui"; x.fillStyle = "#8a93a4"; x.fillText(detail, 320, 220);
  return holder;
}
