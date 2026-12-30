/**
 * GLSL for the Classic Visualizers (CV1): Magnetic Universe (GPU particles), Liquid Light (procedural flow field) and Harmonic Ribbons
 * (procedural ribbon geometry). Original code for this project; no third-party or Apple code is used.
 *
 * Design: positions are ANALYTIC functions of (per-vertex seed, time, audio). There is no simulation state, so nothing can drift, nothing
 * has to be cleared on blackout / preset change / context loss, and trails are produced by evaluating the same path at earlier times.
 *
 * Luminance is independent from movement: movement terms use the smoothed band values (uAud) and the per-visual gains; the ONLY audio path
 * to brightness is the already-governed beat pulse (uAud2.x) scaled by the "brightness response" parameter (0..1, can only reduce it).
 * Final brightness is multiplied once (uBright) after everything else, and additive layers are alpha-compensated for particle count.
 */

const PAL = /* glsl */ `
vec3 palAt(float t){
  t = clamp(t, 0.0, 1.0) * 7.0; int i = int(floor(t)); if (i > 6) i = 6; float f = t - float(i);
  return mix(vec3(uPal[i*3], uPal[i*3+1], uPal[i*3+2]), vec3(uPal[i*3+3], uPal[i*3+4], uPal[i*3+5]), f);
}
vec3 palLoop(float t){ return palAt(abs(fract(t) * 2.0 - 1.0)); }
vec3 enc(vec3 c){ c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0/2.4)) - 0.055, step(vec3(0.0031308), c)); }
float h11(float n){ return fract(sin(n * 127.1) * 43758.5453); }
mat3 rotX(float a){ float c = cos(a), s = sin(a); return mat3(1.0,0.0,0.0, 0.0,c,s, 0.0,-s,c); }
mat3 rotY(float a){ float c = cos(a), s = sin(a); return mat3(c,0.0,-s, 0.0,1.0,0.0, s,0.0,c); }
`;

const VHEAD = /* glsl */ `
precision highp float;
uniform vec2 uRes; uniform float uPhase; uniform float uSpec[64]; uniform vec4 uAud; uniform vec4 uAud2; uniform float uPal[24];
uniform float uP[24]; uniform vec4 uMod; uniform float uVar;
const float TAU = 6.2831853;
`;

/** Magnetic Universe. One vertex = one trail sample of one particle: aSeed = (r1, r2, r3, trail 0..7/8).
 *  uP: 0 density comp, 1 dot size, 2 attraction, 3 repulsion, 4 turbulence, 5 field complexity (attractors 1-5), 6 orbit strength, 7 ribbon cohesion,
 *      8 trail length, 9 camera, 10 glow, 11 colour evolution, 12 bass move, 13 mid move, 14 treble detail, 15 beat move, 16 onset move, 17 brightness response, 19 field scale
 *  Variations (uVar): 0 Magnetic Ribbons, 1 Orbital Universe, 2 Solar Storm, 3 Electric Fields, 4 Cosmic Web */
