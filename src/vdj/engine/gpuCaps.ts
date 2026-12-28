/**
 * GPU capability detection and classification (V1.2F). The classifier is pure; `probeWebGL` reads a WebGL context.
 * Classification is a *recommendation about quality ceilings*, never a promise of performance. Unknown GPUs are Basic, not Standard.
 */
export type GpuClass = "unsupported" | "basic" | "standard" | "enhanced";
export interface GpuProbe {
  webgl2: boolean;
  renderer: string | null;
  vendor: string | null;
  softwareRenderer: boolean;
  maxTextureSize: number;
  maxRenderbufferSize: number;
  maxViewport: number;
  floatRenderTargets: boolean;
  antialias: boolean;
  /** Measured, when a micro-benchmark has run (ms per 1080p full-screen shader frame). */
  benchmarkMs: number | null;
}
export interface GpuClassification {
  cls: GpuClass;
  maxLevel: "minimal" | "low" | "standard" | "high";
  reasons: string[];
  /** What was measured vs inferred. */
  basis: "measured" | "inferred";
}

const SOFTWARE = /swiftshader|llvmpipe|software|microsoft basic render|warp|softpipe/i;
export function isSoftwareRenderer(r: string | null): boolean { return !!r && SOFTWARE.test(r); }

export function classifyGpu(p: GpuProbe): GpuClassification {
  const reasons: string[] = [];
  if (!p.webgl2) return { cls: "unsupported", maxLevel: "minimal", reasons: ["WebGL2 unavailable"], basis: "inferred" };
  if (p.softwareRenderer) return { cls: "unsupported", maxLevel: "minimal", reasons: [`software renderer (${p.renderer})`], basis: "inferred" };
  if (p.maxTextureSize < 4096) reasons.push(`max texture ${p.maxTextureSize} < 4096`);
  if (p.maxViewport < 1920) reasons.push(`max viewport ${p.maxViewport} < 1920`);
  if (reasons.length) return { cls: "basic", maxLevel: "low", reasons, basis: "inferred" };
  if (p.benchmarkMs !== null) {
    // Frame budget at 60 fps is 16.7 ms; leave headroom for the rest of the app.
    if (p.benchmarkMs <= 4) return { cls: "enhanced", maxLevel: "high", reasons: [`1080p shader frame ${p.benchmarkMs.toFixed(1)} ms`], basis: "measured" };
    if (p.benchmarkMs <= 10) return { cls: "standard", maxLevel: "standard", reasons: [`1080p shader frame ${p.benchmarkMs.toFixed(1)} ms`], basis: "measured" };
    return { cls: "basic", maxLevel: "low", reasons: [`1080p shader frame ${p.benchmarkMs.toFixed(1)} ms`], basis: "measured" };
  }
  // No measurement: WebGL2 hardware renderer with adequate limits is Standard at most, never Enhanced.
  return { cls: "standard", maxLevel: "standard", reasons: ["hardware WebGL2 with adequate limits; not benchmarked"], basis: "inferred" };
}

/** Read capabilities from a WebGL context-like object (kept structural so it can be unit-tested with a fake). */
export interface GlLike {
  getParameter(p: number): unknown;
  getExtension(n: string): unknown;
  getContextAttributes?(): { antialias?: boolean } | null;
  MAX_TEXTURE_SIZE: number;
  MAX_RENDERBUFFER_SIZE: number;
  MAX_VIEWPORT_DIMS: number;
}
export function probeWebGL(gl: GlLike | null, webgl2: boolean, benchmarkMs: number | null = null): GpuProbe {
  if (!gl) return { webgl2: false, renderer: null, vendor: null, softwareRenderer: false, maxTextureSize: 0, maxRenderbufferSize: 0, maxViewport: 0, floatRenderTargets: false, antialias: false, benchmarkMs };
  const dbg = gl.getExtension("WEBGL_debug_renderer_info") as { UNMASKED_RENDERER_WEBGL: number; UNMASKED_VENDOR_WEBGL: number } | null;
  const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : null;
  const vendor = dbg ? String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL)) : null;
  const vp = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as ArrayLike<number> | null;
  return {
    webgl2,
    renderer,
    vendor,
    softwareRenderer: isSoftwareRenderer(renderer),
    maxTextureSize: Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 0,
    maxRenderbufferSize: Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || 0,
    maxViewport: vp ? Math.min(vp[0], vp[1]) : 0,
    floatRenderTargets: !!gl.getExtension("EXT_color_buffer_float"),
    antialias: !!gl.getContextAttributes?.()?.antialias,
    benchmarkMs,
  };
}
