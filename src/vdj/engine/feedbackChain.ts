/**
 * Genuine frame-feedback render chain (CV2A). Owned by ThreeRenderer; contains no scene logic.
 *
 * Resources (all bounded, all owned here): two ping-pong feedback targets, two optional bloom targets (downsampled), four shader programs and one quad.
 * Targets are allocated lazily on the first feedback frame and re-allocated (and therefore cleared) only when their size/type changes; they are never
 * allocated per frame. `release()` disposes everything and is called when the feedback visual stops being drawn (scene change, blackout, stop),
 * on context loss/re-init and on dispose, so nothing outlives the owning visualiser and stale history can never reappear.
 */
import * as THREE from "three";
import type { ProgramDraw } from "./scenes";
import { QUAD_VERT } from "../presets/shaders";
import { BLOOM_H_FRAG, BLOOM_V_FRAG, FB_COMPOSITE_FRAG, FB_STEP_FRAG, ORG_STEP_FRAG, COSMIC_STEP_FRAG, SRCFB_STEP_FRAG, GRID_LIMIT_FRAG, GRID_MEASURE_FRAG, LP_FRAG } from "../presets/feedbackShaders";

type U = Record<string, THREE.IUniform>;
function setU(u: U, k: string, v: number | number[] | Float32Array): void {
  const slot = u[k]; if (!slot) return;
  const cur = slot.value as unknown;
  if (typeof v === "number") slot.value = v;
  else if (cur instanceof THREE.Vector2) cur.set(v[0], v[1]);
  else if (cur instanceof THREE.Vector3) cur.set(v[0], v[1], v[2]);
  else if (cur instanceof THREE.Vector4) cur.set(v[0], v[1], v[2], v[3]);
  else if (cur instanceof Float32Array) cur.set(v as ArrayLike<number>);
}

const GRID_W = 16, GRID_H = 9;
export interface FeedbackInfo { active: boolean; width: number; height: number; renderTargets: number; bloomWidth: number; bloomHeight: number; float: boolean; passesPerFrame: number }

export class FeedbackChain {
  private scene = new THREE.Scene();
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quad: THREE.Mesh;
  private step: THREE.ShaderMaterial;
  private stepOrg: THREE.ShaderMaterial;
  private stepCos: THREE.ShaderMaterial;
  private stepSrc: THREE.ShaderMaterial;
  /** Source target (CV2B.4): the directly drawn visualiser, when it uses source feedback. Same size as the feedback targets. */
  private src: THREE.WebGLRenderTarget | null = null;
  private lastProg = "";
  private bloomH: THREE.ShaderMaterial;
  private bloomV: THREE.ShaderMaterial;
  private comp: THREE.ShaderMaterial;
  private lpMat: THREE.ShaderMaterial;
  /** Presentation low-pass history (2 ping-pong targets): the displayed frame; never read by the feedback step. */
  private lp: THREE.WebGLRenderTarget[] = [];
  private lcur = 0;
  private gridMeasure: THREE.ShaderMaterial;
  private gridLimit: THREE.ShaderMaterial;
  /** Area-limiter protection grid (16 x 9 cells): measured means, and the two ping-pong limiter-state targets. Never feeds back into the creative history. */
  private grid: THREE.WebGLRenderTarget[] = [];
  private meas: THREE.WebGLRenderTarget | null = null;
  private gcur = 0;
  private rt: THREE.WebGLRenderTarget[] = [];
  private bl: THREE.WebGLRenderTarget[] = [];
  private cur = 0;
  private key = "";
  private floatOk: boolean;
  private lastPasses = 0;
  private lastReset = -1;

