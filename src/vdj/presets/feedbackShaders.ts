/**
 * GLSL for the genuine frame-feedback pipeline (CV2A). Original code for this project.
 *
 * Pipeline per frame (see engine/feedbackChain.ts):  step (previous frame -> transformed, decayed, injected with the procedural source,
 * per-pixel luminance-slew limited -> new frame)  ->  optional bloom (downsampled separable blur of the bright part)  ->  composite to screen.
 *
 * Stability and protection by construction:
 *  - Source is composited with "over": out = prev * retention * (1 - a) + c * a, which is bounded by the source colour (<= 1) for any retention <= 1,
 *    so feedback cannot accumulate or blow up however strong the settings.
 *  - Retention is exp(-ln2 * dt / halfLife): frame-rate independent. dt is clamped by the runtime (stalls never jump).
 *  - FINAL-OUTPUT PER-PIXEL PROTECTION (in the step pass, on the frame that is displayed): a reversal hold (flash-rate limiter, alpha channel state) and: each pixel's linear value may change by at most
 *    (profile maxLuminanceSlewPerSec * dt) from the same pixel in the previous frame, whatever caused the change (source, spatial transform, glow).
 *    This bounds the temporal luminance change of every displayed pixel, which is what the flash-rate/area measurements count.
 *  - Audio reaches luminance only through the already-governed beat pulse x "Brightness response". Movement terms use the smoothed band values.
 *  - Final brightness (uBright, safety-capped, zero in blackout) is applied once in the composite pass.
 */
const PAL = /* glsl */ `
vec3 palAt(float t){
  t = clamp(t, 0.0, 1.0) * 7.0; int i = int(floor(t)); if (i > 6) i = 6; float f = t - float(i);
  return mix(vec3(uPal[i*3], uPal[i*3+1], uPal[i*3+2]), vec3(uPal[i*3+3], uPal[i*3+4], uPal[i*3+5]), f);
}
vec3 palLoop(float t){ return palAt(abs(fract(t) * 2.0 - 1.0)); }
`;
const NOISE = /* glsl */ `
float hash21(vec2 p){ p = mod(p, 289.0); vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0,0.0)), f.x), mix(hash21(i + vec2(0.0,1.0)), hash21(i + vec2(1.0,1.0)), f.x), f.y); }
vec2 curl(vec2 p, float t){
  float e = 0.05;
  float a = vn(p + vec2(0.0, e) + t) - vn(p - vec2(0.0, e) + t);
  float b = vn(p + vec2(e, 0.0) + t) - vn(p - vec2(e, 0.0) + t);
  return vec2(a, -b) / (2.0 * e);
}
`;

/**
 * Feedback step. uP slots (see registry feedbackParams): 0 feedback amount, 1 persistence, 2 rotation, 3 zoom, 4 drift, 5 drift direction, 6 swirl,
 * 7 distortion, 8 turbulence, 9 pattern scale, 10 complexity, 11 symmetry, 12 colour progression, 13 glow, 14 glow radius, 15 bloom threshold,
 * 16 diffusion, 17 trail colour shift, 18 evolution amount, 19 (unused), 20 bass, 21 mid, 22 treble, 23 beat, 24 onset, 25 brightness response, 26 movement scale
 * uEvoA: rotation, distortion, colour, direction offsets; uEvoB: the four source-pattern weights; uEvoC: scale offset, complexity offset.
 */
