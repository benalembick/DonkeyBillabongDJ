/**
 * GLSL for the six factory presets (V1.4C). Original code written for this project; no third-party shader is used.
 * One fragment program per preset (a full-screen quad), plus a vertex+fragment program for the particle galaxy. All share one
 * uniform block so the renderer contract and the engine stay preset-agnostic.
 *
 * Safety by construction: no shader flips colour or luminance on its own. Every audio-driven brightness change reaches the shader
 * as an already-governed value (uAud2.x, see runtime.ts), colours come from a continuous gradient, line widths have a floor
 * and ring/stripe counts are bounded. Final brightness is multiplied once (uBright) after everything else.
 */
export const COMMON_UNIFORMS = ["uRes", "uPhase", "uSpec", "uPeak", "uAud", "uAud2", "uPal", "uBg", "uBright", "uP", "uMod", "uVar"] as const;

const HEAD = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform vec2 uRes;
uniform float uPhase;      // animation phase (seconds, already scaled by speed; monotonic; frame-rate independent)
uniform float uSpec[64];   // display spectrum 0..1 (smoothed)
uniform float uPeak[64];   // held peaks 0..1
uniform vec4 uAud;         // bass, mid, treble, level (smoothed 0..1)
uniform vec4 uAud2;        // governed beat pulse 0..1, beat/bar wave 0..1 (smooth), transient 0..1, silent 0/1
uniform float uPal[24];    // 8 LINEAR rgb stops
uniform vec3 uBg;          // LINEAR background
uniform float uBright;     // final brightness (safety-capped)
uniform float uP[8];       // preset parameters, packed in the order the preset declares
uniform vec4 uMod;         // reactivity outputs: scale, rotation, distortion, camera (0..1)
uniform float uVar;        // variation index
const float TAU = 6.2831853;
vec3 palAt(float t){
  t = clamp(t, 0.0, 1.0) * 7.0;
  int i = int(floor(t)); if (i > 6) i = 6;
  float f = t - float(i);
  vec3 a = vec3(uPal[i*3], uPal[i*3+1], uPal[i*3+2]);
  vec3 b = vec3(uPal[i*3+3], uPal[i*3+4], uPal[i*3+5]);
  return mix(a, b, f);
}
vec3 palLoop(float t){ return palAt(abs(fract(t) * 2.0 - 1.0)); } // ping-pong: continuous, never jumps
float specAt(float x){
  float k = clamp(x, 0.0, 1.0) * 63.0; int i = int(floor(k)); int j = min(i + 1, 63);
  return mix(uSpec[i], uSpec[j], k - float(i));
}
float peakAt(float x){ int i = int(clamp(x, 0.0, 1.0) * 63.0); return uPeak[i]; }
vec3 enc(vec3 c){ c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0/2.4)) - 0.055, step(vec3(0.0031308), c)); }
float hash21(vec2 p){ p = mod(p, 289.0); vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1,0)), f.x), mix(hash21(i + vec2(0,1)), hash21(i + vec2(1,1)), f.x), f.y);
}
vec2 aspectP(){ return (vUv - 0.5) * vec2(uRes.x / uRes.y, 1.0); }
void finish(vec3 col){ gl_FragColor = vec4(enc(col * uBright), 1.0); }
`;

export const QUAD_VERT = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/** uP: 0 bars, 1 gap, 2 peak marker, 3 height, 4 gradient mode (0 height, 1 index), 5 baseline */
const BARS = HEAD + /* glsl */ `
void main(){
  float N = max(4.0, uP[0]);
  float x = vUv.x * N; float i = floor(x); float fx = fract(x);
  float gap = uP[1] * 0.5;
  float inBar = step(gap, fx) * step(fx, 1.0 - gap);
  float u = (i + 0.5) / N;
  float sp = specAt(u), pk = max(peakAt(u), sp);
  float mirrored = (uVar > 0.5 && uVar < 1.5) ? 1.0 : 0.0;
  float neon = (uVar > 1.5 && uVar < 2.5) ? 1.0 : 0.0;
  float minimal = (uVar > 2.5) ? 1.0 : 0.0;
  float yy = mirrored > 0.5 ? abs(vUv.y - 0.5) * 2.0 : vUv.y;
  float base = mirrored > 0.5 ? 0.0 : uP[5];
  float h = sp * uP[3] * (1.0 + 0.10 * uMod.x);
  float top = base + h;
  float inside = step(base, yy) * step(yy, top);
  float g = uP[4] > 0.5 ? u : clamp((yy - base) / max(0.05, uP[3]), 0.0, 1.0);
  vec3 c = minimal > 0.5 ? palAt(0.75) : palAt(g);
  vec3 col = uBg + c * inside * inBar * (0.55 + 0.45 * uAud2.x);
  float peakLine = step(abs(yy - (base + pk * uP[3])), 0.002 + uP[2] * 0.004) * inBar * step(0.02, pk);
  col += palAt(0.95) * peakLine * 0.9;
  if (neon > 0.5) {
    float d = max(0.0, yy - top);
    float glow = exp(-d * 18.0) * inBar * step(base, yy) * sp;
    col += c * glow * 0.45;
  }
  finish(col);
}`;

/** uP: 0 radius, 1 segments, 2 rings, 3 amplitude, 4 thickness, 5 rotation speed */
const CIRCULAR = HEAD + /* glsl */ `
void main(){
  vec2 p = aspectP(); float r = length(p);
  float rot = uPhase * uP[5] * 0.25 + uMod.y * 0.15;
  float a = atan(p.y, p.x) + rot;
  float S = max(12.0, uP[1]);
  float ta = fract(a / TAU);
  float m = abs(ta * 2.0 - 1.0);                 // mirrored: bass at the seam, treble at the opposite side
  float seg = fract(fract(atan(p.y, p.x) / TAU) * S); float gap = 0.18;   // segment gaps do not rotate: rotating a fine pattern is a flicker source
  float inSeg = step(gap, seg) * step(seg, 1.0 - gap);
  float scaleMod = 1.0 + 0.035 * uAud2.x + 0.04 * uMod.x;
  float minimal = uVar > 2.5 ? 1.0 : 0.0;
  float solar = (uVar > 1.5 && uVar < 2.5) ? 1.0 : 0.0;
  float orbit = (uVar > 0.5 && uVar < 1.5) ? 1.0 : 0.0;
  float rings = minimal > 0.5 ? 1.0 : clamp(uP[2], 1.0, 3.0);
  vec3 col = uBg;
  for (int k = 0; k < 3; k++) {
    if (float(k) >= rings) break;
    float fk = float(k);
    float R = uP[0] * (1.0 + 0.38 * fk) * scaleMod;
    float off = orbit > 0.5 ? fk * 0.17 : 0.0;
    float amp = specAt(fract(m + off)) * uP[3] * 0.22 / (1.0 + 0.6 * fk);
    if (solar > 0.5) amp *= 1.6;
    float ext = step(R, r) * step(r, R + amp + uP[4] * 0.01);
    float ring = smoothstep(uP[4] * 0.012 + 0.004, 0.0, abs(r - R));
    vec3 c = palAt(clamp(m * 0.85 + fk * 0.15, 0.0, 1.0));
    col += c * (ext * inSeg * (0.7 + 0.3 * uAud2.x) + ring * 0.55);
    if (uVar < 0.5) col += c * exp(-max(0.0, r - R) * 9.0) * 0.12 * step(R, r) * (0.3 + uAud.x);
  }
  finish(col);
}`;

/** uP: 0 ring density, 1 sides (0 = circle), 2 travel, 3 glow, 4 twist, 5 line width.  Variations: 0 hexagonal, 1 circular, 2 retro grid, 3 deep space */
const TUNNEL = HEAD + /* glsl */ `
void main(){
  vec2 p = aspectP();
  float twist = (uVar > 1.5 && uVar < 2.5) ? 0.0 : uP[4] * uPhase * 0.08 + uMod.y * 0.1;
  float cs = cos(twist), sn = sin(twist); p = mat2(cs, -sn, sn, cs) * p;
  float r = length(p);
  float ang = atan(p.y, p.x);
  float lw = max(0.06, uP[5]);
  float travel = uPhase * uP[2] * (1.0 + 0.25 * uMod.x);
  vec3 col = uBg;
  float fog = smoothstep(0.10, 0.34, r);          // far/centre detail fades out: bounds the visible stripe count
  float glow = uP[3];
  if (uVar > 1.5 && uVar < 2.5) {                  // retro grid: floor and ceiling planes
    float py = max(0.03, abs(p.y));
    float zc = (0.45 / py) * uP[0];
    float gx = p.x / py * 0.9;
    float dz = abs(fract(zc - travel) - 0.5);
    float dx = abs(fract(gx) - 0.5);
    float wz = lw * 0.10, wx = lw * 0.06;
    float line = max(smoothstep(wz, 0.0, 0.5 - dz), smoothstep(wx, 0.0, 0.5 - dx));
    float f2 = smoothstep(0.03, 0.18, py);
    col += palAt(clamp(py * 1.6, 0.0, 1.0)) * line * f2 * (0.42 + 0.1 * uAud2.x);
    col += palAt(0.3) * exp(-py * 10.0) * 0.18;     // horizon glow
  } else {
    float n = uP[1];
    float metric = r;
    if (uVar < 0.5 && n > 2.5) {                    // polygon cross-section
      float sector = TAU / n;
      metric = r * cos(mod(ang + 3.14159, sector) - sector * 0.5);
    }
    float z = (3.3 * uP[0] / max(metric, 0.05)) - travel;
    float ringL = abs(fract(z) - 0.5);
    float ringV = smoothstep(lw * 0.5, 0.0, 0.5 - ringL);
    float sectors = max(3.0, n > 2.5 ? n * 2.0 : 12.0);
    float rl = abs(fract(ang * sectors / TAU) - 0.5);
    float radial = smoothstep(lw * 0.35, 0.0, 0.5 - rl);
    float depthT = clamp(floor(z + travel) * 0.13 + 0.12 * sin(uPhase * 0.2), 0.0, 1.0);
    vec3 c = palAt(clamp(depthT + 0.25 * uAud.z, 0.0, 1.0));
    col += c * (ringV * (0.82 + 0.15 * uAud2.x) + radial * 0.16 * (0.6 + 0.4 * uAud.y)) * fog;
    col += palAt(0.2) * exp(-metric * 5.0) * 0.10 * glow;
    if (uVar > 2.5) {                               // deep space: sparse stars behind the tunnel
      vec2 sp = floor((vUv * vec2(uRes.x / uRes.y, 1.0) + travel * 0.02) * 90.0);
      float h = hash21(sp);
      col += vec3(step(0.9965, h)) * 0.5 * fog * (0.6 + 0.4 * sin(uPhase + h * 60.0) * uAud.z);
    }
  }
  finish(col);
}`;

/** uP: 0 complexity (octaves), 1 warp, 2 scale, 3 flow.  Variations: 0 liquid, 1 aurora, 2 cosmic, 3 lava */
const PLASMA = HEAD + /* glsl */ `
float fbm(vec2 p, float oct){
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { if (float(i) >= oct) break; s += a * vnoise(p); p = p * 2.03 + 11.7; a *= 0.5; }
  return s;
}
void main(){
  vec2 p = aspectP();
  float t = uPhase * 0.12 * uP[3];
  float scale = uP[2] * (1.0 + 0.15 * uMod.x);
  if (uVar > 0.5 && uVar < 1.5) p = vec2(p.x * 0.7, p.y * 2.2 + 0.3 * sin(p.x * 3.0 + t));   // aurora: tall ribbons
  if (uVar > 1.5 && uVar < 2.5) { float a = atan(p.y, p.x) + length(p) * 2.0 + t; p = vec2(cos(a), sin(a)) * length(p) * 1.4; }
  vec2 q = p * scale;
  float oct = clamp(uP[0] + 1.0 * uAud.z, 1.0, 5.0);
  vec2 w = vec2(fbm(q + vec2(0.0, t), oct), fbm(q + vec2(5.2, 1.3) - t, oct));
  float disp = uP[1] * (0.6 + 1.2 * uAud.x * (0.5 + uMod.z)) ;
  float f = fbm(q + disp * (w - 0.5) * 2.0 + vec2(t * (1.0 + uAud.y), 0.0), oct);
  float lava = (uVar > 2.5) ? 1.0 : 0.0;
  f = lava > 0.5 ? smoothstep(0.25, 0.85, f) : f;
  vec3 c = palAt(clamp(f * 1.15, 0.0, 1.0));
  float body = 0.30 + 0.70 * f;                     // continuous: never inverts
  vec3 col = uBg + c * body * (0.80 + 0.20 * uAud2.x);
  if (uVar > 1.5 && uVar < 2.5) col += vec3(step(0.9975, hash21(floor(vUv * 220.0)))) * 0.35;
  finish(col);
}`;

/** uP: 0 symmetry, 1 rings, 2 complexity (layers), 3 line width, 4 shape sides.  Variations: 0 mandala, 1 polygon, 2 kaleidoscope, 3 minimal */
const GEOMETRIC = HEAD + /* glsl */ `
float polyDist(vec2 p, float n){
  float a = atan(p.y, p.x) + 3.14159; float s = TAU / n;
  return length(p) * cos(mod(a, s) - s * 0.5);
}
void main(){
  vec2 p = aspectP();
  float rot = uPhase * 0.06 + uMod.y * 0.12;
  float cs = cos(rot), sn = sin(rot); p = mat2(cs, -sn, sn, cs) * p;
  float sym = max(3.0, floor(uP[0] + 0.5));
  float beatScale = 1.0 + 0.03 * uAud2.x + 0.03 * uMod.x;
  float lw = max(0.02, uP[3]);
  vec3 col = uBg;
  float layers = (uVar > 2.5) ? 1.0 : clamp(uP[2], 1.0, 4.0);
  float rings = (uVar > 2.5) ? 2.0 : clamp(uP[1], 1.0, 8.0);
  for (int l = 0; l < 4; l++) {
    if (float(l) >= layers) break;
    float fl = float(l);
    vec2 q = p;
    if (uVar > 1.5 && uVar < 2.5) {                 // kaleidoscope: fold the angle into one wedge
      float a = atan(q.y, q.x); float w = TAU / sym; a = abs(mod(a, w) - w * 0.5);
      q = vec2(cos(a), sin(a)) * length(q);
    }
    float d;
    if (uVar < 0.5) { float a = atan(q.y, q.x); d = length(q) + 0.05 * cos(sym * a + uPhase * 0.2 + fl) * (1.0 + 0.5 * uAud.y); }
    else d = polyDist(q, max(3.0, uP[4] + (uVar > 2.5 ? 0.0 : fl)));
    d /= beatScale * (1.0 + 0.22 * fl);
    float k = d * rings * 1.6 - uPhase * 0.035 * (1.0 + 0.5 * uAud.x);
    float line = smoothstep(lw, 0.0, abs(fract(k) - 0.5) * 0.5);
    float fade = smoothstep(0.75, 0.15, d);
    col += palAt(clamp(0.2 + 0.25 * fl + d * 0.6, 0.0, 1.0)) * line * fade * (0.55 + 0.35 * uAud2.x) / (1.0 + 0.45 * fl);
  }
  finish(col);
}`;

import { LIQUID_FRAG } from "./classicShaders";
export const FRAGMENTS: Readonly<Record<string, string>> = Object.freeze({ bars: BARS, circular: CIRCULAR, tunnel: TUNNEL, plasma: PLASMA, geometric: GEOMETRIC, liquid: LIQUID_FRAG });

/** Particle galaxy: positions are computed in the vertex shader from per-particle seeds (no CPU position updates).
 *  uP: 0 density gain, 1 arms, 2 twist, 3 size, 4 spread, 5 camera.  Variations: 0 spiral, 1 nebula, 2 starfield, 3 orbital */
export const GALAXY_VERT = /* glsl */ `
precision highp float;
attribute vec3 aSeed;
uniform vec2 uRes; uniform float uPhase; uniform vec4 uAud; uniform vec4 uAud2; uniform float uPal[24];
uniform float uP[8]; uniform vec4 uMod; uniform float uVar;
varying vec3 vCol; varying float vAlpha;
const float TAU = 6.2831853;
vec3 palAt(float t){
  t = clamp(t, 0.0, 1.0) * 7.0; int i = int(floor(t)); if (i > 6) i = 6; float f = t - float(i);
  return mix(vec3(uPal[i*3], uPal[i*3+1], uPal[i*3+2]), vec3(uPal[i*3+3], uPal[i*3+4], uPal[i*3+5]), f);
}
void main(){
  float u = aSeed.x, v = aSeed.y, w = aSeed.z;
  float arms = max(1.0, floor(uP[1] + 0.5));
  float R = pow(u, 0.62);
  float theta; vec3 pos;
  float spread = uP[4];
  if (uVar < 0.5) {                                   // spiral
    theta = floor(v * arms) / arms * TAU + R * uP[2] * 3.0 + uPhase * 0.08 * (1.25 - R);
    float j = (w - 0.5) * 0.35 * spread * (1.1 - R * 0.6);
    pos = vec3((R + j) * cos(theta), (fract(w * 7.13) - 0.5) * 0.10 * spread, (R + j) * sin(theta));
  } else if (uVar < 1.5) {                            // nebula: broad, soft cloud
    theta = v * TAU + uPhase * 0.03;
    float rr = pow(u, 0.9) * (0.6 + 0.5 * w);
    pos = vec3(rr * cos(theta), (w - 0.5) * 0.55 * spread, rr * sin(theta));
  } else if (uVar < 2.5) {                            // starfield: slow outward drift, wraps smoothly
    float zf = fract(u + uPhase * 0.004);
    pos = vec3((v - 0.5) * 2.2, (w - 0.5) * 1.4, (zf - 0.5) * 2.4);
    R = zf;
  } else {                                            // orbital: concentric tilted rings
    float ring = floor(u * 5.0) / 5.0 + 0.12;
    theta = v * TAU + uPhase * (0.25 + 0.5 * (1.0 - ring)) * 0.07;
    pos = vec3(ring * cos(theta), (w - 0.5) * 0.04 * spread + sin(theta * 2.0 + ring * 7.0) * 0.05, ring * sin(theta));
    R = ring;
  }
  float expand = 1.0 + 0.06 * uAud.x * (0.6 + uMod.x) + 0.02 * uAud2.x;   // bass breathing (smoothed)
  if (uVar > 1.5) expand = 1.0 + (expand - 1.0) * 0.3;   // starfield: a field of points that never breathes much
  pos.xz *= expand;
  pos.y += 0.04 * sin(uPhase * 0.7 + R * 6.0) * (0.3 + uAud.y);            // mid-frequency drift
  float cam = uP[5];
  float yaw = uPhase * 0.05 * cam + uMod.w * 0.2, pitch = 0.75 + 0.1 * sin(uPhase * 0.03) * cam;
  float cy = cos(yaw), sy = sin(yaw), cp = cos(pitch), sp = sin(pitch);
  vec3 q = vec3(cy * pos.x - sy * pos.z, pos.y, sy * pos.x + cy * pos.z);
  q = vec3(q.x, cp * q.y - sp * q.z, sp * q.y + cp * q.z);
  float zc = q.z + 2.6;
  float aspect = uRes.x / uRes.y;
  gl_Position = vec4(q.x * 1.9 / zc / aspect, q.y * 1.9 / zc, 0.0, 1.0);
  float tw = 0.75 + 0.25 * sin(uPhase * 2.0 + w * 50.0) * (0.4 + uAud.z);   // treble sparkle, bounded 0.5..1.0
  gl_PointSize = max(1.6, uP[3] * 2.0 * (uRes.y / 720.0) * (1.4 / zc) * (0.6 + 0.6 * w));
  vCol = palAt(clamp(0.25 + R * 0.75 + 0.1 * w, 0.0, 1.0)) * tw * 2.4;
  vAlpha = 0.9 * uP[0];
}`;
export const GALAXY_FRAG = /* glsl */ `
precision highp float;
varying vec3 vCol; varying float vAlpha; uniform float uBright;
vec3 enc(vec3 c){ c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0/2.4)) - 0.055, step(vec3(0.0031308), c)); }
void main(){
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.0, d);
  gl_FragColor = vec4(enc(vCol * uBright) * a * vAlpha, 1.0);
}`;