  constructor(private r: THREE.WebGLRenderer) {
    const ex = r.extensions;
    this.floatOk = ex.has("EXT_color_buffer_float") || ex.has("EXT_color_buffer_half_float");
    const f = (n: number) => new Float32Array(n);
    const mkStep = (frag: string) => new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader: frag, depthTest: false, depthWrite: false, uniforms: {
      uPrev: { value: null }, uRes: { value: new THREE.Vector2(1, 1) }, uTexel: { value: new THREE.Vector2(1, 1) }, uPhase: { value: 0 }, uAud: { value: new THREE.Vector4() }, uAud2: { value: new THREE.Vector4() },
      uPal: { value: f(24) }, uBright: { value: 0 }, uP: { value: f(48) }, uMod: { value: new THREE.Vector4() }, uVar: { value: 0 }, uSrc: { value: 0 }, uFb: { value: new THREE.Vector4() },
      uEvoA: { value: new THREE.Vector4() }, uEvoB: { value: new THREE.Vector4() }, uEvoC: { value: new THREE.Vector4() }, uCamA: { value: new THREE.Vector4() }, uCamB: { value: new THREE.Vector4(0, 0, 0, 1) }, uCen: { value: new Float32Array(64) }, uTrail: { value: new THREE.Vector4(0, 1, 0.7, 0.6) }, uTrailB: { value: new THREE.Vector4(0.9, 0, 0, 0) } } });
    this.stepSrc = new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader: SRCFB_STEP_FRAG, depthTest: false, depthWrite: false, uniforms: {
      uPrev: { value: null }, uSrcTex: { value: null }, uRes: { value: new THREE.Vector2(1, 1) }, uTexel: { value: new THREE.Vector2(1, 1) }, uPhase: { value: 0 }, uFb: { value: new THREE.Vector4() },
      uFbA: { value: new THREE.Vector4() }, uFbB: { value: new THREE.Vector4() }, uFbC: { value: new THREE.Vector4() } } });
    this.step = mkStep(FB_STEP_FRAG); this.stepOrg = mkStep(ORG_STEP_FRAG); this.stepCos = mkStep(COSMIC_STEP_FRAG);
    const blurU = () => ({ uSrc: { value: null }, uTexel: { value: new THREE.Vector2(1, 1) }, uBlur: { value: new THREE.Vector4() } });
    this.bloomH = new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader: BLOOM_H_FRAG, depthTest: false, depthWrite: false, uniforms: blurU() });
    this.bloomV = new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader: BLOOM_V_FRAG, depthTest: false, depthWrite: false, uniforms: blurU() });
    this.comp = new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader: FB_COMPOSITE_FRAG, depthTest: false, depthWrite: false, uniforms: {
      uTex: { value: null }, uBloom: { value: null }, uGrid: { value: null }, uBright: { value: 0 }, uBg: { value: new THREE.Vector3() }, uGlow: { value: new THREE.Vector4() }, uRes: { value: new THREE.Vector2(1, 1) } } });
    this.lpMat = new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader: LP_FRAG, depthTest: false, depthWrite: false, uniforms: { uCur: { value: null }, uLpPrev: { value: null }, uFb: { value: new THREE.Vector4() } } });
    this.gridMeasure = new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader: GRID_MEASURE_FRAG, depthTest: false, depthWrite: false, uniforms: { uTex: { value: null }, uCell: { value: new THREE.Vector2(1, 1) } } });
    this.gridLimit = new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader: GRID_LIMIT_FRAG, depthTest: false, depthWrite: false, uniforms: { uMeas: { value: null }, uGridPrev: { value: null }, uFb: { value: new THREE.Vector4() }, uBright: { value: 0 } } });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.step);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  private makeGridTarget(float: boolean): THREE.WebGLRenderTarget {
    return new THREE.WebGLRenderTarget(GRID_W, GRID_H, { type: float ? THREE.HalfFloatType : THREE.UnsignedByteType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, depthBuffer: false, stencilBuffer: false, generateMipmaps: false });
  }
  private makeTarget(w: number, h: number, float: boolean): THREE.WebGLRenderTarget {
    const t = new THREE.WebGLRenderTarget(w, h, { type: float ? THREE.HalfFloatType : THREE.UnsignedByteType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.MirroredRepeatWrapping, wrapT: THREE.MirroredRepeatWrapping, depthBuffer: false, stencilBuffer: false, generateMipmaps: false });
    return t;
  }
  private clear(t: THREE.WebGLRenderTarget): void {
    this.r.setRenderTarget(t); this.r.setClearColor(0x000000, 0.5); this.r.clear(true, false, false); this.r.setRenderTarget(null); // alpha 0.5 = "no direction, no hold" in the per-pixel reversal-hold state
  }
  private disposeTargets(): void { for (const t of [...(this.src ? [this.src] : []), ...this.rt, ...this.bl, ...this.lp, ...this.grid, ...(this.meas ? [this.meas] : [])]) t.dispose(); this.rt = []; this.bl = []; this.grid = []; this.lp = []; this.lcur = 0; this.meas = null; this.src = null; this.gcur = 0; this.key = ""; this.cur = 0; }

  private ensure(w: number, h: number, scale: number, bloomScale: number, wantBloom: boolean): void {
    const tw = Math.max(16, Math.round(w * scale)), th = Math.max(16, Math.round(h * scale));
    const bw = Math.max(8, Math.round(w * bloomScale)), bh = Math.max(8, Math.round(h * bloomScale));
    const key = `${tw}x${th}:${this.floatOk}`;
    if (key !== this.key || this.rt.length !== 2) {
      this.disposeTargets();
      this.rt = [this.makeTarget(tw, th, this.floatOk), this.makeTarget(tw, th, this.floatOk)];
      this.clear(this.rt[0]); this.clear(this.rt[1]);
      this.lp = [this.makeTarget(tw, th, this.floatOk), this.makeTarget(tw, th, this.floatOk)]; this.clear(this.lp[0]); this.clear(this.lp[1]); this.lcur = 0;
      this.grid = [this.makeGridTarget(this.floatOk), this.makeGridTarget(this.floatOk)]; this.meas = this.makeGridTarget(this.floatOk); this.clear(this.grid[0]); this.clear(this.grid[1]); this.gcur = 0;
      this.key = key; this.cur = 0; this.lastReset = -1;
    }
    if (wantBloom) {
      const b0 = this.bl[0];
      if (!b0 || b0.width !== bw || b0.height !== bh) {
        for (const t of this.bl) t.dispose();
        this.bl = [this.makeTarget(bw, bh, this.floatOk), this.makeTarget(bw, bh, this.floatOk)];
      }
    } else if (this.bl.length) { for (const t of this.bl) t.dispose(); this.bl = []; } // glow off: the bloom buffers are released immediately
  }

  /** Clear the feedback history (restart / variation change / seed change). */
  reset(): void { if (this.rt.length === 2) { this.clear(this.rt[0]); this.clear(this.rt[1]); this.cur = 0; for (const g of this.grid) this.clear(g); this.gcur = 0; for (const t of this.lp) this.clear(t); this.lcur = 0; } }

  /** Render target for a directly drawn visualiser that uses source feedback (sized like the feedback targets; created lazily, released with them). */
  sourceTarget(w: number, h: number, scale: number): THREE.WebGLRenderTarget {
    const sc = Math.max(0.25, Math.min(1, scale));
    this.ensure(w, h, sc, 0.5, false);
    const tw = Math.max(16, Math.round(w * sc)), th = Math.max(16, Math.round(h * sc));
    if (!this.src || this.src.width !== tw || this.src.height !== th) {
      this.src?.dispose();
      this.src = new THREE.WebGLRenderTarget(tw, th, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, depthBuffer: false, stencilBuffer: false, generateMipmaps: false });
    }
    return this.src;
  }

  draw(pr: ProgramDraw, w: number, h: number): void {
    const u = pr.uniforms;
    const num = (k: string, d = 0) => { const v = u[k]; return typeof v === "number" && Number.isFinite(v) ? v : d; };
    const scale = Math.max(0.25, Math.min(1, num("uFbScale", 1)));
    const bloomScale = Math.max(0.125, Math.min(0.5, num("uBloomScale", 0.5)));
    const glow = num("uGlowOn", 0) > 0.5;
    const srcId0 = num("uSrc", 0);
    this.ensure(w, h, scale, bloomScale, glow);
    const resetTok = num("uResetTok", 0);
    if (this.lastReset >= 0 && resetTok !== this.lastReset) this.reset();
    this.lastReset = resetTok;

    if (srcId0 > 2.5 && pr.id !== this.lastProg) this.reset();   // a different source visualiser never inherits the previous one's history
    this.lastProg = pr.id;
    const read = this.rt[this.cur], write = this.rt[1 - this.cur];
    const srcId = srcId0; const stepMat = srcId > 2.5 ? this.stepSrc : srcId > 1.5 ? this.stepCos : srcId > 0.5 ? this.stepOrg : this.step;
    const su = stepMat.uniforms;
    for (const [k, v] of Object.entries(u)) setU(su, k, v);
    su.uPrev.value = read.texture;
    if (srcId > 2.5) su.uSrcTex.value = this.src?.texture ?? null;
    (su.uFb.value as THREE.Vector4).w = this.floatOk ? 0 : 1;
    setU(su, "uTexel", [1 / write.width, 1 / write.height]);
    this.quad.material = stepMat;
    this.r.setRenderTarget(write); this.r.render(this.scene, this.cam);
    this.cur = 1 - this.cur;
    let passes = 1;

    // Presentation low-pass: the displayed frame follows the creative frame through a first-order filter at the profile flash rate (history untouched).
    if (this.lp.length === 2) {
      const lu = this.lpMat.uniforms;
      lu.uCur.value = this.rt[this.cur].texture; lu.uLpPrev.value = this.lp[this.lcur].texture; setU(lu, "uFb", (u.uFb as number[] | undefined) ?? [0.016, 4, 2, 0]);
      this.quad.material = this.lpMat; this.r.setRenderTarget(this.lp[1 - this.lcur]); this.r.render(this.scene, this.cam);
      this.lcur = 1 - this.lcur; passes += 1;
    }
    const shown = (): THREE.Texture => (this.lp.length === 2 ? this.lp[this.lcur].texture : this.rt[this.cur].texture);
    // Protection grid: measure the creative frame, then limit the cell means (flash rate + slew). The result only scales the PRESENTED image; it never writes into the feedback history.
    if (this.meas && this.grid.length === 2) {
      const gm = this.gridMeasure.uniforms;
      gm.uTex.value = shown(); setU(gm, "uCell", [1 / GRID_W, 1 / GRID_H]);
      this.quad.material = this.gridMeasure; this.r.setRenderTarget(this.meas); this.r.render(this.scene, this.cam);
      const gl = this.gridLimit.uniforms;
      gl.uMeas.value = this.meas.texture; gl.uGridPrev.value = this.grid[this.gcur].texture; setU(gl, "uFb", (u.uFb as number[] | undefined) ?? [0.016, 4, 2, 0]); setU(gl, "uBright", num("uBright"));
      this.quad.material = this.gridLimit; this.r.setRenderTarget(this.grid[1 - this.gcur]); this.r.render(this.scene, this.cam);
      this.gcur = 1 - this.gcur; passes += 2;
    }

    let bloomTex: THREE.Texture | null = null;
    if (glow && this.bl.length === 2) {
      const lowQ = num("uBloomTaps", 1) < 0.5 ? 0 : 1;
      const thr = num("uBloomThr", 0.35), rad = num("uBloomRad", 1);
      const bh = this.bloomH.uniforms, bv = this.bloomV.uniforms;
      bh.uSrc.value = shown(); setU(bh, "uTexel", [1 / this.rt[this.cur].width, 1 / this.rt[this.cur].height]); setU(bh, "uBlur", [lowQ, rad, thr, 0]);
      this.quad.material = this.bloomH; this.r.setRenderTarget(this.bl[0]); this.r.render(this.scene, this.cam);
      bv.uSrc.value = this.bl[0].texture; setU(bv, "uTexel", [1 / this.bl[0].width, 1 / this.bl[0].height]); setU(bv, "uBlur", [lowQ, rad, 0, 0]);
      this.quad.material = this.bloomV; this.r.setRenderTarget(this.bl[1]); this.r.render(this.scene, this.cam);
      bloomTex = this.bl[1].texture; passes += 2;
    }

    const cu = this.comp.uniforms;
    cu.uTex.value = shown(); cu.uBloom.value = bloomTex; cu.uGrid.value = this.grid[this.gcur]?.texture ?? null;
    setU(cu, "uBright", num("uBright")); setU(cu, "uBg", (u.uBg as number[] | undefined) ?? [0, 0, 0]); setU(cu, "uGlow", [bloomTex ? 1 : 0, num("uGlowAmt", 0), srcId > 2.5 ? 1 : 0, 0]); setU(cu, "uRes", [w, h]);
    this.quad.material = this.comp;
    this.r.setRenderTarget(null); this.r.render(this.scene, this.cam);
    this.lastPasses = passes + 1;
  }

  info(): FeedbackInfo {
    const a = this.rt[0], b = this.bl[0];
    return { active: this.rt.length === 2, width: a?.width ?? 0, height: a?.height ?? 0, renderTargets: this.rt.length + this.bl.length + this.lp.length + this.grid.length + (this.meas ? 1 : 0), bloomWidth: b?.width ?? 0, bloomHeight: b?.height ?? 0, float: this.floatOk, passesPerFrame: this.lastPasses };
  }

  /** Free every GPU resource that holds frame history (targets). Programs stay for fast re-entry. */
  release(): void { this.disposeTargets(); this.lastPasses = 0; }

  dispose(): void {
    this.disposeTargets();
    this.quad.geometry.dispose(); this.step.dispose(); this.stepOrg.dispose(); this.stepCos.dispose(); this.stepSrc.dispose(); this.lpMat.dispose(); this.gridMeasure.dispose(); this.gridLimit.dispose(); this.bloomH.dispose(); this.bloomV.dispose(); this.comp.dispose();
    this.scene.clear();
  }
}