export const MAGNETIC_VERT = VHEAD + PAL + /* glsl */ `
attribute vec4 aSeed;
uniform vec4 uCamA; uniform vec4 uCamB;
// Formation evolution: uForm = (from kind, to kind, morph 0..1, strength); uFxA = (accent progress, amplitude, type, speed); uFxB = (hue offset, hue spatial amount, seed, reserved); uFxC = (accent direction xyz, width)
uniform vec4 uForm; uniform vec4 uFxA; uniform vec4 uFxB; uniform vec4 uFxC;
// CR3 (CPU values): uMagA = (field-line density, spacing, variation, ring count); uMagB = (ring spacing, ring inclination variation, independent ring motion, effective complexity);
// uMagC = (flow strength, flow speed, pulse length, pulse frequency); uMagD = (flow direction mode, musical flow boost, number of centres, centre separation); uMagE = (interaction strength, centre movement, attract/repel balance, musical boost)
uniform vec4 uMagA; uniform vec4 uMagB; uniform vec4 uMagC; uniform vec4 uMagD; uniform vec4 uMagE;
varying vec3 vCol; varying float vAlpha;
float gBoost = 1.0; // many lines share the same particles, so each gets fewer: a modest compensation keeps dense fields visible
float gVis = 1.0;  // visibility of this particle's structure element under the (smoothed) complexity control: 1 = fully drawn
float gF = 0.0;   // 0..1 coordinate along the structure (field line, network edge, ribbon, vortex radius): colour flows along it
vec3 webNode(float i, float t){
  return vec3(h11(i * 7.1 + 1.0 + uFxB.z) - 0.5, (h11(i * 3.3 + 2.0 + uFxB.z) - 0.5) * 0.8, h11(i * 5.7 + 3.0 + uFxB.z) - 0.5) * 1.25 + 0.06 * vec3(sin(t * 0.4 + i), sin(t * 0.33 + i * 2.0), cos(t * 0.37 + i * 1.3));
}
vec3 ribbonLine(float j, float s, float t){
  return vec3(sin(s * 5.0 + t * 0.30 + j * 1.3) * 0.55, sin(s * 3.3 + t * 0.23 + j * 2.1) * 0.34, cos(s * 4.1 + t * 0.27 + j * 0.9) * 0.55) * (0.7 + 0.12 * j);
}
// Analytic formations (kind 1..6). Positions are in the same units as the seeded field (about +-0.8), so they share the camera, framing and trails.
vec3 formPos(float kind, float r1, float r2, float r3, float tt, float orbit){
  vec3 jit = vec3(h11(r1 * 91.7 + 1.0), h11(r2 * 53.3 + 2.0), h11(r3 * 17.9 + 3.0)) - 0.5;
  float fs = uP[19] * 0.85;
  gVis = 1.0; gBoost = 1.0;
  float cx = clamp(uMagB.w, 0.0, 1.0);
  if (kind < 1.5) {                                                                       // magnetic arcs: dipole field lines flowing from pole to pole
    if (r1 > 0.965) { gF = 0.5; return vec3((r3 - 0.5) * 0.26, 0.0, 0.0) * fs + jit * 0.006; }   // the bright magnet bar between the poles
    float nAz = floor(4.0 + 20.0 * uMagA.x + 0.5), nSh = floor(2.0 + 7.5 * uMagA.x + 0.5);              // field-line density: more azimuths and more shells (more lines, not brighter ones)
    float lineI = floor(min(r1 / 0.965, 0.9999) * nAz), shI = floor(r2 * nSh), hL = h11(lineI * 7.3 + shI * 3.1 + 5.0 + uFxB.z);
    gVis = 1.0 - smoothstep(cx, cx + 0.15, hL * 0.999 + 0.0) * step(cx, 0.999);                          // complexity: lines beyond the current complexity fade out smoothly
    gBoost = clamp(pow(nAz * nSh / 60.0, 0.4), 0.7, 1.9);
    float shell = (0.16 + 0.48 * uMagA.y * shI / max(nSh - 1.0, 1.0)) * (1.0 + (hL - 0.5) * uMagA.z * 0.5);   // the outermost shell stays where it was, shells are added between
    float phi = (lineI / nAz) * TAU + (hL - 0.5) * uMagA.z * 0.5 * (TAU / nAz) + tt * 0.06 * orbit;
    float s = fract(r3 + tt * 0.05 * (0.5 + 0.5 * orbit));
    float th = 0.22 + s * (3.14159 - 0.44); float sn = sin(th);
    float rr = shell * sn * sn * 1.9;
    gF = s;
    return vec3(rr * sn * cos(phi), rr * cos(th), rr * sn * sin(phi)) * fs + jit * 0.014;
  } else if (kind < 2.5) {                                                                // orbital rings: three inclined rings around a core
    float nR = clamp(floor(uMagA.w + 0.5), 1.0, 14.0);
    float j = min(floor(r2 * nR), nR - 1.0);
    float hR = h11(j * 11.7 + 3.0 + uFxB.z);
    float rad = 0.12 + 0.63 * uMagB.x * j / max(nR - 1.0, 1.0);                               // ring count and spacing: the outermost ring stays where it was, rings are added in between
    float indep = uMagB.z;                                                                     // independent ring motion: each ring has its own speed and direction
    float spd = (0.7 - 0.08 * j * 7.0 / nR) * (0.4 + orbit * 0.6) * (1.0 + indep * (hR - 0.5) * 1.6) * mix(1.0, hR > 0.5 ? 1.0 : -1.0, step(0.01, indep));
    float a = r3 * TAU + tt * spd;
    vec3 q = vec3(rad * cos(a), jit.y * 0.015, rad * sin(a)) + jit * 0.008;
    q = rotY(tt * 0.04 + j * 0.15 + tt * 0.09 * (hR - 0.5) * 2.0 * step(0.01, indep)) * (rotX(0.45 + 0.5 * uMagB.y * sin(j * 1.7 + hR * 3.0)) * q);
    if (r1 > 0.95) q = jit * 0.12;                                                        // luminous core
    gVis = 1.0 - smoothstep(max(cx * nR - 1.0, 0.0), max(cx * nR - 1.0, 0.0) + 1.0, j) * step(cx, 0.999);   // complexity: outer rings appear and disappear one by one
    gF = r1 > 0.95 ? 0.0 : (j + 1.0) / nR;
    return q * fs * 1.5;
  } else if (kind < 3.5) {                                                                // cosmic web: nodes joined by sagging filaments, with glowing nodes
    float i = floor(r1 * 8.0), off = 1.0 + floor(r2 * 3.0), j = mod(i + off, 8.0);
    vec3 A = webNode(i, tt * 0.3), B = webNode(j, tt * 0.3);
    float s = fract(r3 + tt * 0.04);
    vec3 perp = normalize(cross(B - A, vec3(0.3, 1.0, 0.2)) + vec3(0.001));
    vec3 q = mix(A, B, s) + perp * sin(3.14159 * s) * 0.07 * (jit.x * 2.0) + jit * 0.01;
    if (h11(r1 * 37.7 + r2 * 5.0) < 0.22) q = A + jit * 0.10;
    gVis = 1.0 - smoothstep(cx, cx + 0.15, h11(i * 5.3 + j * 2.9 + uFxB.z)) * step(cx, 0.999);                   // complexity: connections appear as it rises
    gF = fract((i + s) / 8.0);
    return q * fs;
  } else if (kind < 4.5) {                                                                // vortex: three spiral arms flowing inward and around
    float arm = floor(r1 * 3.0) / 3.0 * TAU;
    float u = fract(r2 - tt * 0.035 * (0.4 + orbit * 0.6));
    float rho = 0.05 + 0.78 * pow(u, 1.25);
    float th = arm + 4.2 * pow(rho, 0.6) + tt * 0.7 * orbit / sqrt(rho + 0.12) + jit.x * 0.28 * (0.4 + rho);
    gF = u;
    return vec3(rho * cos(th), (0.30 - rho) * 0.42 + jit.y * 0.05, rho * sin(th)) * fs * 1.05;
  } else if (kind < 5.5) {                                                                // interacting fields: independent centres that attract, repel, drift and deform each other's fields
    float nC = clamp(floor(uMagD.z + 0.5), 2.0, 4.0), inter = uMagE.x, bal = uMagE.z;
    vec3 Cs[4];
    for (int i = 0; i < 4; i++) {
      float fi = float(i); if (fi >= nC) break;
      float ang = fi / nC * TAU, R = uMagD.w * (0.34 + (nC > 2.5 ? 0.09 : 0.0));
      vec3 Ci = vec3(R * cos(ang) * (1.0 + 0.2 * sin(tt * 0.2)), 0.0, R * sin(ang) * 0.8);
      Ci += uMagE.y * 0.10 * vec3(sin(tt * 0.23 * (1.0 + 0.37 * fi) + fi * 2.1 + uFxB.z * 9.0), 0.6 * sin(tt * 0.31 + fi * 1.3), cos(tt * 0.19 * (1.0 + 0.2 * fi) + fi));   // each centre drifts on its own seeded path
      Ci *= 1.0 + bal * 0.22 * sin(tt * 0.2 + fi * 1.7) + uMagE.w * 0.1;                  // attraction / repulsion balance breathes the separation; the music widens it
      Cs[i] = Ci;
    }
    vec3 q; float ph = tt * 0.08 * orbit;
    if (r1 < 0.8) {                                                                        // swarms around the centres (alternating spin)
      float ci = min(floor(r1 / 0.8 * nC), nC - 1.0);
      vec3 Cc = Cs[0]; for (int i = 1; i < 4; i++) if (float(i) <= ci + 0.5 && float(i) < nC) Cc = Cs[i];
      float sgn = mod(ci, 2.0) < 0.5 ? 1.0 : -1.0;
      float rad = 0.07 + 0.2 * pow(r2, 1.2), a = r3 * TAU + sgn * tt * 0.9 * orbit / sqrt(rad + 0.05);
      q = Cc + rotX(-0.25 - 0.65 * mod(ci, 2.0)) * vec3(rad * cos(a) * 0.8, jit.y * 0.02, rad * sin(a));
      for (int i = 0; i < 4; i++) {                                                        // field interaction: the swarm is pulled toward (or pushed from) the other centres, deforming the fields
        if (float(i) >= nC) break;
        if (abs(float(i) - ci) < 0.5) continue;
        vec3 dv = Cs[i] - q; float w = exp(-dot(dv, dv) / 0.12);
        q += dv * w * inter * (0.22 + 0.3 * bal);
      }
      gF = ci / max(nC - 1.0, 1.0);
      gVis = 1.0;
    } else {                                                                               // field lines bridging neighbouring centres, bulging round the axis
      float pi = min(floor(r2 * nC), nC - 1.0);
      vec3 A = Cs[0], B = Cs[1];
      for (int i = 0; i < 4; i++) { if (float(i) >= nC) break; if (abs(float(i) - pi) < 0.5) { A = Cs[i]; B = Cs[int(mod(float(i) + 1.0, nC))]; } }
      float az = floor(fract(r2 * nC) * 6.0) / 6.0 * TAU, s = fract(r3 + tt * 0.07 * (0.5 + orbit * 0.5));
      float bulge = sin(3.14159 * s) * (0.34 - 0.06 * (nC - 2.0));
      q = mix(A, B, s) + normalize(cross(B - A, vec3(0.2, 1.0, 0.1)) + vec3(1e-4)) * cos(az) * bulge + normalize(cross(cross(B - A, vec3(0.2, 1.0, 0.1)), B - A) + vec3(1e-4)) * sin(az) * bulge;
      gF = s;
      gVis = 1.0 - smoothstep(cx, cx + 0.15, h11(az * 3.0 + pi * 5.0 + uFxB.z)) * step(cx, 0.999);
    }
    return rotY(ph) * q * fs * 1.1;
  } else {                                                                                // magnetic ribbons: five twisting bands that bend and change orientation
    float j = min(floor(r2 * 5.0), 4.0);
    float s = fract(r3);
    vec3 c0 = ribbonLine(j, s, tt), c1 = ribbonLine(j, s + 0.02, tt);
    vec3 T = normalize(c1 - c0 + vec3(1e-4));
    vec3 N = normalize(cross(T, vec3(0.2, 1.0, 0.1)));
    vec3 Bn = cross(T, N);
    float tw = s * 7.0 + tt * 0.55 + j;
    gF = s;
    return (c0 * (1.0 + 0.25 * (cx - 1.0) * 0.0) + (jit.x * 2.0 * 0.13) * (cos(tw) * N + sin(tw) * Bn * (0.6 + 0.4 * cx)) + N * sin(s * 11.0 + tt * 0.8 + j) * 0.07 * cx * step(cx, 0.999)) * fs;
  }
}
vec3 attractorAt(float k, float t){
  return vec3(sin(t * (0.37 + 0.21 * k) + k * 1.7) * 0.55, sin(t * (0.53 + 0.17 * k) + k * 2.3) * 0.30, cos(t * (0.29 + 0.13 * k) + k * 0.9) * 0.55);
}
void main(){
  float r1 = aSeed.x, r2 = aSeed.y, r3 = aSeed.z, trail = aSeed.w;
  float nAtt = clamp(floor(uP[5] + 0.5), 1.0, 5.0);
  if (uVar > 2.5) nAtt = max(nAtt, 2.0);
  float k = min(floor(r1 * nAtt), nAtt - 1.0);
  float tt = uPhase - trail * 8.0 * (0.03 + 0.42 * uP[8]);
  float bass = uAud.x * uP[12], mid = uAud.y * uP[13], treb = uAud.z * uP[14], beat = uAud2.x * uP[15], ons = uAud2.z * uP[16];
  float orbit = uP[6];

  float rho0 = 0.08 + 0.55 * pow(r2, 1.3);
  if (uVar > 0.5 && uVar < 1.5) rho0 = 0.10 + 0.075 * floor(r2 * 7.0);                 // orbital universe: discrete rings
  float rho = rho0 * uP[19] / (1.0 + 0.35 * uP[2]);                                      // attraction pulls radii inward
  rho *= 1.0 + 0.40 * bass + 0.08 * beat;                                                // bass / beat expand the formation
  rho += uP[3] * 0.04 * (ons + 0.5 * bass) * (0.4 + r2);                                 // repulsion: outward bursts on onsets and bass
  float omega = orbit * 0.38 / sqrt(rho + 0.06);
  float th = r3 * 6.2831853 + tt * omega;
  float ecc = 1.0 + 0.35 * sin(tt * 0.21 + k * 1.3 + r1 * 40.0) * (0.3 + mid);
  vec3 p = vec3(rho * cos(th) * ecc, 0.0, rho * sin(th));
  float spreadT = (1.0 - uP[7]) * (h11(r1 * 91.7 + r2 * 13.1) - 0.5) * 3.0;              // low cohesion = clouds, high = thin ribbons / rings
  float tilt = h11(k + 3.0) * 3.14159 + spreadT * 0.5 + 0.25 * sin(tt * 0.1 + k);
  p = rotY(h11(k + 7.0) * 6.2831853 + tt * 0.05) * (rotX(tilt) * p);
  vec3 A = attractorAt(k, tt * 0.3) * uP[19];
  vec3 pos = A + p;

  if (uVar > 1.5 && uVar < 2.5) {                                                         // solar storm: flares thrown off the attractors
    vec3 dir = normalize(p + vec3(0.0001));
    float fl = pow(h11(r1 * 53.0 + r3 * 17.0), 5.0);
    pos += dir * fl * (0.10 + 0.2 * bass + 0.08 * ons) * (0.5 + 0.5 * sin(tt * 0.9 + r3 * 30.0));
  }
  if (uVar > 2.5) {                                                                       // electric fields / cosmic web: arcs between attractors
    float k2 = mod(k + 1.0 + floor(r2 * max(1.0, nAtt - 1.0)), nAtt);
    vec3 B = attractorAt(k2, tt * 0.3) * uP[19];
    float s = fract(r3 + tt * 0.06 * orbit);
    vec3 perp = normalize(cross(B - A, vec3(0.3, 1.0, 0.2)) + vec3(0.001));
    float lane = (r2 - 0.5) * 2.0;
    float arc = sin(3.14159 * s) * (uVar > 3.5 ? 0.06 : 0.28) * (1.0 + bass + 0.5 * ons);
    pos = mix(A, B, s) + perp * lane * arc + p * 0.12 * (1.0 - uP[7]);
  }

  // Formation evolution (see uForm): particles travel from the previous formation's path to the next one's, each with its own stagger; the free field (0) is the original path above.
  if (uForm.w > 0.001) {
    float ex = 1.0 + 0.30 * bass + 0.05 * beat;
    float bF = uForm.x, bT = uForm.y, mP = smoothstep(r1 * 0.35, 0.65 + r1 * 0.35, uForm.z);
    gVis = 1.0; vec3 pT = bT < 0.5 ? pos : formPos(bT, r1, r2, r3, tt, orbit) * ex; float gT = bT < 0.5 ? 0.0 : gF; float visT = bT < 0.5 ? 1.0 : gVis;
    vec3 fp = pT; float gM = gT;
    if (uForm.z < 0.999) {
      gVis = 1.0; vec3 pF = bF < 0.5 ? pos : formPos(bF, r1, r2, r3, tt, orbit) * ex; float gFr = bF < 0.5 ? 0.0 : gF; float visF = bF < 0.5 ? 1.0 : gVis; visT = mix(visF, visT, mP);
      fp = mix(pF, pT, mP) + normalize(cross(pT - pF, vec3(0.3, 1.0, 0.2)) + vec3(1e-4)) * sin(3.14159 * mP) * 0.16 * (h11(r2 * 29.0 + r3 * 7.0) - 0.5);
      gM = mix(gFr, gT, mP);
    }
    pos = mix(pos, fp, uForm.w); gF = gM; gVis = visT;
  } else gVis = 1.0;
  // travelling energy (CR3): pulses move along the structure's own path coordinate (field line, ring, ribbon, bridge): a moving swell in size, colour and light, not a flash of the whole picture
  float fl = 0.0;
  if (uMagC.x > 0.001 && uForm.w > 0.001 && uForm.y > 0.5) {
    float dirS = uMagD.x < 0.5 ? 1.0 : (uMagD.x < 1.5 ? -1.0 : (h11(floor(r1 * 16.0) * 3.7 + uFxB.z) > 0.5 ? 1.0 : -1.0));
    float q0 = fract(gF * uMagC.w * 2.0 - tt * uMagC.y * (1.0 + uMagD.y) * 0.35 * dirS + h11(floor(r1 * 12.0) * 1.7) * 0.5);
    fl = exp(-pow((q0 - 0.5) / max(uMagC.z * 0.5, 0.03), 2.0)) * uMagC.x;
  }
  // Musical accent (uFxA/uFxC): a bounded spatial event. Positions only; luminance is untouched.
  float fxRing = 0.0;
  if (uFxA.y > 0.001) {
    float pr = uFxA.x, amp = uFxA.y, R = pr * 1.7 * uFxA.w, wd = max(uFxC.w, 0.08);
    vec3 dir = normalize(uFxC.xyz + vec3(1e-4));
    int ty = int(uFxA.z + 0.5);
    if (ty == 0) { float rl = length(pos); float qq = (rl - R) / wd; fxRing = exp(-qq * qq); pos += normalize(pos + vec3(1e-4)) * fxRing * amp * 0.75; }
    else if (ty == 1) { float al = dot(pos, dir); float qq = (al - (R - 0.9)) / (wd * 1.4); fxRing = exp(-qq * qq); vec3 sd = normalize(cross(dir, vec3(0.0, 1.0, 0.3))); pos += (sd * sin(al * 9.0 + uPhase) + vec3(0.0, 1.0, 0.0) * cos(al * 7.0)) * fxRing * amp * 0.3; }
    else if (ty == 2) { fxRing = 1.0; pos *= 1.0 + amp * 0.42; }
    else if (ty == 3) { vec3 A0 = attractorAt(0.0, tt * 0.3) * uP[19]; vec3 dv = pos - A0; float dl = length(dv) + 0.02; fxRing = exp(-dl * dl / 0.35); pos += dv / dl * fxRing * amp * 0.5; }
    else if (ty == 4) { fxRing = 1.0; pos += vec3(sin(gF * 12.0 + uPhase * 2.0), cos(gF * 9.0 + uPhase * 1.6), sin(gF * 7.0 - uPhase * 1.2)) * amp * 0.26; }
    else { float al = dot(pos, dir); float qq = (al - (R - 0.9)) / (wd * 1.6); fxRing = exp(-qq * qq); pos += dir * fxRing * amp * 0.5; }
  }

  vec3 q = pos * 3.0 + tt * 0.4;                                                           // flow-field turbulence (smooth, layered sines)
  pos += vec3(sin(q.y * 1.7 + q.z), sin(q.z * 1.9 + q.x), sin(q.x * 1.3 + q.y)) * uP[4] * (0.03 + 0.07 * mid);
  pos += vec3(sin(tt * 6.0 + r1 * 40.0), sin(tt * 5.3 + r2 * 40.0), sin(tt * 6.7 + r3 * 40.0)) * 0.012 * treb;
  pos *= 1.0 + 0.05 * beat;

  // Shared cinematic camera (cinematic workstream WP3): uCamB = (yaw, pitch, roll, fov zoom factor), uCamA = (pan x, pan y, dolly, auto-turn enabled). The legacy slow auto-turn
  // ("Camera movement", uP[9]) is kept as an extra gentle swing but is switched off in Static mode, so a static camera is genuinely still.
  float cam = uP[9] * uCamA.w;
  float yaw = uCamB.x + uPhase * 0.05 * cam + uMod.w * 0.3, pitch = uCamB.y + 0.18 * sin(uPhase * 0.03) * cam;
  float cy = cos(yaw), sy = sin(yaw), cp = cos(pitch), sp = sin(pitch);
  vec3 c = vec3(cy * pos.x - sy * pos.z, pos.y, sy * pos.x + cy * pos.z);
  c = vec3(c.x, cp * c.y - sp * c.z, sp * c.y + cp * c.z);
  float cr = cos(uCamB.z), sr = sin(uCamB.z);
  c.xy = vec2(cr * c.x - sr * c.y, sr * c.x + cr * c.y);
  c.xy -= uCamA.xy;
  float zc = max(c.z + 2.4 - uCamA.z, 0.9);                                                // near plane: the view never passes through the projection centre
  float zoomF = 1.0 / max(uCamB.w, 0.3);
  float aspect = uRes.x / uRes.y;
  gl_Position = vec4(c.x * 2.2 * zoomF / zc / aspect, c.y * 2.2 * zoomF / zc, 0.0, 1.0);
  gl_PointSize = clamp(uP[1] * 1.6 * (uRes.y / 720.0) * (1.6 * zoomF / zc) * (0.5 + 0.9 * r2) * (1.0 - 0.55 * trail) * (1.0 + 0.5 * treb) * (1.0 + 0.9 * fl), 4.5, 64.0);
  float hue = (uFxB.w > 0.5 ? 0.0 : uP[11] * uPhase * 0.02) + k * 0.22 + length(p) * 0.9 + 0.1 * r3 + uFxB.x + uFxB.y * gF * (uForm.w > 0.001 ? 1.0 : 0.0) + fxRing * uFxA.y * 0.12 + fl * 0.09;
  vCol = palLoop(hue) * 1.2;
  vAlpha = uP[0] * pow(1.0 - trail, 1.6) * 0.28 * (0.35 + 0.5 * uP[10]) * (1.0 + uP[17] * 0.30 * uAud2.x) * gVis * gBoost * (1.0 + 1.1 * fl);
}`;
export const MAGNETIC_FRAG = /* glsl */ `
precision highp float;
varying vec3 vCol; varying float vAlpha; uniform float uBright;
vec3 enc(vec3 c){ c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0/2.4)) - 0.055, step(vec3(0.0031308), c)); }
void main(){
  float d = length(gl_PointCoord - 0.5);
  float a = exp(-d * d * 6.0) * step(d, 0.5);
  gl_FragColor = vec4(enc(vCol * uBright) * a * vAlpha, 1.0);
}`;