const STEP_HEAD = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uPrev;
uniform vec2 uRes; uniform vec2 uTexel;
uniform float uPhase; uniform vec4 uAud; uniform vec4 uAud2; uniform float uPal[24]; uniform float uBright;
uniform float uP[48]; uniform float uSrc; uniform vec4 uMod; uniform float uVar; uniform vec4 uFb; uniform vec4 uEvoA; uniform vec4 uEvoB; uniform vec4 uEvoC; uniform vec4 uCamA; uniform vec4 uCamB; uniform float uCen[64]; uniform vec4 uTrail; uniform vec4 uTrailB;
const float TAU = 6.2831853;
` + PAL + NOISE + /* glsl */ `
vec2 rot2(vec2 p, float a){ float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
float fbmC(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * vn(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }
float fbmL(vec2 p){ return 0.667 * vn(p) + 0.333 * vn(p * 2.03 + 7.1); }
vec3 hueRot(vec3 c, float a){ // rotation about the grey axis (Rodrigues), keeps luminance approximately
  const vec3 k = vec3(0.57735027);
  float ca = cos(a), sa = sin(a);
  return c * ca + cross(k, c) * sa + k * dot(k, c) * (1.0 - ca);
}
// ── Electric Organism source (CV2B.2): recursive branching as a fold-based tree distance field ──
// Each level draws one filament segment (gaussian falloff by distance) and then moves the pixel into the child frame: fold the two children onto one (abs y), translate
// to the segment tip, rotate by the branch angle (+ curvature/twist animation), rescale by the length ratio. So a pixel evaluates a whole hierarchy (trunk -> branches
// -> sub-branches ...) in <= 8 iterations: deterministic, no geometry rebuilt per frame, bounded cost. Arms repeat the tree around the centre; optional ring links
// join neighbouring arms (network look); an optional second layer at another scale gives depth.
// uP: 9 size, 10 levels, 11 arms, 12 colour progression, 19 breathing, 27 branch angle, 28 length ratio, 29 filament thickness, 30 growth, 31 growth speed, 32 curvature,
// 33 twist, 34 links, 35 depth layer.  uEvoB: formation modifiers (angle, ratio, curvature, links) around 1.
vec2 orgCam(vec2 p, float par){
  vec2 c = p - uCamA.xy * 0.16 * par;
  c = rot2(c, uCamB.z + uCamB.x * 0.5 * par);
  float tilt = clamp(1.0 + 0.5 * (c.x * sin(uCamB.x * 1.2) + c.y * sin(uCamB.y * 1.2)) * par, 0.5, 2.0);
  return c / tilt * uCamB.w * (1.0 - clamp(uCamA.z * 0.04, -0.4, 0.4));
}
// WP7: per-branch hash (stable for a given evolution seed, arm and path through the tree). asym = uP[36] (branch independence), stagger = uP[37] (independent growth timing); both 0 = the symmetric structure of earlier releases.
float orgH(float a, float b){ return fract(sin(a * 12.9898 + b * 78.233 + uEvoC.z * 0.731) * 43758.5453); }
float tn0(float tp, float lenk){ float x = clamp(tp / max(lenk, 1e-3), 0.0, 1.0); return x; }
// energy pulses travelling along the branch paths (root-to-tip, tip-to-root, alternating by arm, or both): a train of soft fronts in branch-distance units
float orgPulse(float D, float armId, float tt, float mid){
  if (uCen[39] < 0.5) return 0.0;
  float dirS = uCen[44] < 0.5 ? 1.0 : (uCen[44] < 1.5 ? -1.0 : (orgH(armId, 7.0) > 0.5 ? 1.0 : -1.0));
  float spd = uCen[40] * (1.0 + uCen[45] * 0.8 * clamp(mid, 0.0, 1.5));
  float per = max(1.2, 4.0 / max(uCen[42], 0.1)), len = max(uCen[41], 0.05) * 1.4, h = orgH(armId, 3.0) * 0.37;
  float q1 = fract((D - dirS * tt * spd * 0.9) / per + h);
  float e = exp(-pow((q1 - 0.5) * per / len, 2.0));
  if (uCen[44] > 2.5) { float q2 = fract((D + tt * spd * 0.9) / per + h); e = max(e, exp(-pow((q2 - 0.5) * per / len, 2.0))); }
  return e * uCen[43];
}
vec4 orgArm(float a0, float rs, float tt, float hue0, float wMul, vec3 aud, vec2 ev, float armId){
  float bass = aud.x, mid = aud.y, treb = aud.z;
  float armsF = max(1.0, floor(uP[11] + 0.5));
  float depthF = clamp(uP[10] + uEvoC.y * uP[18] * 1.5, 2.0, 8.0);
  float gProg = clamp(uP[30] * (0.78 + 0.22 * sin(tt * uP[31] * 0.4)) + uAud2.x * uP[23] * 0.12, 0.12, 1.0);
  float vd = depthF * gProg;
  vec2 z = vec2(cos(a0), sin(a0)) * rs;
  float ratio = clamp(uP[28] * (1.0 + 0.12 * (uEvoB.y - 1.0)), 0.45, 0.92);
  float spread = uP[27] * (1.0 + 0.5 * (uEvoB.x - 1.0)) + uAud2.z * uP[24] * 0.25;
  float aE = uCen[26], aT = uCen[27];                                              // musical accent (CPU: bounded envelope and type); position, growth and hue only
  if (aE > 0.001 && aT > 4.5) spread *= 1.0 + aE * 0.35;                           // organic bloom: the structure opens out, then relaxes
  float curv = uP[32] * (1.0 + 0.6 * (uEvoB.z - 1.0)) * (1.0 + 0.3 * min(mid, 2.0));
  float L = 0.36 * (1.0 + 0.35 * bass);
  float lw = uP[29] * wMul * (1.0 - 0.4 * clamp(treb, 0.0, 1.0));
  float acc = 0.0; vec3 accC = vec3(0.0); float sc = 1.0;
  float asym = clamp(uP[36], 0.0, 1.0), stag = clamp(uP[37], 0.0, 1.0) * 1.2;
  float pid = 0.0, lf = 1.0, hS = 0.0;
  for (int k = 0; k < 8; k++) {
    float fk = float(k);
    if (fk >= depthF) break;
    float vdb = depthF * clamp(gProg * (1.0 + stag) - stag * hS, 0.0, 1.0);     // each branch grows on its own schedule; at full growth every branch is complete
    float vis = clamp(vdb - fk, 0.0, 1.0);
    float lenk = L * vis * lf;
    z.y -= clamp(curv * 0.55, 0.0, 1.1) * sin(uAud2.y * 0.5 + fk * 1.9 + ev.x) * z.x * z.x;        // bend each segment into an arc (domain warp: children follow the bend)
    float tp = clamp(z.x, 0.0, lenk);
    float d = length(z - vec2(tp, 0.0)) * sc;
    float hT = orgH(pid + armId * 263.0, fk + 73.0), hN = orgH(pid + armId * 263.0, fk + 131.0), hN2 = orgH(pid + armId * 263.0, fk + 151.0);
    float Dp = fk + tn0(tp, lenk);                                                        // distance from the root measured in branch units: the coordinate energy and colour travel along
    float tn = tn0(tp, lenk);
    float th0 = lw * pow(0.74, fk) * (1.0 + asym * 0.7 * (hT - 0.5)) + 0.0012;     // independent branches also differ in thickness
    th0 *= 1.0 + uCen[52] * 1.1 * (hT - 0.5) + uCen[52] * 0.3 * sin(tn * 5.0 + hN * 6.283);   // Thickness variation: each branch has its own base thickness, and thickness also varies along it
    th0 *= 1.0 + uCen[54] * 0.35 * clamp(bass, 0.0, 1.5) * (0.4 + hN);                            // musical thickness response (per branch phase)
    float th = th0 * 3.4 * mix(1.25, 1.0 - uCen[53] * 0.87, tn * tn * (3.0 - 2.0 * tn)) + 0.0008;      // limbs are thick at the base and taper towards the tip (a tapered, tentacle-like body)
    float body = 1.0 - smoothstep(th * 0.55, th * 1.35, d);                           // solid soft-edged body
    float cs = max(uCen[48], 0.05);
    float core = exp(-d * d / (2.0 * th * th * cs * cs));                                 // bright thin core along the limb (thickness and visibility are controls)
    float flowAmt = uCen[46];
    float band = 0.5 + 0.5 * sin(TAU * (Dp / max(uCen[50], 0.1) - tt * uCen[47] * (1.0 + uCen[51] * 0.6 * clamp(mid, 0.0, 1.5)) * 0.4 + hN));
    float flowK = mix(1.0, 0.25 + band * band * 1.5, flowAmt);                            // internal energy: bands travelling through the core from root to tip
    float pulseE = orgPulse(Dp, armId, tt, mid);
    float g = (min(1.0, 0.6 * body + uCen[49] * core * flowK) + pulseE * (0.55 * core + 0.25 * body)) * vis;
    float pulse = 0.7 + 0.3 * sin(TAU * (tp / max(L, 0.01) * 0.6 - tt * 0.25 * (0.5 + treb) + fk * 0.19));  // energy travelling along the branches (slow: no flashing)
    float tip = exp(-pow(length(z - vec2(lenk, 0.0)) * sc / (th * 2.2), 2.0)) * vis * step(vdb - 1.0, fk);
    float gg = g * pulse + tip * 0.7;
    // neural nodes: soft bodies with a luminous core, placed in the branch's own frame (so they stay attached as it grows, bends and retracts)
    float nodeG = 0.0, nodeCol = 0.0;
    if (uCen[31] > 0.5) {
      float place = uCen[36];
      float lastLv = step(depthF - 1.0, fk + 0.5);
      float wJ = (place < 0.5) ? step(hN2, 0.55) * (1.0 - lastLv) : (place < 1.5 ? 1.0 - lastLv : 0.0);
      float wT = (place < 0.5) ? lastLv : (place < 2.5 && place > 1.5 ? lastLv : 0.0);
      float wA = (place < 0.5) ? step(0.55, hN2) * (1.0 - lastLv) : (place > 2.5 && place < 3.5 ? 1.0 : 0.0);
      float wC = (place > 3.5 && fk < 0.5) ? 1.0 : 0.0;
      float xn = wA > 0.5 ? lenk * (0.3 + 0.4 * hN) : (wC > 0.5 ? 0.0 : lenk);
      float on = max(max(wJ, wT), max(wA, wC)) * step(hN, uCen[33] * (wC > 0.5 ? 2.0 : 1.0) * (fk > 1.5 ? 0.85 : 1.0));   // density: a node exists where its seeded hash is below the density (raising density adds nodes)
      float rn = 0.034 * uCen[32] * (0.55 + 0.9 * uCen[37] * hN2 + 0.45 * (1.0 - uCen[37])) * pow(0.85, fk) * (wC > 0.5 ? 2.4 : 1.0);
      float exp1 = 1.0 + uCen[38] * (0.5 * clamp(bass, 0.0, 1.5) * (0.6 + 0.8 * hN) + 0.45 * clamp(uAud2.x, 0.0, 1.0) * (0.4 + hN2) + 0.12 * clamp(treb, 0.0, 1.0) * sin(tt * 9.0 + hN * 40.0));   // expansion is geometric (bass, beat, treble), each node with its own phase
      rn *= exp1 * (1.0 + 0.15 * uCen[35] * sin(tt * 1.4 + hN * 6.283)) * smoothstep(0.55, 1.0, vis);
      float dn = length(z - vec2(xn, 0.0)) * sc;
      float nb = 1.0 - smoothstep(rn * 0.72, rn, dn);
      float nc = exp(-dn * dn / (2.0 * pow(rn * 0.38, 2.0) + 1e-7));
      float halo = exp(-dn * dn / (2.0 * pow(rn * 1.9, 2.0) + 1e-7)) * 0.32 * uCen[34];
      float nodePulse = orgPulse(fk + (wA > 0.5 ? 0.5 : 1.0) * step(0.5, 1.0 - wC), armId, tt, mid);
      nodeG = (min(1.0, 0.5 * nb + 0.95 * nc * (0.7 + 0.3 * uCen[34])) + halo) * (1.0 + 0.8 * nodePulse) * on;
      nodeCol = nc;
    }
    gg = min(gg, 1.3);
    acc = max(acc, max(gg, nodeG));
    float hueAcc = (aE > 0.001 && aT > 2.5 && aT < 3.5) ? aE * 0.28 * exp(-pow((fk + tp / max(L, 0.01) - uCen[25] * (depthF + 1.0) * uCen[28]) / 0.9, 2.0)) : 0.0;   // neural pulse: a hue accent travelling from the trunk to the tips
    float hueFlow = flowAmt * 0.22 * fract(Dp * 0.25 - tt * uCen[47] * 0.1) + pulseE * 0.1;   // colour moving from root to tip
    accC += palLoop(hue0 + fk * 0.11 + tp * 0.4 * sc + hueAcc + hueFlow + uCen[29] * (fk * 0.12 + tp * 0.3)) * gg;
    accC += palLoop(hue0 + fk * 0.11 + 0.16 * nodeCol + hueFlow) * nodeG;
    pid = pid * 2.0 + (z.y >= 0.0 ? 1.0 : 0.0);                                   // which child of the branch this pixel belongs to (the fold below merges the two children)
    z.y = abs(z.y);
    z -= vec2(lenk, 0.0);
    float hW = orgH(pid + armId * 263.0, fk + 89.0);
    float ang = spread + curv * sin(uAud2.y * 0.55 + fk * 1.7 + ev.x) * 0.18 + uP[33] * 0.22 * (1.0 + asym * 1.2 * (hW - 0.5)) * sin(fk * 2.3 + uAud2.y * 0.3 + ev.y + asym * hW * 6.28);   // twist differs per branch
    float hA = orgH(pid + armId * 263.0, fk + 1.0), hL = orgH(pid + armId * 263.0, fk + 17.0);
    ang *= 1.0 + asym * 0.7 * (hA * 2.0 - 1.0);                                   // this branch bends more or less than its sibling
    lf = 1.0 + asym * 0.4 * (hL * 2.0 - 1.0);                                     // and is longer or shorter
    hS = orgH(pid + armId * 263.0, fk + 41.0);
    lf *= 1.0 + uP[19] * 0.07 * asym * sin(uAud2.y * 0.5 + hW * 6.28);          // local breathing: each branch breathes on its own phase
    if (aE > 0.001 && aT > 0.5 && aT < 1.5) { float sel = step(0.6, orgH(pid + armId * 263.0, fk + 57.0)); lf *= 1.0 + aE * 0.45 * sel; ang += aE * 0.35 * sel * (hA * 2.0 - 1.0); }   // branch surge: selected branches extend and bend
    z = rot2(z, -ang) / ratio;
    sc *= ratio;
  }
  return vec4(accC / max(acc, 1e-3), acc);
}
vec4 orgTree(vec2 s, float tt, float hue0, float wMul, vec3 aud, vec2 ev){
  float bass = aud.x;
  float armsF = max(1.0, floor(uP[11] + 0.5));
  float depthF = clamp(uP[10] + uEvoC.y * uP[18] * 1.5, 2.0, 8.0);
  float vd = depthF * clamp(uP[30] * (0.78 + 0.22 * sin(tt * uP[31] * 0.4)) + uAud2.x * uP[23] * 0.12, 0.12, 1.0);
  float seg = TAU / armsF;
  s.y -= uCen[22];                                               // formation: origin offset (root system grows down from the top)
  float a0 = atan(s.y, s.x) + tt * 0.03 * (1.0 + uP[33]) + uCen[21] + uCen[20] * length(s);   // formation: rotation of the whole tree and a spiral twist that grows with distance
  float aN = mod(a0 + seg * 0.5, seg) - seg * 0.5;              // angle from the nearest arm axis
  float aO = aN - (aN >= 0.0 ? seg : -seg);                     // angle from the neighbouring arm axis (arms are not mirrored: tendrils cross freely)
  float rs = length(s);
  float armIx = mod(floor((a0 + seg * 0.5) / seg), armsF);
  vec4 r1 = orgArm(aN, rs, tt, hue0, wMul, aud, ev, armIx);
  vec4 r2 = armsF > 1.5 ? orgArm(aO, rs, tt, hue0 + 0.07, wMul, aud, ev, mod(armIx + (aN >= 0.0 ? 1.0 : armsF - 1.0), armsF)) : vec4(0.0);
  float acc = max(r1.a, r2.a);
  vec3 accC = (r1.rgb * r1.a + r2.rgb * r2.a) / max(r1.a + r2.a, 1e-3);
  // ring links between neighbouring arms (network)
  float lw = uP[29] * wMul;
  float links = uP[34] * uEvoB.w;
  if (links > 0.02) {
    for (int k = 0; k < 4; k++) {
      float fk = float(k);
      float rk = (0.2 + 0.17 * fk) * (1.0 + 0.2 * bass);
      float dr = abs(rs - rk);
      float gate = smoothstep(0.35, 0.75, vn(vec2(aN * 5.0 + fk * 3.1, tt * 0.12 + fk)));
      float gl = exp(-dr * dr / (2.0 * (lw * 0.55 + 0.001) * (lw * 0.55 + 0.001))) * gate * links * smoothstep(0.0, 1.0, vd - fk);
      accC = (accC * acc + palLoop(hue0 + 0.5 + fk * 0.08) * gl * 0.8) / max(acc + gl * 0.8, 1e-3);
      acc = max(acc, gl * 0.8);
    }
  }
  return vec4(accC, acc);
}
void main(){
  float dt = uFb.x;
  vec2 asp = vec2(uRes.x / uRes.y, 1.0);
  vec2 p = (vUv - 0.5) * asp * 2.0;
  float evo = uP[18];
  float mv = uP[26] * (1.0 + 0.0 * uMod.x);
  float bass = uAud.x * uP[20], mid = uAud.y * uP[21], treb = uAud.z * uP[22], beat = uAud2.x * uP[23], ons = uAud2.z * uP[24];
  float t = uPhase;

  // ── transform of the previous frame (inverse mapping: where did this pixel come from?) ──
  float rotRate = (uP[2] + uEvoA.x * evo * 0.9) * (1.0 + 0.9 * mid) + beat * 0.7 + uMod.y * 0.6;
  float angle = rotRate * 0.5 * dt * mv * (uSrc > 1.5 ? 0.0 : 1.0);
  float kt = uSrc > 1.5 ? 0.0 : 1.0;                                            // Cosmic Drift moves its own 3D scene: no shared 2D transform of the history
  float xf = mix(1.0, 0.18, min(uSrc, 1.0)) * kt;                                             // Electric Organism: music moves the branches, it must not smear the picture, so the shared transform reacts far less
  float zoomRate = (uP[3] * 0.55 + (bass * 0.95 + beat * 0.45 + uMod.x * 0.4) * xf) * mv;
  float r = length(p);
  angle += uP[6] * r * 0.8 * dt * mv * (1.0 + 0.5 * mid);
  vec2 q = rot2(p, -angle) * exp(-zoomRate * dt);
  float dirA = (uP[5] + uEvoA.w * evo) * TAU + ons * 1.4;                      // onsets swing the drift direction
  q -= vec2(cos(dirA), sin(dirA)) * uP[4] * (0.12 + 0.35 * mid + 0.25 * ons) * dt * mv;
  float distort = uP[7] * (1.0 + uEvoA.y * evo * 0.6) * (1.0 + 0.9 * bass) * (1.0 + 0.5 * uMod.z);
  q += curl(p * 1.3 + vec2(t * 0.05, -t * 0.04), t * 0.12) * distort * 0.20 * dt * mv;
  q += (vec2(vn(p * 2.1 + t * 0.2), vn(p * 2.1 + 17.0 - t * 0.17)) - 0.5) * uP[8] * (0.4 + 1.2 * mid) * 0.9 * dt * mv;

  vec2 uvp = q / asp * 0.5 + 0.5;
  vec3 prev;
  float dif = uP[16] * 1.6;
  if (dif > 0.02) {
    vec2 o = uTexel * dif;
    prev = texture2D(uPrev, uvp).rgb * 0.4 + (texture2D(uPrev, uvp + vec2(o.x, 0.0)).rgb + texture2D(uPrev, uvp - vec2(o.x, 0.0)).rgb + texture2D(uPrev, uvp + vec2(0.0, o.y)).rgb + texture2D(uPrev, uvp - vec2(0.0, o.y)).rgb) * 0.15;
  } else prev = texture2D(uPrev, uvp).rgb;
  vec3 same = texture2D(uPrev, vUv).rgb;
  prev = hueRot(prev, (uP[17] + uEvoA.z * 0.0) * 0.9 * dt);                    // trails drift in colour as they age
  prev = max(prev - uFb.w * 1.5 / 255.0, vec3(0.0));                          // 8-bit buffers: guarantee fade to black

  // ── retention (frame-rate independent) ──
  float hl = mix(0.06, 5.0, uP[1] * uP[1]) * max(uP[0], 0.02);
  float keep = exp(-0.6931472 * dt / hl);
  prev = max(prev * keep - 0.03 * dt, vec3(0.0));                              // small constant fade: dim residue always reaches black (also frame-rate independent)
  keep = 1.0;

`;
const SRC_INFINITE = /* glsl */ `
  // ── procedural source ──
  float cx = clamp(uP[10] + uEvoC.y * evo * 2.0, 1.0, 8.0);
  float scl = max(0.25, uP[9] * (1.0 + 0.35 * uEvoC.x * evo));
  vec2 s = p;
  float K = floor(uP[11] + 0.5);
  if (K > 1.5) { float a0 = atan(s.y, s.x), rr = length(s); float seg = TAU / K; a0 = abs(mod(a0, seg) - seg * 0.5); s = vec2(cos(a0), sin(a0)) * rr; }
  float rs = length(s), as = atan(s.y, s.x);
  float hue = uP[12] * (t * 0.012 + uEvoA.z * evo * 2.0);
  float lw = max(0.05, 0.16 - 0.09 * treb);                                  // treble thins and sharpens the lines
  // 1: spiral arms
  // Angular terms use an integer arm count (a fractional count leaves a visible seam where atan() wraps); fractional complexity blends between neighbouring integers.
  float cLo = floor(cx), cFr = smoothstep(0.0, 1.0, cx - cLo);
  float rad0 = 7.0 * log(rs + 0.08) / scl - t * 1.6 - bass * 2.0;
  float sp = mix(sin(cLo * as + rad0), sin((cLo + 1.0) * as + rad0), cFr);
  float spA = (1.0 - smoothstep(0.0, lw * 1.4 + 0.02, abs(sp))) * smoothstep(0.03, 0.2, rs) * (1.0 - smoothstep(1.2, 2.0, rs));
  vec3 spC = palLoop(hue + rs * 0.35 + sin(as) * 0.08);
  // 2: orbiting blobs
  float blobA = 0.0; vec3 blobC = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    if (fi >= cx + 2.0) break;
    float ph = t * (0.25 + 0.09 * fi) + fi * 2.399;
    vec2 c0 = vec2(cos(ph), sin(ph * 1.13)) * (0.35 + 0.12 * fi) * (1.0 + 0.45 * bass + 0.25 * beat) / scl;
    float d = length(s - c0);
    float rad = (0.10 + 0.012 * fi) * (1.0 + 0.5 * beat + 0.3 * treb);
    float g = exp(-d * d / (rad * rad));
    blobA = max(blobA, g); blobC += palLoop(hue + fi * 0.13) * g;
  }
  blobC = blobC / max(blobA, 0.02) * 0.4 + palLoop(hue + 0.4) * 0.6;
  // 3: rings
  float rg = sin(rs * 7.0 / scl - t * 1.3 - bass * 3.0 + 0.5 * mix(sin(as * cLo + t * 0.5), sin(as * (cLo + 1.0) + t * 0.5), cFr));
  float rgA = (1.0 - smoothstep(0.0, lw * 1.2 + 0.02, abs(rg))) * (1.0 - smoothstep(1.3, 2.0, rs));
  vec3 rgC = palLoop(hue + 0.33 + rs * 0.2);
  // 4: flowing lines
  float la = (uP[5] + uEvoA.w * evo) * TAU + t * 0.05;
  vec2 ld = vec2(cos(la), sin(la));
  float lf = dot(s, ld) * 9.0 / scl + 2.2 * vn(s * 2.0 + t * 0.15) + mid * 2.0;
  float lnA = (1.0 - smoothstep(0.0, lw + 0.02, abs(sin(lf)))) * (1.0 - smoothstep(1.4, 2.2, rs));
  vec3 lnC = palLoop(hue + 0.66 + lf * 0.02);

  vec4 w = uEvoB;
  float aSum = w.x * spA + w.y * blobA + w.z * rgA + w.w * lnA;
  vec3 cSum = (w.x * spA * spC + w.y * blobA * blobC + w.z * rgA * rgC + w.w * lnA * lnC) / max(aSum, 1e-3);
  float a = clamp(aSum * 0.42, 0.0, 1.0);`;
const SRC_ORGANISM = /* glsl */ `
  // Shared camera (cinematic workstream WP3): layered pseudo-3D viewpoint on the flat structure. uCamA.xy pan (x0.16), uCamB = yaw/pitch (tilt the plane with perspective foreshortening), roll, zoom factor.
  // 'par' < 1 moves the optional deeper layer less than the front layer (parallax).
  float scO = max(0.3, uP[9] * (1.0 + 0.35 * uEvoC.x * evo));
  float breathe = 1.0 + uP[19] * 0.09 * sin(t * 0.55) * (1.0 + 0.6 * bass);
  vec2 sO = orgCam(p, 1.0) / (scO * breathe * (1.0 + 0.18 * bass + 0.08 * beat));
  float hueO = uCen[11] + uP[12] * (t * 0.012 + uEvoA.z * evo * 2.0);
  float acE = uCen[26], acT = uCen[27], acP = uCen[25];
  if (acE > 0.001) {                                                          // musical accent: bounded spatial displacement of the whole organism (growth, breathing, tendril wave, bloom)
    float rs0 = length(sO); vec2 dir0 = sO / max(rs0, 1e-4);
    if (acT < 0.5) { float ring = exp(-pow((rs0 - acP * 1.5 * uCen[28]) / 0.22, 2.0)); sO -= dir0 * ring * acE * 0.16; }
    else if (acT > 1.5 && acT < 2.5) sO *= 1.0 + acE * 0.10 * sin(rs0 * 7.0 - acP * 12.0);
    else if (acT > 3.5 && acT < 4.5) { vec2 dv = vec2(cos(uEvoC.z), sin(uEvoC.z)); float al = dot(sO, dv); float rg = exp(-pow((al - (acP * 2.4 * uCen[28] - 1.2)) / 0.35, 2.0)); sO += vec2(-dv.y, dv.x) * sin(al * 8.0 + acP * 9.0) * rg * acE * 0.08; }
    else if (acT > 4.5) sO /= 1.0 + acE * 0.22;
  }
  vec4 o1;
  float colW = uCen[23];
  if (colW > 0.01) {                                                          // interconnected colonies: two organic centres joined by a growing filament
    vec2 cOff = vec2(0.55 * colW, 0.0); float sk = 1.0 + 0.7 * colW;
    vec4 oa = orgTree((sO - cOff) * sk, t, hueO, 1.0, vec3(bass, mid, treb), vec2(uEvoA.x, uEvoA.y) * evo * 2.0);
    vec4 ob = orgTree((sO + cOff) * sk, t + 3.7, hueO + 0.25, 1.0, vec3(bass, mid, treb), vec2(uEvoA.y, uEvoA.x) * evo * 2.0);
    float sag = 0.10 * sin(t * 0.3) + 0.04 * sin(sO.x * 5.0 + t * 0.5);
    float bd = abs(sO.y - sag * (1.0 - sO.x * sO.x / max(cOff.x * cOff.x, 1e-3)));
    float within = smoothstep(cOff.x * 1.05, cOff.x * 0.55, abs(sO.x));
    float br = exp(-bd * bd / (2.0 * 0.0075 * 0.0075)) * within * colW * (0.65 + 0.35 * sin(TAU * (sO.x * 1.4 - t * 0.2)));
    float aa = max(max(oa.a, ob.a), br);
    vec3 cc = (oa.rgb * oa.a + ob.rgb * ob.a + palLoop(hueO + 0.5) * br) / max(oa.a + ob.a + br, 1e-3);
    o1 = vec4(cc, aa);
  } else o1 = orgTree(sO, t, hueO, 1.0, vec3(bass, mid, treb), vec2(uEvoA.x, uEvoA.y) * evo * 2.0);
  float aSum = o1.a; vec3 cSum = o1.rgb;
  if (uP[35] > 0.5) {
    vec4 o2 = orgTree(rot2(orgCam(p, 0.55) / (scO * breathe * (1.0 + 0.18 * bass + 0.08 * beat)), 0.9 + 0.1 * sin(t * 0.07)) * 0.62, t * 0.8 + 9.0, hueO + 0.33, 1.7, vec3(bass, mid, treb), vec2(uEvoA.y, uEvoA.x) * evo * 2.0);
    float a2 = o2.a * 0.55;
    cSum = (cSum * aSum + o2.rgb * a2) / max(aSum + a2, 1e-3);
    aSum = max(aSum, a2);
  }
  float a = clamp(aSum * 0.8, 0.0, 1.0);
`;
const SRC_COSMIC = /* glsl */ `
  // ── Cosmic Drift source (CV2B.3A): a perspective-projected, layered 3D particle universe + procedural nebulae ──
  float seedC = uEvoC.z, orbPh = uEvoC.w;
  float qf = clamp(uMod.w, 0.4, 1.0);
  const float FOV = 1.25;
  float mvC = max(mv, 0.0);
  float mvS = min(mvC, 2.0);                                                  // profile motion scale x Movement amount x Speed boost: every audio-driven positional term below respects it (Ambient / Reduced motion calm the whole field)
  // camera: the shared camera service (src/vdj/camera) resolves position / orientation / field of view on the CPU; the shader only evaluates the perspective it is given
  vec2 camXY = uCamA.xy;
  float yaw = uCamB.x + ons * 0.03 * uP[41];
  float pitch = uCamB.y;
  float rollC = uCamB.z;
  float FOVe = FOV / max(uCamB.w, 0.3);                                       // effective projection scale: the camera zoom (user zoom, framing) changes it
  float da = clamp(uCamA.w, 0.0, 1.0);                                        // automatic depth adjustment: wider near-plane fade and a tighter foreground size cap
  vec3 rd = normalize(vec3(rot2(p, uEvoA.x * evo * 0.25 + rollC), FOVe));
  float cy = cos(yaw), sy = sin(yaw), cp = cos(pitch), sp = sin(pitch);
  rd = vec3(cy * rd.x + sy * rd.z, rd.y, -sy * rd.x + cy * rd.z);
  rd = vec3(rd.x, cp * rd.y - sp * rd.z, sp * rd.y + cp * rd.z);
  float rz = max(rd.z, 0.2);
  vec2 rxy = rd.xy / rz;                                                      // direction slope; a point at depth d is camXY + rxy * d (genuine perspective)
  float hueC = uCen[11] + uP[12] * (t * 0.01 + uEvoA.z * evo * 2.0);   // uCen[11]: hue offset from the CPU (colour follows the music / hold colours); 0 = unchanged
  float nCen = clamp(floor(uP[11] + 0.5), 1.0, 4.0);
  float fieldR = max(0.3, uP[34]) * 1.3;
  float pulse = 1.0 + (uP[47] > 0.5 ? 0.9 : 0.5) * clamp(beat, 0.0, 2.0);
  float dirAng = (uEvoA.w + seedC * 0.013) * TAU;
  vec2 dirV = vec2(cos(dirAng), sin(dirAng));

  // attraction centres: world-xy positions, computed ONCE per pixel (not per layer)
  vec2 Cc[4];
  for (int j = 0; j < 4; j++) Cc[j] = vec2(uCen[j * 2], uCen[j * 2 + 1]);   // computed once per frame on the CPU (src/vdj/presets/particleField.ts) and shared with camera target tracking
  float fieldR2 = fieldR * fieldR;
  vec2 waveO = vec2(0.0);
  for (int j = 0; j < 4; j++) { if (float(j) >= nCen) break; waveO += Cc[j]; }
  waveO /= nCen;
  bool fields = uP[31] > 0.01 || uP[32] > 0.01 || uP[33] > 0.01;
  // ── 3D particle layers: world-fixed planes at z = k * spacing, nearest first ──
  float L = clamp(floor(uP[10] * qf + 0.5), 3.0, 12.0);
  float S = 0.9 * uP[29];
  float trav = mod(uAud2.y + uCamA.z, 256.0 * S);
  float Dmax = L * S;
  float cell = 0.6 * max(0.4, uP[9]);
  float k0 = floor(trav / S) + 1.0;
  float aS = 0.0, wS = 0.0; vec3 cS = vec3(0.0);
  for (int i = 0; i < 12; i++) {
    if (float(i) >= L) break;
    float k = k0 + float(i);
    float km = mod(k, 256.0);                                                   // the world repeats every 256 planes, so the travel phase can wrap seamlessly
    float d = k * S - trav;
    if (d < 0.12) continue;
    float nearS = 0.12 + 0.55 * S * da;
    float fade = smoothstep(nearS, nearS + 1.6 * S, d) * (1.0 - smoothstep(Dmax * 0.7, Dmax, d));
    vec2 hit = camXY + rxy * d;                                                 // where this view ray meets plane k
    float nr = 1.0 - clamp(d / Dmax, 0.0, 1.0);
    float ex = 1.0 + uP[40] * 0.45 * bass * mvS * (0.5 + 0.9 * nr);               // bass: spatial expansion, strongest in the foreground (depth-dependent)
    vec2 hw = camXY + (hit - camXY) / ex;
    // flow field (mid-range): coordinated drifting streams, not random noise
    vec2 fl = vec2(vn(hw * 0.45 + vec2(seedC, km * 1.7) + t * 0.03), vn(hw * 0.45 + vec2(km * 2.3, seedC * 0.7) - t * 0.025)) - 0.5;
    hw += fl * uP[42] * (0.45 + 0.9 * mid) * cell * 1.8 * mvS;
    // shockwave (WP6): a ring expanding from the formation centre pushes matter outward; position and hue only, never luminance. uCen[8..10] = radius, strength, width.
    float ringC = 0.0;
    if (uCen[9] > 0.001) {
      vec2 wr = hw - waveO; float wl = max(length(wr), 1e-3);
      if (uCen[13] < 0.5) {                                                            // expanding ring: matter is pushed outward as the front passes
        float wq = (wl - uCen[8]) / max(uCen[10], 0.05);
        ringC = exp(-wq * wq);
        hw -= wr / wl * (ringC * uCen[9] * 0.9 * cell * mvS);
      } else if (uCen[13] < 1.5) {                                                     // travelling displacement wave: a front sweeping across the field, shearing matter sideways
        vec2 dW = vec2(uCen[14], uCen[15]); float al = dot(wr, dW);
        float wq = (al - (uCen[8] - 2.2)) / max(uCen[10] * 1.4, 0.05);
        ringC = exp(-wq * wq);
        hw += vec2(-dW.y, dW.x) * sin(al * 4.0) * ringC * uCen[9] * 0.9 * cell * mvS;
      } else {                                                                         // stellar redistribution: the whole field expands from the formation centre and settles back
        ringC = 1.0;
        hw += wr * uCen[9] * 0.22 * mvS;
      }
    }
    // attraction / repulsion / orbital swirl around the attraction centres (bounded: displacement fraction <= 0.9, rotation <= 0.9 rad * orbit)
    if (fields) for (int j = 0; j < 4; j++) {
      if (float(j) >= nCen) break;
      vec2 C = Cc[j];
      vec2 dl = C - hw;
      float r2 = dot(dl, dl);
      float fallA = exp(-r2 / fieldR2);
      float kA = min(uP[31] * 0.3 * pulse, 0.6) * fallA;
      float kR = min(uP[32] * 0.35 * pulse, 0.6) * exp(-r2 / (0.12 * fieldR2));
      hw += dl * (kR - kA);
      // orbital movement: matter circulates about the centre with a radius-dependent phase (outer matter lags, so the swirl reads as an orbit, not a wobble), a seeded direction and a seeded inclination (tilted, elliptical orbits). Bounded and analytic.
      vec2 rel = hw - C;
      float rrO = sqrt(r2) / max(sqrt(fieldR2), 1e-3);
      float sgnO = fract(sin(float(j) * 91.7 + seedC) * 43758.5453) > 0.5 ? 1.0 : -1.0;
      float ciO = max(cos(uP[43] * (0.6 + 0.4 * sin(float(j) * 2.3 + seedC))), 0.35);
      float angO = clamp(uP[33] * 1.4 * mvS * sgnO * sin(orbPh * 0.3 * (1.0 + 0.5 * min(rrO, 2.0)) + float(j) * 1.7) * fallA, -2.6, 2.6);
      if (uP[46] > 0.5) { rel.y /= ciO; rel = rot2(rel, angO); rel.y *= ciO; hw = C + rel; }
      else hw = C + rot2(rel, uP[33] * 0.9 * mvS * sin(orbPh * 0.35 + float(j) * 1.7) * fallA);    // legacy CV2B.3A swirl (engineering A/B switch only)
    }
    hw += dirV * (uP[47] > 0.5 ? 1.8 * ons / (1.8 + ons) * 0.45 : min(ons, 1.5) * 0.22) * cell * nr * mvS;                                      // onset: directional accent
    hw += vec2(sin(t * 3.7 + km * 1.1 + hw.y * 3.0), cos(t * 3.3 + hw.x * 3.0 + km)) * treb * 0.35 * cell * mvS;   // treble: coherent positional ripple (unchanged from CV2B.3A); the per-star fine movement is added after the cell lookup, below
    // formation outline (WP6b): matter is drawn towards the selected outline (one structure in the picture at every depth) and thins out away from it. uCen[12] strength, uCen[16..63] 12 segments (view units).
    float fShape = 1.0;
    if (uCen[12] > 0.001) {
      vec2 sv = (hw - camXY) / d;
      float bdm = 1e3; vec2 bpm = sv;
      for (int s = 0; s < 12; s++) {
        vec2 sa = vec2(uCen[16 + s * 4], uCen[17 + s * 4]), sb = vec2(uCen[18 + s * 4], uCen[19 + s * 4]);
        vec2 ab = sb - sa; float tt = clamp(dot(sv - sa, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
        vec2 bp = sa + ab * tt; float dd2 = dot(sv - bp, sv - bp);
        if (dd2 < bdm) { bdm = dd2; bpm = bp; }
      }
      float bd = sqrt(bdm); float Rn = 0.3;
      float wsq = 1.0 - smoothstep(0.0, Rn, bd);
      float fac = 1.0 + 1.5 * uCen[12] * wsq;      // sampling reaches further near the outline: matter from a wide band is gathered onto it (kept monotone, so it never folds)
      vec2 dirS = bd > 1e-5 ? (sv - bpm) / bd : vec2(0.0);
      sv = bpm + dirS * bd * fac;
      hw = camXY + sv * d;
      fShape = 1.0 - uCen[12] * 0.97 * smoothstep(Rn * 0.9, Rn * 1.7, bd);     // matter far from the outline fades away
    }
    // star streaks (CR2): a star leaves a trail towards the vanishing point along its own apparent path. The view ray of a trail pixel meets the star's plane further out, so the cell grid is also sampled
    // at points shifted outward along the radial direction (2-3 taps, quality dependent) and the pixel is tested against the segment between the star and its earlier position. Per star, perspective-correct,
    // not a screen-space blur: near stars (small d) trail longer, distant stars stay points. With trails off (K = 0) the single tap is the original star lookup.
    float Kd = uTrail.x * (1.0 + uTrail.w * 1.0 * nr);
    float nTap = (Kd > 0.02 && uTrailB.z > 0.5) ? (qf < 0.75 ? 2.0 : 3.0) : 1.0;
    float bestL = 0.0; vec3 bestC = vec3(0.0);
    for (int ti = 0; ti < 3; ti++) {
      if (float(ti) >= nTap) break;
      float fu = nTap > 1.5 ? float(ti) / (nTap - 1.0) : 0.0;
      vec2 hwT = camXY + (hw - camXY) * (1.0 + fu * Kd);
      vec2 g = hwT / cell;
      vec2 id = floor(g);
      vec3 h1 = fract(sin(vec3(dot(id, vec2(127.1, 311.7)) + km * 74.7 + seedC * 0.37, dot(id, vec2(269.5, 183.3)) + km * 31.1, dot(id, vec2(419.2, 371.9)) + km * 17.3)) * 43758.5453);
      vec3 h2 = fract(sin(vec3(dot(id, vec2(113.5, 271.9)) + km * 11.7 + seedC, dot(id, vec2(331.1, 197.3)) - km * 5.3, dot(id, vec2(23.1, 421.7)) + km * 41.9)) * 24634.6345);
      float clus = vn(hwT * 0.28 / max(0.4, uP[9]) + vec2(km * 3.7, seedC));
      float dens = uP[27] * 0.55 * mix(1.0, smoothstep(0.30, 0.80, clus) * 2.2, uP[30]);
      float pres = (1.0 - smoothstep(dens - 0.04, dens, h1.x)) * fShape;
      vec2 pos = id + 0.25 + 0.5 * h1.yz;
      pos += vec2(sin(uP[44] * (1.0 + 1.0 * h2.x) + h2.z * 6.283), cos(uP[44] * (0.9 + 1.0 * h2.y) + h1.x * 6.283)) * min(0.07, 0.1 * treb * mvS) * uP[45];
      float dist = length(g - pos) * cell;
      float R0 = min(cell * uP[28] * (0.035 + 0.10 * h2.x * h2.x * h2.x), cell * 0.09);
      float foot = d * (2.0 / uRes.y) / FOVe * 0.9;
      float Rc = min(R0, d * (0.03 - 0.012 * da) / FOVe);
      float Rr = max(Rc, foot * 1.6);
      float amp = min(1.0, (Rc * Rc) / (Rr * Rr));
      float gs = exp(-dist * dist / (2.0 * Rr * Rr)) * amp;
      if (nTap > 1.5) {
        vec2 Pw = pos * cell - camXY; float Pl = max(length(Pw), 1e-4);
        vec2 u0 = Pw / Pl; u0 = rot2(u0, uTrailB.y);
        vec2 ev2 = (hw - camXY) - Pw; float along = dot(ev2, u0); float perp = length(ev2 - along * u0);
        float Ltr = Pl * Kd / (1.0 + Kd);
        float tw = clamp(1.0 + along / max(Ltr, 1e-4), 0.0, 1.0) * step(-Ltr, along) * step(along, Rr);
        float wr = Rr * uTrail.y * 0.3 * mix(1.0, 1.0 - uTrail.z * 0.8, 1.0 - tw);
        float gt = exp(-perp * perp / (2.0 * wr * wr)) * pow(tw, 0.7) * uTrailB.x * 1.9 * amp;
        gs = max(gs, gt);
      }
      float lumT = (0.45 + 0.55 * h2.y) * pres * fade * gs;
      if (lumT > bestL) {
        vec3 sc = palLoop(hueC + h2.z * 0.55 + (d / Dmax) * 0.25 * uP[38] + ringC * uCen[9] * 0.18);
        sc = mix(sc / max(max(sc.r, sc.g), max(sc.b, 0.05)), vec3(1.0), 0.25);   // stars are always bright points, whatever the palette stop
        bestL = lumT; bestC = sc;
      }
    }
    aS += bestL; cS += bestC * bestL;
  }
  vec3 cStar = cS / max(aS, 1e-3);
  aS = 1.0 - exp(-aS * 1.4);

  // ── procedural nebulae: three depth layers of domain-warped noise, flying through them as the camera travels ──
  vec3 nebC = vec3(0.0);                                                      // premultiplied emission (colour x density)
  float nd = uP[35];
  if (nd > 0.01) {
    float nLay = qf < 0.75 ? 2.0 : 3.0;
    for (int n = 0; n < 3; n++) {
      float fn = float(n);
      if (fn >= nLay) break;
      float ph = fract(trav / S * 0.03125 + fn / 3.0);
      float scl = mix(0.55, 1.8, ph) / (max(0.4, uP[9]) * (1.0 + uP[40] * 0.25 * bass));   // bass expands the clouds
      float fadeN = sin(3.14159 * ph); fadeN *= fadeN;
      vec2 uv = (rxy * 0.9 + camXY * (0.04 + 0.07 * fn)) * scl + vec2(fn * 13.1, seedC * 0.9);
      vec2 fo = vec2(t * 0.03, -t * 0.022) * uP[36] * mvC;
      vec2 q = vec2(fbmL(uv + fo), fbmL(uv + vec2(5.2, 1.3) - fo));
      float dn = fbmC(uv * 1.3 + (1.4 + 1.6 * mid) * q);                        // mid-range deforms the atmospheric flow
      dn += treb * uP[37] * 0.25 * (vn(uv * 9.0 + t * 0.35) - 0.5);            // treble: fine atmospheric detail
      float shape = smoothstep(0.40, 0.88, dn);
      float aN = shape * nd * fadeN * 0.95;
      vec3 cN = palLoop(hueC + dn * uP[38] * 0.6 + fn * 0.21 + q.x * 0.25);
      nebC += cN * aN;
    }
  }
  // formation outline: a soft luminous trace so the structure the particles gather on stays readable (static in the view, brightness bounded by the strength control)
  if (uCen[12] > 0.001) {
    float bdl = 1e3; float bseg = 0.0, btt = 0.0;
    for (int s = 0; s < 12; s++) {
      vec2 sa = vec2(uCen[16 + s * 4], uCen[17 + s * 4]), sb = vec2(uCen[18 + s * 4], uCen[19 + s * 4]);
      vec2 ab = sb - sa; if (dot(ab, ab) < 1e-6) continue;
      float tt = clamp(dot(rxy - sa, ab) / dot(ab, ab), 0.0, 1.0);
      vec2 dv = rxy - (sa + ab * tt); float dq = dot(dv, dv);
      if (dq < bdl) { bdl = dq; bseg = float(s); btt = tt; }
    }
    // beads: two per segment, evenly spaced along the outline, each with its own size and colour (static, no flicker)
    float bu = (bseg + btt) * 2.0; float bi = floor(bu); float bf = fract(bu) - 0.5;
    float segLen = 0.12; vec2 bv = vec2(bf * segLen * 0.5, sqrt(bdl));
    float bh = fract(sin(bi * 12.9898 + seedC * 0.37) * 43758.5453);
    float bead = exp(-dot(bv, bv) / (0.016 * 0.016 * (0.7 + 0.8 * bh)));
    float gl2 = exp(-bdl / (0.012 * 0.012)) * 0.22 + exp(-bdl / (0.06 * 0.06)) * 0.1;
    nebC *= 1.0 - 0.65 * uCen[12] * smoothstep(0.08, 0.4, sqrt(bdl));   // the atmosphere recedes away from the outline so the structure is not buried
    nebC += palLoop(hueC + 0.12) * gl2 * uCen[12] * 0.6 + palLoop(hueC + 0.05 + bh * 0.4) * bead * uCen[12] * 0.9;
  }
  // luminous cluster cores at the attraction centres
  if (uP[31] > 0.6) {
    for (int j = 0; j < 4; j++) {
      if (float(j) >= nCen) break;
      float fj = float(j);
      vec2 C = Cc[j];
      vec2 sp2 = (C - camXY) * FOVe / (Dmax * 0.5);
      vec2 dd = p - sp2;
      float rr = 0.16 * max(0.4, uP[9]) * (1.0 + 0.3 * bass);
      float gc = exp(-dot(dd, dd) / (rr * rr)) * (uP[31] - 0.6) * 0.3;
      nebC += palLoop(hueC + 0.35 + fj * 0.12) * gc;
    }
  }
  // The history is re-lit with the emission of this frame (target colour = emission); where the emission is dark the injection weight is small, so trails persist there.
  vec3 cSum = min(nebC, vec3(0.8)) * (1.0 - aS) + cStar * aS;
  float a = clamp(max(cSum.r, max(cSum.g, cSum.b)) * 3.0, 0.0, 1.0);
`;
const STEP_TAIL = /* glsl */ `
  a = clamp(a * (1.0 + uP[25] * 0.3 * uAud2.x), 0.0, 1.0);                    // governed beat x brightness response: the only audio -> luminance path

  vec3 col = prev * keep * (1.0 - a) + cSum * a;
  // ── creative-history protection (CV2B.1) ──
  // Only a per-pixel luminance slew limit lives in the feedback loop (it keeps history smooth and bounds how fast any pixel can change). The reversal /
  // flash-rate limiting is NOT done per pixel any more: per-pixel reversal holds froze moving fine structure pixel by pixel and fed that back into the history
  // (visible stipple, sticky pixels). It is now an AREA limiter in the presentation stage (GRID_* shaders), which cannot touch feedback history.
  float stp = uFb.y * 0.5 * dt / (max(uBright, 0.05) * 1.42);                 // 1.42 = steepest slope of the composite tone curve; half the profile slew, the other half is the area limiter's
  col = clamp(col, same - stp, same + stp);
  col = clamp(col, 0.0, 1.0);
  if (any(isnan(col))) col = vec3(0.0);
  gl_FragColor = vec4(col, 1.0);
}`;
export const FB_STEP_FRAG = STEP_HEAD + SRC_INFINITE + STEP_TAIL;
export const ORG_STEP_FRAG = STEP_HEAD + SRC_ORGANISM + STEP_TAIL;
export const COSMIC_STEP_FRAG = STEP_HEAD + SRC_COSMIC + STEP_TAIL;

/** Bloom: bright-pass + horizontal blur (downsampled target), then vertical blur. uBlur.x = taps (0 = 5-tap, 1 = 9-tap), uBlur.y = radius in target texels, uBlur.z = threshold. */
export const BLOOM_H_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uSrc; uniform vec2 uTexel; uniform vec4 uBlur;
void main(){
  vec3 acc = vec3(0.0); float wsum = 0.0;
  float r = uBlur.y;
  for (int i = -4; i <= 4; i++) {
    if (uBlur.x < 0.5 && (i < -2 || i > 2)) continue;
    float fi = float(i);
    float wgt = exp(-fi * fi / 8.0);
    vec3 c = texture2D(uSrc, vUv + vec2(fi * r * uTexel.x * 2.0, 0.0)).rgb;
    c = max(c - vec3(uBlur.z), vec3(0.0));
    acc += c * wgt; wsum += wgt;
  }
  gl_FragColor = vec4(acc / wsum, 1.0);
}`;
export const BLOOM_V_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uSrc; uniform vec2 uTexel; uniform vec4 uBlur;
void main(){
  vec3 acc = vec3(0.0); float wsum = 0.0;
  float r = uBlur.y;
  for (int i = -4; i <= 4; i++) {
    if (uBlur.x < 0.5 && (i < -2 || i > 2)) continue;
    float fi = float(i);
    float wgt = exp(-fi * fi / 8.0);
    acc += texture2D(uSrc, vUv + vec2(0.0, fi * r * uTexel.y * 2.0)).rgb * wgt; wsum += wgt;
  }
  gl_FragColor = vec4(acc / wsum, 1.0);
}`;

/** Composite to the screen: frame (+ optional bloom) + background, one final brightness multiply, sRGB encode, static 1/255 dither. */
export const FB_COMPOSITE_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uTex; uniform sampler2D uBloom; uniform sampler2D uGrid; uniform float uBright; uniform vec3 uBg; uniform vec4 uGlow; uniform vec2 uRes;
vec3 enc(vec3 c){ c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0/2.4)) - 0.055, step(vec3(0.0031308), c)); }
float hashd(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main(){
  vec3 col = texture2D(uTex, vUv).rgb;
  if (uGlow.x > 0.5) col += texture2D(uBloom, vUv).rgb * uGlow.y;
  // area limiter: smooth gain field from the protection grid (limited area-mean luminance / measured area-mean luminance), bilinear so it never shows cell edges
  vec4 g = texture2D(uGrid, vUv);
  col *= clamp((g.r + 0.02) / (g.g + 0.02), 0.0, 1.6);
  col = clamp(col, 0.0, 1.0);
  if (uGlow.z < 0.5) col = col * col * (1.6 - 0.6 * col);   // source feedback (uGlow.z) keeps the visualiser's own look: no extra tone curve
  col += uBg;                                    // tone curve (slope <= 1.42, f(1) = 1): darkens mid-tones so structure reads against a dark field
  vec3 o = enc(col * uBright);
  o += (hashd(floor(vUv * uRes)) - 0.5) / 255.0;
  gl_FragColor = vec4(o, 1.0);
}`;


/** Protection grid, pass 1: mean luminance of each grid cell of the creative frame (8×8 taps per cell). Output is the grid-sized target. uCell = one cell in uv. */
export const GRID_MEASURE_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uTex; uniform vec2 uCell;
void main(){
  vec2 o = vUv - 0.5 * uCell; float acc = 0.0;
  for (int j = 0; j < 8; j++) for (int i = 0; i < 8; i++) {
    vec3 c = texture2D(uTex, o + (vec2(float(i), float(j)) + 0.5) * 0.125 * uCell).rgb;
    acc += dot(c, vec3(0.2126, 0.7152, 0.0722));
  }
  gl_FragColor = vec4(acc / 64.0, 0.0, 0.0, 1.0);
}`;

/**
 * Protection grid, pass 2 (area limiter): per grid cell, the limited mean luminance follows the measured mean with (a) a reversal hold = flash-rate limit and
 * (b) a luminance slew limit. State is r = limited mean, g = measured mean, a = direction x remaining hold. The presentation pass multiplies the frame by the
 * smooth gain (limited / measured). The grid has 16 x 9 cells, so a cell is 1/144 of the frame and a 25 % area is about 36 cells: this limits flashing of AREAS
 * (what the standards' area criteria are about) and deliberately does not touch single-pixel structure.
 */
export const GRID_LIMIT_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uMeas; uniform sampler2D uGridPrev; uniform vec4 uFb; uniform float uBright;
void main(){
  float dt = uFb.x;
  float M = texture2D(uMeas, vUv).r;
  vec4 gp = texture2D(uGridPrev, vUv);
  float Lp = gp.r;
  float state = (gp.a - 0.5) * 2.0;
  float dirOld = sign(state), hold = max(0.0, abs(state) - dt);
  float dl = M - Lp, dirNew = abs(dl) > 0.01 ? sign(dl) : 0.0;
  float holdS = min(1.0, 0.5 / max(uFb.z, 0.25));
  float target = M;
  if (dirNew != 0.0) {
    if (dirNew != dirOld && hold > 0.0 && dirOld != 0.0) { target = Lp; }
    else if (dirNew != dirOld) { hold = holdS; dirOld = dirNew; }
  }
  float stp = uFb.y * 0.5 * dt / (max(uBright, 0.05) * 1.42);
  float L = clamp(target, Lp - stp, Lp + stp);
  if (!(L >= 0.0)) L = 0.0;
  gl_FragColor = vec4(L, M, 0.0, 0.5 + 0.5 * dirOld * clamp(hold, 0.0, 1.0));
}`;


/**
 * Presentation low-pass (CV2B.1): a first-order temporal filter per pixel on the PRESENTED frame, cut-off = the profile's flash rate (maxFlashesPerSecond).
 * Fine detail that changes faster than the profile flash rate (a thin line crossing a pixel) is smeared like a trail instead of flickering, and nothing is
 * frozen (it is linear, so it makes no per-pixel decisions and cannot produce stipple). It cannot guarantee a per-pixel flash count; it lowers the rate and area
 * of fast pixel flicker. It never writes into the feedback history.
 */
export const LP_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uCur; uniform sampler2D uLpPrev; uniform vec4 uFb;
void main(){
  float f = max(uFb.z, 0.25);
  float a = 1.0 - exp(-6.2831853 * f * uFb.x);
  vec3 c = texture2D(uCur, vUv).rgb, p = texture2D(uLpPrev, vUv).rgb;
  gl_FragColor = vec4(mix(p, c, a), 1.0);
}`;

/** Source-feedback step (CV2B.4): genuine frame feedback for the classic visualisers that draw geometry directly (Magnetic Universe, Liquid Light, Harmonic Ribbons).
 *  The visualiser is first drawn into the source target (sRGB-encoded); this pass decodes it and keeps the previous frame, transformed (rotate, zoom, flow drift, noise distortion),
 *  decayed (exponential persistence plus a small linear floor so no ghost pixel can freeze) and combined with MAX against the fresh frame, so the live structure is always shown at full strength and only the
 *  trails are history. Output is linear, like the other feedback steps; the shared presentation stages (low-pass, area limiter, composite) then apply unchanged.
 *  uFbA = (intensity 0..1, per-frame persistence, per-frame decay floor, distortion), uFbB = (rotation rad/s, zoom per s, drift x, drift y in aspect units/s), uFbC = (music 0..1.5 on distortion, blend mode 1 = temporal mix for full-screen fluids / 0 = max for sparse structure, 0, 0). */
export const SRCFB_STEP_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uPrev; uniform sampler2D uSrcTex;
uniform vec2 uRes; uniform vec2 uTexel; uniform float uPhase; uniform vec4 uFb; uniform vec4 uFbA; uniform vec4 uFbB; uniform vec4 uFbC;
float hs(vec2 p){ p = mod(p, 289.0); vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hs(i), hs(i + vec2(1.0,0.0)), f.x), mix(hs(i + vec2(0.0,1.0)), hs(i + vec2(1.0,1.0)), f.x), f.y); }
vec3 dec(vec3 c){ return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c)); }
void main(){
  float dt = uFb.x;
  vec2 asp = vec2(uRes.x / uRes.y, 1.0);
  vec2 p = (vUv - 0.5) * asp;
  float ca = cos(-uFbB.x * dt), sa = sin(-uFbB.x * dt);
  vec2 q = vec2(ca * p.x - sa * p.y, sa * p.x + ca * p.y) * (1.0 - uFbB.y * dt);
  q -= uFbB.zw * dt;
  float t = uPhase * 0.2;
  vec2 d = vec2(vn(p * 3.1 + vec2(t, 4.0)), vn(p * 3.1 + vec2(9.0, -t))) - 0.5;
  q += d * uFbA.w * (1.0 + uFbC.x) * dt * 0.22;
  vec2 uvp = q / asp + 0.5;
  float inb = smoothstep(0.0, 0.03, min(min(uvp.x, uvp.y), min(1.0 - uvp.x, 1.0 - uvp.y)));      // history that would come from outside the frame is dropped (no mirrored seams)
  vec3 prev = texture2D(uPrev, uvp).rgb * inb;
  vec3 src = dec(clamp(texture2D(uSrcTex, vUv).rgb, 0.0, 1.0));
  vec3 col;
  if (uFbC.y > 0.5) col = mix(src, prev, clamp(uFbA.y * clamp(uFbA.x, 0.0, 1.0), 0.0, 0.995) * inb);   // full-screen fluids: the picture is a flowing temporal blend of the fresh frame and the advected history (a max would show hard-edged tiles)
  else col = max(src, max(prev * uFbA.y - uFbA.z, 0.0) * clamp(uFbA.x, 0.0, 1.0));              // sparse structure: fresh frame at full strength, trails fade underneath
  if (any(isnan(col))) col = vec3(0.0);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 0.5);
}`;
