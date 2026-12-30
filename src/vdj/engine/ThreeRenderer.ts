/**
 * Three.js adapter for the VDJ visual engine (V1.2B). Draws the engine's `Draw` description; contains no scene logic, no audio
 * access and no app state. Context loss is handled explicitly: `webglcontextlost` is prevented (so restoration can happen),
 * reported to the engine, and on restore the engine calls `init()` again, which rebuilds every GPU object.
 */
import * as THREE from "three";
import type { RenderState } from "../contracts/render";
import type { SceneRenderer } from "./engine";
import { MAX_PARTICLES, prng, type Draw } from "./scenes";
import { FRAGMENTS, GALAXY_FRAG, GALAXY_VERT, QUAD_VERT } from "../presets/shaders";
import { MAGNETIC_FRAG, MAGNETIC_VERT, RIBBON_FRAG, RIBBON_VERT } from "../presets/classicShaders";
import { MAGNETIC_MAX_PARTICLES, MAGNETIC_TRAIL_STEPS, RIBBON_MAX, RIBBON_SEGMENTS } from "../presets/registry";

import { FeedbackChain, type FeedbackInfo } from "./feedbackChain";

const MAX_ITEMS = 256;
const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const FRAG = `precision highp float; varying vec2 vUv; uniform float uFill; uniform int uLoops; uniform float uT; uniform vec3 uTint;
void main(){ float a = 0.0; for (int i = 0; i < 64; i++) { if (i >= uLoops) break; a += sin(vUv.x * float(i + 3) + uT) * cos(vUv.y * float(i + 5) - uT) * 0.01; }
  vec3 c = uTint * (uFill + a * uFill); gl_FragColor = vec4(c, 1.0); }`;

export class ThreeRenderer implements SceneRenderer {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private cam: THREE.OrthographicCamera | null = null;
  private quadMat: THREE.ShaderMaterial | null = null;
  private quad: THREE.Mesh | null = null;
  private items: THREE.InstancedMesh | null = null;
  private points: THREE.Points | null = null;
  private pointPos: Float32Array | null = null;
  private lostCb?: () => void;
  private restoredCb?: () => void;
  private disposed = false;
  private tmp = new THREE.Object3D();
  private col = new THREE.Color();
  private listeners: [string, EventListener][] = [];
  private progMats = new Map<string, THREE.ShaderMaterial>();
  private progMeshes = new Map<string, THREE.Object3D>();
  private galaxyGeo: THREE.BufferGeometry | null = null;
  private galaxySeed = NaN;
  private magGeo: THREE.BufferGeometry | null = null;
  private magSeed = NaN;
  private ribGeo: THREE.BufferGeometry | null = null;
  private shaderError: string | null = null;
  private progScene: THREE.Scene | null = null;
  private fb: FeedbackChain | null = null;

  constructor(readonly canvas: HTMLCanvasElement | OffscreenCanvas, private opts: { antialias?: boolean } = {}) {}

  onContextLost(cb: () => void): void { this.lostCb = cb; }
  onContextRestored(cb: () => void): void { this.restoredCb = cb; }