/** Harmonic Ribbons. Each ribbon is the recent trajectory of a moving head point (so it flows like silk). Vertex attribute aRib = (ribbon index, s 0..1 along the tail, side -1/+1).
 *  uP: 0 ribbons, 1 width, 2 length, 3 amplitude, 4 curvature, 5 twist, 6 rotation, 7 frequency separation, 8 colour evolution, 9 camera, 10 glow, 11 bass, 12 mid, 13 treble, 14 beat, 15 onset, 16 brightness response
 *  Variations: 0 Harmonic Flow, 1 Electric Silk, 2 Frequency Weave, 3 Cosmic Ribbons, 4 Aurora Threads */
export const RIBBON_VERT = VHEAD + PAL + /* glsl */ `
attribute vec3 aRib;
varying vec3 vCol; varying float vSide; varying float vS; varying float vGlow; varying float vShade; varying float vPulse;
float specAtV(float x){
  float k = clamp(x, 0.0, 1.0) * 63.0; int i = int(floor(k)); int j = min(i + 1, 63);
  return mix(uSpec[i], uSpec[j], k - float(i));
}
float nRib(){ return max(1.0, floor(uP[0] + 0.5)); }
float hr(float x){ return fract(sin(x * 91.3458 + 3.17) * 47453.5453); }
/* CV2B.4 additions (uP 17..23): 17 independent movement, 18 depth layering / parallax, 19 musical deformation, 20 energy pulses, 21 pulse speed, 22 3D shading, 23 pulse width */
vec3 ribbonPos(float k, float s, float bandE){
  float n = nRib();
  float f = (k + 0.5) / n;
  float spd = 1.0 + uP[17] * (hr(k) - 0.5) * 0.9;                                           // independent ribbon movement: own speed and phase
  float tau = uPhase * 0.30 * spd + uP[17] * hr(k + 7.0) * 5.0 - s * (0.35 + 1.6 * uP[2]);
  float amp = (0.55 + uP[3] * (0.18 + 0.85 * bandE)) ;
  float curv = 0.4 + uP[4];
  vec3 c;
  if (uVar < 0.5) {                                                                         // harmonic flow
    c = vec3(sin(tau * 0.50 + k * 0.9) * 0.60 + 0.22 * curv * sin(tau * 1.3 + k * 2.1), sin(tau * 0.37 + k * 1.7) * 0.32 + 0.12 * curv * sin(tau * 0.9 + k), cos(tau * 0.43 + k * 1.1) * 0.55);
  } else if (uVar < 1.5) {                                                                  // electric silk: tighter, faster wobble
    c = vec3(sin(tau * 0.9 + k * 1.3) * 0.45 + 0.20 * curv * sin(tau * 2.6 + k * 3.0), sin(tau * 0.7 + k * 2.1) * 0.30 + 0.16 * curv * sin(tau * 2.1 + k), cos(tau * 0.8 + k * 0.7) * 0.45);
  } else if (uVar < 2.5) {                                                                  // frequency weave (CV2B.5): alternate ribbons wind in opposite directions so they cross and weave; each turns at its own frequency-dependent rate and breathes with its own band
    float dir = (mod(k, 2.0) < 0.5) ? 1.0 : -1.0;
    float wv = 0.30 + 0.95 * f;                                                              // low (bass) ribbons turn slowly and wide, high (treble) ribbons turn quickly and tight
    float a = dir * tau * wv * 0.9 + f * 6.2831853 + k * 0.4;
    float r = 0.30 + 0.50 * (1.0 - 0.45 * f) * (1.0 + 0.30 * min(bandE, 1.4)) + 0.05 * curv * sin(tau * 1.1 + k);
    float yy = (f - 0.5) * 1.05 + 0.14 * curv * sin(tau * 0.55 + k) + 0.18 * sin(a * 2.0 + dir * k);
    c = vec3(cos(a) * r, yy, sin(a) * r * 0.92);
  } else if (uVar < 3.5) {                                                                  // cosmic ribbons: broad spiral arms
    float a = tau * 0.35 + f * 6.2831853 + s * 2.0;
    float r = 0.15 + 0.62 * (0.35 + 0.65 * f) * (0.7 + 0.3 * sin(tau * 0.4 + k));
    c = vec3(cos(a) * r, 0.14 * sin(tau * 0.8 + k * 2.0) * curv, sin(a) * r);
  } else {                                                                                  // aurora threads: tall, slow curtains
    c = vec3((f - 0.5) * 1.7 + 0.18 * curv * sin(tau * 0.8 + k * 0.7), sin(tau * 0.45 + k) * 0.55 + 0.18 * curv * sin(tau * 1.5 + k * 1.9), -0.2 + 0.35 * sin(tau * 0.3 + k * 1.3));
  }
  c *= amp;
  c.z += uP[18] * (hr(k + 3.0) - 0.5) * 1.3;                                                 // depth layers: ribbons sit at different distances (parallax follows the camera)
  c.xy *= 1.0 + uP[18] * (hr(k + 3.0) - 0.5) * 0.35;
  { float dm = uP[19] * (0.06 + 0.20 * bandE) * sin(3.14159 * s);                              // musical deformation: travelling ripples along each ribbon, bass-led
    c.y += dm * sin(s * 14.0 - uPhase * 1.4 + k * 2.0);
    c.x += dm * 0.6 * sin(s * 23.0 + uPhase * 2.2 + k) * (0.5 + 0.5 * uAud.z); }
  float tw = uP[5] * (s - 0.5) * 2.0 + uMod.y * 0.5;
  float ang = uPhase * 0.06 * uP[6] + tw;
  float cs = cos(ang), sn = sin(ang);
  return vec3(cs * c.x - sn * c.z, c.y, sn * c.x + cs * c.z);
}
vec3 project(vec3 p){
  float cam = uP[9];
  float yaw = uPhase * 0.05 * cam + uMod.w * 0.3, pitch = 0.3 + 0.2 * sin(uPhase * 0.03) * cam;
  float cy = cos(yaw), sy = sin(yaw), cp = cos(pitch), sp = sin(pitch);
  vec3 c = vec3(cy * p.x - sy * p.z, p.y, sy * p.x + cy * p.z);
  c = vec3(c.x, cp * c.y - sp * c.z, sp * c.y + cp * c.z);
  float zc = max(c.z + 2.3, 0.9);
  float aspect = uRes.x / uRes.y;
  return vec3(c.x * 2.2 / zc / aspect, c.y * 2.2 / zc, zc);
}
void main(){
  float k = aRib.x, s = aRib.y, side = aRib.z;
  float n = nRib();
  float f = (k + 0.5) / n;
  float sep = uP[7];
  float band = specAtV(pow(f, 1.4));                                                          // each ribbon follows its own part of the spectrum
  float low = uAud.x * uP[11], mid = uAud.y * uP[12], hi = uAud.z * uP[13];
  float bandE = mix(uAud.w, band, sep) * (0.5 + 0.5 * mix(low, hi, f)) + mid * 0.25 * sin(f * 9.0) + 0.5 * low * (1.0 - f) + uAud2.x * uP[14] * 0.18 + uAud2.z * uP[15] * 0.2;
  vec3 c0 = ribbonPos(k, s, bandE);
  vec3 c1 = ribbonPos(k, min(1.0, s + 0.02), bandE);
  vec3 p0 = project(c0), p1 = project(c1);
  float aspect = uRes.x / uRes.y;
  vec2 d = vec2((p1.x - p0.x) * aspect, p1.y - p0.y);
  d = (length(d) < 1e-5) ? vec2(1.0, 0.0) : normalize(d);
  vec2 nrm = vec2(-d.y, d.x);
  float taper = pow(max(0.0, sin(3.14159 * s)), 0.55) * (0.15 + 0.85 * smoothstep(0.0, 0.3, s));   // the head end narrows quickly (a wide band folds into a fan where the head turns sharply)
  float roll = s * 5.0 + uPhase * 0.4 * (0.5 + uP[5]) + k * 1.7;                                // the ribbon twists about its own path: a flat band that turns edge-on and face-on
  float flat_ = mix(1.0, 0.3 + 0.7 * abs(cos(roll)), uP[22]);
  float pph = fract(s * 1.6 - uPhase * 0.22 * uP[21] + hr(k + 11.0));                            // travelling energy pulses along the ribbon
  float pul = uP[20] * exp(-pow((pph - 0.5) / (0.04 + 0.16 * uP[23]), 2.0));
  float w = min(0.14, max(2.4 / uRes.y * smoothstep(0.0, 0.1, s) * (1.0 - smoothstep(0.9, 1.0, s)), uP[1] * 0.026 * (1.0 + 0.6 * min(bandE, 1.5) + 0.4 * min(hi, 1.5) + 0.15 * pul) * flat_ * taper * (1.8 / p0.z)));
  gl_Position = vec4(p0.x + nrm.x * side * w / aspect, p0.y + nrm.y * side * w, 0.0, 1.0);
  vSide = side; vS = s;
  float weave = (uVar > 1.5 && uVar < 2.5) ? 1.0 : 0.0;
  vCol = palLoop(uP[8] * uPhase * 0.02 + f * (0.8 + 0.8 * weave) + s * 0.35 + weave * ((mod(k, 2.0) < 0.5) ? 0.0 : 0.17)) * 1.1;   // Frequency Weave: wider hue spread across the spectrum, the two winding directions a hue apart
  vGlow = (0.35 + 0.5 * uP[10]) * mix(1.0, clamp(2.6 / (p0.z + 0.6), 0.45, 1.4), uP[18]);   // far ribbons are dimmer
  vShade = sin(roll); vPulse = pul;
}`;
export const RIBBON_FRAG = /* glsl */ `
precision highp float;
varying vec3 vCol; varying float vSide; varying float vS; varying float vGlow; varying float vShade; varying float vPulse;
uniform float uBright; uniform vec4 uAud2; uniform float uP[24];
vec3 enc(vec3 c){ c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0/2.4)) - 0.055, step(vec3(0.0031308), c)); }
void main(){
  float e = 1.0 - abs(vSide);
  float body = smoothstep(0.0, 0.7, e);
  float core = pow(e, 3.0);
  float fade = pow(1.0 - vS, 0.7) * smoothstep(0.0, 0.3, vS);
  float cyl = sqrt(max(0.0, 1.0 - vSide * vSide));                                           // cylinder normal across the width
  float lit = mix(1.0, 0.40 + 0.80 * cyl * (0.75 + 0.25 * vShade) + 0.35 * pow(cyl, 8.0), uP[22]);
  float a = (body * 0.40 + core * 0.55) * vGlow * fade * lit * (1.0 + uP[16] * 0.30 * uAud2.x + 0.8 * vPulse);
  gl_FragColor = vec4(enc((vCol + vec3(0.1 * vPulse)) * uBright) * a, 1.0);
}`;

