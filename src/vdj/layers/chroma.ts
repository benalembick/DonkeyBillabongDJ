/**
 * Creative Studio WP3: chroma key. `keyPixel` is the reference maths (used by tests and as the CPU fallback); the GPU path runs the same
 * formula in a small WebGL fragment shader on a private offscreen canvas, so keying a 1080p layer costs a texture upload and one draw.
 *
 * Distance is measured in the CbCr plane (luminance-independent), so shadows on a green screen still key out.
 */
import type { ChromaKey } from "./types";

const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / Math.max(1e-6, b - a))); return t * t * (3 - 2 * t); };
const cbcr = (r: number, g: number, b: number): [number, number] => [-0.168736 * r - 0.331264 * g + 0.5 * b, 0.5 * r - 0.418688 * g - 0.081312 * b];
const hex = (h: string): [number, number, number] => { const n = parseInt(h.slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };

/** r,g,b,a in 0..1 (straight alpha in, straight alpha out). */
export function keyPixel(r: number, g: number, b: number, a: number, k: Pick<ChromaKey, "key" | "tolerance" | "softness" | "spill" | "invert">): [number, number, number, number] {
  const [kr, kg, kb] = hex(k.key); const [kcb, kcr] = cbcr(kr, kg, kb); const [cb, cr] = cbcr(r, g, b);
  const d = Math.hypot(cb - kcb, cr - kcr) / 0.7071;                     // 0 = identical chroma, ~1 = opposite
  const lo = k.tolerance * 0.8, hi = lo + k.softness * 0.8 + 0.001;
  let alpha = smooth(lo, hi, d); if (k.invert) alpha = 1 - alpha;
  const edge = k.spill * (1 - smooth(hi, hi + 0.25, d));                  // pull key-colour spill off the pixels that remain
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  return [r + (y - r) * edge, g + (y - g) * edge, b + (y - b) * edge, a * alpha];
}

const VS = `attribute vec2 p;varying vec2 v;void main(){v=vec2((p.x+1.)/2.,(1.-p.y)/2.);gl_Position=vec4(p,0.,1.);}`;
const FS = `precision mediump float;varying vec2 v;uniform sampler2D t;uniform vec3 key;uniform vec4 prm;uniform float inv;
vec2 cc(vec3 c){return vec2(-0.168736*c.r-0.331264*c.g+0.5*c.b,0.5*c.r-0.418688*c.g-0.081312*c.b);}
void main(){vec4 s=texture2D(t,v);vec3 c=s.a>0.0?s.rgb/s.a:vec3(0.);float d=length(cc(c)-cc(key))/0.7071;float lo=prm.x*0.8;float hi=lo+prm.y*0.8+0.001;
float a=smoothstep(lo,hi,d);if(inv>0.5)a=1.-a;float e=prm.z*(1.-smoothstep(hi,hi+0.25,d));float y=dot(c,vec3(0.299,0.587,0.114));c=mix(c,vec3(y),e);float al=s.a*a;gl_FragColor=vec4(c*al,al);}`;

interface Gl { canvas: HTMLCanvasElement; gl: WebGLRenderingContext; tex: WebGLTexture; loc: { key: WebGLUniformLocation; prm: WebGLUniformLocation; inv: WebGLUniformLocation } }
let gpu: Gl | null | undefined;
function init(): Gl | null {
  if (gpu !== undefined) return gpu;
  try {
    const canvas = document.createElement("canvas"); canvas.width = 16; canvas.height = 16;
    const gl = canvas.getContext("webgl", { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false, alpha: true }) as WebGLRenderingContext | null; if (!gl) throw new Error("no webgl");
    const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error("shader"); return s; };
    const pr = gl.createProgram()!; gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr); if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error("link");
    gl.useProgram(pr);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const pl = gl.getAttribLocation(pr, "p"); gl.enableVertexAttribArray(pl); gl.vertexAttribPointer(pl, 2, gl.FLOAT, false, 0, 0);
    const tex = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gpu = { canvas, gl, tex, loc: { key: gl.getUniformLocation(pr, "key")!, prm: gl.getUniformLocation(pr, "prm")!, inv: gl.getUniformLocation(pr, "inv")! } };
  } catch { gpu = null; }
  return gpu;
}

let cpuCanvas: HTMLCanvasElement | null = null;
/** Key `src` (a w×h canvas) and return a canvas holding the keyed picture (valid until the next call), or null when keying is unavailable (the caller then draws nothing: fail closed is wrong for a cosmetic effect, so the caller draws the un-keyed picture instead). */
export function chromaKey(src: HTMLCanvasElement, k: ChromaKey): HTMLCanvasElement | null {
  const g = init();
  if (g) {
    try {
      const { gl, canvas } = g; if (canvas.width !== src.width || canvas.height !== src.height) { canvas.width = src.width; canvas.height = src.height; }
      gl.viewport(0, 0, canvas.width, canvas.height); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
      gl.bindTexture(gl.TEXTURE_2D, g.tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      const [r, gg, b] = hex(k.key); gl.uniform3f(g.loc.key, r, gg, b); gl.uniform4f(g.loc.prm, k.tolerance, k.softness, k.spill, 0); gl.uniform1f(g.loc.inv, k.invert ? 1 : 0);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return canvas;
    } catch { gpu = null; }
  }
  try {
    const w = src.width, h = src.height; if (w * h > 1280 * 720) return null;      // CPU fallback is bounded
    cpuCanvas ??= document.createElement("canvas"); cpuCanvas.width = w; cpuCanvas.height = h;
    const sc = src.getContext("2d"); const dc = cpuCanvas.getContext("2d"); if (!sc || !dc) return null;
    const img = sc.getImageData(0, 0, w, h), d = img.data;
    for (let i = 0; i < d.length; i += 4) { if (d[i + 3] === 0) continue; const [r, g2, b, a] = keyPixel(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255, d[i + 3] / 255, k); d[i] = r * 255; d[i + 1] = g2 * 255; d[i + 2] = b * 255; d[i + 3] = a * 255; }
    dc.putImageData(img, 0, 0); return cpuCanvas;
  } catch { return null; }
}