  init(): void {
    this.teardownGl(false);
    const r = new THREE.WebGLRenderer({ canvas: this.canvas as HTMLCanvasElement, antialias: !!this.opts.antialias, alpha: false, powerPreference: "high-performance", preserveDrawingBuffer: false });
    r.setClearColor(0x000000, 1);
    this.renderer = r;
    this.shaderError = null;
    (r.debug as unknown as { onShaderError: unknown }).onShaderError = (_gl: unknown, _p: unknown, vs: { type: number }, fs: { type: number }) => { this.shaderError = `shader compile/link failed (${vs ? "vs" : ""}${fs ? "fs" : ""})`; };
    const el = this.canvas as unknown as EventTarget;
    if (!this.listeners.length) {
      const lost: EventListener = (e) => { e.preventDefault(); this.lostCb?.(); };
      const restored: EventListener = () => this.restoredCb?.();
      el.addEventListener("webglcontextlost", lost);
      el.addEventListener("webglcontextrestored", restored);
      this.listeners = [["webglcontextlost", lost], ["webglcontextrestored", restored]];
    }
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quadMat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, depthTest: false, depthWrite: false, uniforms: { uFill: { value: 0 }, uLoops: { value: 0 }, uT: { value: 0 }, uTint: { value: new THREE.Color(1, 1, 1) } } });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.quadMat);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    this.items = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ vertexColors: false }), MAX_ITEMS);
    this.items.count = 0;
    this.items.frustumCulled = false;
    this.scene.add(this.items);
    const pg = new THREE.BufferGeometry();
    this.pointPos = new Float32Array(MAX_PARTICLES * 3);
    pg.setAttribute("position", new THREE.BufferAttribute(this.pointPos, 3));
    this.points = new THREE.Points(pg, new THREE.PointsMaterial({ size: 2, sizeAttenuation: false, color: 0xffffff }));
    this.points.frustumCulled = false;
    this.scene.add(this.points);
  }

  resize(width: number, height: number): void {
    this.renderer?.setPixelRatio(1);
    this.renderer?.setSize(width, height, false);
  }

  private uniformsFor(nP = 8): Record<string, THREE.IUniform> {
    const f = (n: number) => new Float32Array(n);
    return { uRes: { value: new THREE.Vector2(1, 1) }, uPhase: { value: 0 }, uSpec: { value: f(64) }, uPeak: { value: f(64) }, uAud: { value: new THREE.Vector4() }, uAud2: { value: new THREE.Vector4() }, uPal: { value: f(24) }, uBg: { value: new THREE.Vector3() }, uBright: { value: 0 }, uP: { value: f(nP) }, uMod: { value: new THREE.Vector4() }, uVar: { value: 0 }, uCamA: { value: new THREE.Vector4(0, 0, 0, 0) }, uCamB: { value: new THREE.Vector4(0, 0.55, 0, 1) }, uForm: { value: new THREE.Vector4() }, uFxA: { value: new THREE.Vector4() }, uFxB: { value: new THREE.Vector4() }, uFxC: { value: new THREE.Vector4(0, 0, 1, 0.3) }, uMagA: { value: new THREE.Vector4(0.4, 1, 0, 7) }, uMagB: { value: new THREE.Vector4(1, 0.1, 0, 1) }, uMagC: { value: new THREE.Vector4(0, 1, 0.4, 1) }, uMagD: { value: new THREE.Vector4(0, 0, 2, 1) }, uMagE: { value: new THREE.Vector4(0.5, 0.5, 0.2, 0) } };
  }

  private setUniform(u: Record<string, THREE.IUniform>, k: string, v: number | number[] | Float32Array): void {
    const slot = u[k];
    if (!slot) return;
    const cur = slot.value as unknown;
    if (typeof v === "number") slot.value = v;
    else if (cur instanceof THREE.Vector2) cur.set(v[0], v[1]);
    else if (cur instanceof THREE.Vector3) cur.set(v[0], v[1], v[2]);
    else if (cur instanceof THREE.Vector4) cur.set(v[0], v[1], v[2], v[3]);
    else if (cur instanceof Float32Array) cur.set(v as ArrayLike<number>);
  }

  private drawProgram(d: Draw, s: RenderState): void {
    const pr = d.program!;
    if (!this.renderer || !this.cam) throw new Error("renderer not initialised");
    if (pr.kind === "feedback") {
      for (const o of [this.quad, this.items, this.points]) if (o) o.visible = false;
      if (!this.fb) this.fb = new FeedbackChain(this.renderer);
      const sz = this.renderer.getSize(new THREE.Vector2());
      this.fb.draw(pr, sz.x, sz.y);
      void s;
      if (this.shaderError) throw new Error(this.shaderError);
      return;
    }
    const srcFb = typeof pr.uniforms.uSrc === "number" && pr.uniforms.uSrc > 2.5;   // source feedback (CV2B.4): Magnetic Universe, Liquid Light, Harmonic Ribbons draw into a target that the feedback chain then carries forward
    if (!srcFb) this.fb?.release(); // any non-feedback frame frees the feedback history
    let scene = this.progScene;
    if (!scene) scene = this.progScene = new THREE.Scene();
    let obj = this.progMeshes.get(pr.id);
    if (!obj) {
      if (pr.id === "magnetic") {
        // One vertex per (particle, trail sample); seeds are deterministic and generated once. Vertex count is fixed at the maximum, drawRange limits it.
        const mat = new THREE.ShaderMaterial({ vertexShader: MAGNETIC_VERT, fragmentShader: MAGNETIC_FRAG, transparent: true, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, uniforms: this.uniformsFor(24) });
        this.progMats.set(pr.id, mat);
        const n = MAGNETIC_MAX_PARTICLES * MAGNETIC_TRAIL_STEPS;
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
        g.setAttribute("aSeed", new THREE.BufferAttribute(new Float32Array(n * 4), 4));
        this.magSeed = NaN;
        this.magGeo = g;
        const pts = new THREE.Points(g, mat);
        pts.frustumCulled = false;
        obj = pts;
      } else if (pr.kind === "ribbons") {
        const mat = new THREE.ShaderMaterial({ vertexShader: RIBBON_VERT, fragmentShader: RIBBON_FRAG, transparent: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthTest: false, depthWrite: false, uniforms: this.uniformsFor(24) });
        this.progMats.set(pr.id, mat);
        const vp = (RIBBON_SEGMENTS + 1) * 2;
        const g = new THREE.BufferGeometry();
        const rib = new Float32Array(RIBBON_MAX * vp * 3);
        const idx = new Uint32Array(RIBBON_MAX * RIBBON_SEGMENTS * 6);
        for (let k = 0; k < RIBBON_MAX; k++) {
          for (let j = 0; j <= RIBBON_SEGMENTS; j++) for (let sd = 0; sd < 2; sd++) { const o = ((k * (RIBBON_SEGMENTS + 1) + j) * 2 + sd) * 3; rib[o] = k; rib[o + 1] = j / RIBBON_SEGMENTS; rib[o + 2] = sd ? 1 : -1; }
          for (let j = 0; j < RIBBON_SEGMENTS; j++) {
            const a = (k * (RIBBON_SEGMENTS + 1) + j) * 2, o = (k * RIBBON_SEGMENTS + j) * 6;
            idx[o] = a; idx[o + 1] = a + 1; idx[o + 2] = a + 2; idx[o + 3] = a + 1; idx[o + 4] = a + 3; idx[o + 5] = a + 2;
          }
        }
        g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(RIBBON_MAX * vp * 3), 3));
        g.setAttribute("aRib", new THREE.BufferAttribute(rib, 3));
        g.setIndex(new THREE.BufferAttribute(idx, 1));
        this.ribGeo = g;
        const m = new THREE.Mesh(g, mat);
        m.frustumCulled = false;
        obj = m;
      } else if (pr.kind === "quad") {
        const frag = FRAGMENTS[pr.id];
        if (!frag) throw new Error(`unknown program ${pr.id}`);
        const mat = new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader: frag, depthTest: false, depthWrite: false, uniforms: this.uniformsFor(pr.id === "liquid" ? 24 : 8) });
        this.progMats.set(pr.id, mat);
        const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
        m.frustumCulled = false;
        obj = m;
      } else {
        const mat = new THREE.ShaderMaterial({ vertexShader: GALAXY_VERT, fragmentShader: GALAXY_FRAG, transparent: true, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, uniforms: this.uniformsFor() });
        this.progMats.set(pr.id, mat);
        const g = (this.galaxyGeo = new THREE.BufferGeometry());
        g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3));
        g.setAttribute("aSeed", new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3));
        this.galaxySeed = NaN;
        const pts = new THREE.Points(g, mat);
        pts.frustumCulled = false;
        obj = pts;
      }
      scene.add(obj);
      this.progMeshes.set(pr.id, obj);
    }
    for (const [id, o] of this.progMeshes) o.visible = id === pr.id;
    const mat = this.progMats.get(pr.id)!;
    for (const [k, v] of Object.entries(pr.uniforms)) this.setUniform(mat.uniforms, k, v);
    if (pr.id === "magnetic" && this.magGeo) {
      const seed = pr.seed ?? 1;
      if (seed !== this.magSeed) {
        const a = this.magGeo.getAttribute("aSeed") as THREE.BufferAttribute;
        const arr = a.array as Float32Array;
        const r = prng(seed);
        for (let i = 0; i < MAGNETIC_MAX_PARTICLES; i++) { const r1 = r(), r2 = r(), r3 = r(); for (let j = 0; j < MAGNETIC_TRAIL_STEPS; j++) { const o = (i * MAGNETIC_TRAIL_STEPS + j) * 4; arr[o] = r1; arr[o + 1] = r2; arr[o + 2] = r3; arr[o + 3] = j / MAGNETIC_TRAIL_STEPS; } }
        a.needsUpdate = true;
        this.magSeed = seed;
      }
      this.magGeo.setDrawRange(0, Math.max(0, Math.min(MAGNETIC_MAX_PARTICLES, Math.floor(pr.count))) * MAGNETIC_TRAIL_STEPS);
    } else if (pr.kind === "ribbons" && this.ribGeo) {
      this.ribGeo.setDrawRange(0, Math.max(1, Math.min(RIBBON_MAX, Math.floor(pr.count))) * RIBBON_SEGMENTS * 6);
    } else if (pr.kind === "points" && this.galaxyGeo) {
      const seed = pr.seed ?? 1;
      if (seed !== this.galaxySeed) {
        const arr = (this.galaxyGeo.getAttribute("aSeed") as THREE.BufferAttribute).array as Float32Array;
        const r = prng(seed);
        for (let i = 0; i < arr.length; i++) arr[i] = r();
        (this.galaxyGeo.getAttribute("aSeed") as THREE.BufferAttribute).needsUpdate = true;
        this.galaxySeed = seed;
      }
      this.galaxyGeo.setDrawRange(0, Math.max(0, Math.min(MAX_PARTICLES, Math.floor(pr.count))));
    }
    if (srcFb) {
      if (!this.fb) this.fb = new FeedbackChain(this.renderer);
      const sz = this.renderer.getSize(new THREE.Vector2());
      const sc = Math.max(0.25, Math.min(1, typeof pr.uniforms.uFbScale === "number" ? pr.uniforms.uFbScale : 1));
      const tgt = this.fb.sourceTarget(sz.x, sz.y, sc);
      this.setUniform(mat.uniforms, "uRes", [tgt.width, tgt.height]);   // the visualiser sees the (scaled) target as its own screen, so point sizes and aspect stay consistent
      this.setUniform(mat.uniforms, "uBg", [0, 0, 0]);                  // background and brightness are applied once, at presentation
      this.setUniform(mat.uniforms, "uBright", 1);
      for (const o of [this.quad, this.items, this.points]) if (o) o.visible = false;
      this.renderer.setRenderTarget(tgt);
      this.renderer.setClearColor(0x000000, 1);
      this.renderer.clear(true, false, false);
      this.renderer.render(scene, this.cam);
      this.renderer.setRenderTarget(null);
      this.fb.draw(pr, sz.x, sz.y);
      if (this.shaderError) throw new Error(this.shaderError);
      return;
    }
    const bg = pr.uniforms.uBg as number[] | undefined;
    this.renderer.setClearColor(bg ? new THREE.Color().setRGB(bg[0], bg[1], bg[2], THREE.LinearSRGBColorSpace) : new THREE.Color(0, 0, 0), 1);
    for (const o of [this.quad, this.items, this.points]) if (o) o.visible = false;
    void s;
    this.renderer.render(scene, this.cam);
    if (this.shaderError) throw new Error(this.shaderError);
  }

  render(d: Draw, s: RenderState, dtS: number): void {
    if (d.program) return this.drawProgram(d, s);
    this.fb?.release(); // blackout / engineering scenes: no feedback history is kept
    for (const o of this.progMeshes.values()) o.visible = false;
    this.renderer?.setClearColor(0x000000, 1);
    if (!this.renderer || !this.scene || !this.cam || !this.quadMat || !this.items || !this.points || !this.pointPos) throw new Error("renderer not initialised");
    const tint = new THREE.Color().setHSL(((s.palette.hue % 360) + 360) % 360 / 360, s.palette.saturation, 0.5);
    this.quadMat.uniforms.uFill.value = d.fill;
    this.quadMat.uniforms.uLoops.value = d.shaderLoops;
    this.quadMat.uniforms.uT.value = s.animT;
    (this.quadMat.uniforms.uTint.value as THREE.Color).copy(tint);
    this.quad!.visible = d.fill > 0;
    const n = Math.min(d.items.length, MAX_ITEMS);
    this.items.count = n;
    const aspect = s.quality.width / s.quality.height;
    for (let i = 0; i < n; i++) {
      const it = d.items[i];
      this.tmp.position.set(it.x, it.y * aspect, 0.1);
      this.tmp.rotation.z = it.r;
      this.tmp.scale.set(it.s, it.s * aspect, 1);
      this.tmp.updateMatrix();
      this.items.setMatrixAt(i, this.tmp.matrix);
      this.items.setColorAt(i, this.col.copy(tint).multiplyScalar(Math.max(0, Math.min(1, it.l))));
    }
    this.items.instanceMatrix.needsUpdate = true;
    if (this.items.instanceColor) this.items.instanceColor.needsUpdate = true;
    this.items.visible = n > 0;
    const pc = Math.min(d.particleCount, MAX_PARTICLES);
    const pp = this.pointPos;
    for (let i = 0; i < pc; i++) {
      const a = (i * 2.399963 + s.animT * 0.05) % (Math.PI * 2);
      const rr = Math.sqrt(i / Math.max(1, pc));
      pp[i * 3] = Math.cos(a) * rr;
      pp[i * 3 + 1] = Math.sin(a) * rr;
      pp[i * 3 + 2] = 0.2;
    }
    this.points.geometry.setDrawRange(0, pc);
    (this.points.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = pc > 0;
    this.points.visible = pc > 0;
    (this.points.material as THREE.PointsMaterial).color.copy(tint).multiplyScalar(Math.min(1, s.safety.brightness));
    void dtS;
    this.renderer.render(this.scene, this.cam);
  }

  resourceCounts(): Record<string, number> {
    const i = this.renderer?.info;
    const f = this.fb?.info();
    return i ? { geometries: i.memory.geometries, textures: i.memory.textures, programs: i.programs?.length ?? 0, renderTargets: f?.renderTargets ?? 0 } : { geometries: 0, textures: 0, programs: 0, renderTargets: 0 };
  }
  /** Feedback pipeline measurements (null while no feedback visual is drawn). */
  feedbackInfo(): FeedbackInfo | null { const f = this.fb?.info(); return f && f.active ? f : null; }

  private teardownGl(final: boolean): void {
    this.fb?.dispose(); this.fb = null;
    this.quad?.geometry.dispose();
    this.quadMat?.dispose();
    this.items?.geometry.dispose();
    (this.items?.material as THREE.Material | undefined)?.dispose();
    this.items?.dispose();
    this.points?.geometry.dispose();
    (this.points?.material as THREE.Material | undefined)?.dispose();
    for (const m of this.progMats.values()) m.dispose();
    for (const o of this.progMeshes.values()) (o as THREE.Mesh).geometry?.dispose();
    this.progMats.clear(); this.progMeshes.clear(); this.galaxyGeo = null; this.magGeo = null; this.ribGeo = null; this.progScene?.clear(); this.progScene = null;
    this.scene?.clear();
    this.quad = null; this.quadMat = null; this.items = null; this.points = null; this.scene = null; this.cam = null; this.pointPos = null;
    if (this.renderer) {
      this.renderer.dispose();
      if (final) this.renderer.forceContextLoss();
      this.renderer = null;
    }
  }

  /** keepContext: the canvas will be reused (Stop → Start), so the WebGL context must not be force-lost. */
  dispose(keepContext = false): void {
    if (this.disposed) return;
    this.disposed = true;
    const el = this.canvas as unknown as EventTarget;
    for (const [n, f] of this.listeners) el.removeEventListener(n, f);
    this.listeners = [];
    this.teardownGl(!keepContext);
  }
}