/** Liquid Light: domain-warped procedural flow field, iso-line streams over a fluid body. Smear = number of warp iterations (a procedural stand-in for trails; true frame feedback arrives with Infinite Feedback).
 *  uP: 1 distortion, 2 turbulence, 3 complexity, 4 stream width, 5 stream count, 6 smear, 7 colour blend, 8 symmetry, 9 glow, 10 colour evolution, 11 bass, 12 mid, 13 treble, 14 beat, 15 onset, 16 brightness response
 *  Variations: 0 Liquid Rainbow, 1 Electric Ink, 2 Molten Light, 3 Ocean Currents, 4 Aurora Fluid */
export const LIQUID_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform vec2 uRes; uniform float uPhase; uniform float uSpec[64]; uniform vec4 uAud; uniform vec4 uAud2; uniform float uPal[24]; uniform vec3 uBg;
uniform float uBright; uniform float uP[24]; uniform vec4 uMod; uniform float uVar;
const float TAU = 6.2831853;
` + PAL + /* glsl */ `
float hash21(vec2 p){ p = mod(p, 289.0); vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0,0.0)), f.x), mix(hash21(i + vec2(0.0,1.0)), hash21(i + vec2(1.0,1.0)), f.x), f.y); }
vec2 curl(vec2 p, float t){
  float e = 0.02;
  float a = vn(p + vec2(0.0, e) + t) - vn(p - vec2(0.0, e) + t);
  float b = vn(p + vec2(e, 0.0) + t) - vn(p - vec2(e, 0.0) + t);
  return vec2(a, -b) / (2.0 * e);
}
float fbm(vec2 p, float oct){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { if (float(i) >= oct) break; s += a * vn(p); p = p * 2.03 + 11.7; a *= 0.5; } return s; }
vec2 rot2(vec2 p, float a){ float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
/* CV2B.4 additions (uP 17..23): 17 viscosity, 18 flow direction (rad), 19 direction drift, 20 musical ripples, 21 musical waves, 22 colour separation. */
void main(){
  vec2 p = (vUv - 0.5) * vec2(uRes.x / uRes.y, 1.0) * 2.0;
  float sym = max(1.0, floor(uP[8] + 0.5));
  if (sym > 1.5) { float a = atan(p.y, p.x), r = length(p); float seg = TAU / sym; a = abs(mod(a, seg) - seg * 0.5); p = vec2(cos(a), sin(a)) * r; }
  float bass = uAud.x * uP[11], mid = uAud.y * uP[12], treb = uAud.z * uP[13], beat = uAud2.x * uP[14], ons = uAud2.z * uP[15];
  float visc = clamp(uP[17], 0.0, 1.0), cs = clamp(uP[22], 0.0, 1.0);
  float t = uPhase * 0.18 * (1.0 - 0.4 * visc);                                          // thicker fluid moves more slowly
  float warp = uP[1] * (1.0 + 1.0 * bass) * (1.0 - 0.35 * visc);                           // bass swells the large-scale distortion
  float turb = uP[2] * (0.6 + 1.4 * mid) * (1.0 - 0.5 * visc);                              // mids drive the turbulence
  float flowAng = uP[18] + uP[19] * (uPhase * 0.035 + 0.7 * sin(uPhase * 0.011)) + (mid - 0.2) * 1.2;   // base direction + slow drift + mid steering
  vec2 flow = vec2(cos(flowAng), sin(flowAng));
  vec2 q = p * (1.0 - 0.03 * beat);
  q += flow * ons * 0.10;                                                                 // onsets push the flow
  // musical waves (bass): broad travelling swells across the fluid
  q += vec2(sin(q.y * 1.7 + t * 1.6), cos(q.x * 1.3 - t * 1.2)) * uP[21] * (0.03 + 0.14 * bass);
  // musical ripples (beat + treble): rings spreading from two drifting disturbance points
  for (int k = 0; k < 2; k++) {
    vec2 c = vec2(sin(t * (0.7 + 0.31 * float(k)) + float(k) * 2.4), cos(t * (0.53 + 0.17 * float(k)) + float(k) * 1.3)) * 0.7;
    vec2 dv = p - c; float r = length(dv) + 1e-4;
    float ring = sin(r * (11.0 + 5.0 * treb) - uPhase * (1.2 + 1.5 * treb) - float(k) * 1.9) * exp(-r * 1.4);
    q += dv / r * ring * uP[20] * (0.012 + 0.05 * (0.7 * beat + 0.6 * treb));
  }
  float iters = clamp(uP[6], 1.0, 6.0);
  for (int i = 0; i < 6; i++) {
    if (float(i) >= iters) break;
    vec2 c = curl(q * (0.9 + 0.15 * float(i)) + float(i) * 3.1, t * (0.6 + 0.2 * float(i)));
    q += c * warp * 0.055 + flow * 0.05 * turb * sin(t + float(i) * 1.7);
  }
  float lod = clamp(log2(uRes.y / 24.0), 1.0, 5.0);                                       // never ask for detail finer than the pixel grid
  float oct = min(clamp(uP[3] + treb * 1.5 - visc * 1.2, 1.0, 5.0), lod);                   // treble sharpens (more octaves), viscosity smooths
  // each variation has its own flow geometry: laminar horizontal currents, vertical curtains, or isotropic eddies
  vec2 an = (uVar > 2.5 && uVar < 3.5) ? vec2(0.5, 1.6) : (uVar > 3.5) ? vec2(0.55, 1.5) : vec2(1.0);
  vec2 qa = rot2(q, -uP[18]) * an;
  float f = fbm(qa * 1.4 + vec2(t * 0.7, -t * 0.4), oct);
  float f2 = fbm(qa * 2.3 - vec2(t * 0.5, t * 0.3) + 7.0, oct);
  float field = f * 0.75 + f2 * 0.25;
  float count = max(2.0, uP[5]) * ((uVar > 0.5 && uVar < 1.5) ? 1.4 : (uVar > 1.5 && uVar < 2.5) ? 0.55 : 1.0);
  float w = clamp(uP[4], 0.04, 1.0) * ((uVar > 0.5 && uVar < 1.5) ? 0.35 : (uVar > 1.5 && uVar < 2.5) ? 1.4 : 1.0) * (1.0 + 0.6 * visc);
  float ph = field * count * 3.14159 + t * 0.8;
  float line = 1.0 - smoothstep(0.0, w * 0.5 + fwidth(ph) * 2.5, abs(sin(ph)));   // edge softness follows the pixel footprint (no thin shimmering lines)
  // colour separation: the colour follows the local flow direction as well as the field value, and the contrast of the field is stretched so neighbouring streams take clearly different colours
  vec2 vel = curl(qa * 0.9, t * 0.6);
  float dirHue = (vel.x * 0.6 + vel.y * 0.4) / (length(vel) + 0.3) * 0.55;   // continuous in the flow direction (an atan() would leave a hard seam where the angle wraps)
  float fieldC = smoothstep(0.18, 0.82, field);
  float hue = mix(field * (0.6 + 0.8 * uP[7]), fieldC * 1.3 + dirHue * 0.9, cs * 0.85) + uP[10] * uPhase * 0.02 + 0.15 * line;
  if (uVar > 3.5) hue += p.y * 0.12;                                                        // aurora: colour changes with height
  vec3 c1 = palLoop(hue);
  vec3 c2 = palLoop(hue + 0.5);
  float body = (uVar > 0.5 && uVar < 1.5) ? 0.02 : (uVar > 1.5 && uVar < 2.5) ? 0.10 : 0.04;
  float fold = smoothstep(0.42, 0.90, field);
  vec3 col = uBg + c1 * (body + (0.28 + 0.40 * cs) * fold) * (0.8 + 0.2 * uP[16] * uAud2.x);
  col += c2 * cs * 0.07 * (1.0 - smoothstep(0.1, 0.45, field));                                     // complementary colour in the troughs
  col += palLoop(hue + 0.18) * line * (((uVar > 0.5 && uVar < 1.5) ? 0.6 : 0.3) + 0.3 * uP[9]);
  col += c1 * pow(max(0.0, field - 0.5), 2.0) * uP[9] * ((uVar > 1.5 && uVar < 2.5) ? 1.6 : 0.9);   // soft glow on the bright folds
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col = max(vec3(0.0), mix(vec3(lum), col, 1.0 + 0.5 * cs));                              // keep colours saturated (no grey mixing)
  gl_FragColor = vec4(enc(col * uBright), 1.0);
}`;
