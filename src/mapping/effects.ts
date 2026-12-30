/**
 * The mapping effect library. Entries marked "vdj" compile the VDJ Studio's own factory fragment shaders (same code, same
 * uniform block, same parameter packing and palettes). The rest are mapping-specific. "outline" effects are not pictures:
 * the renderer draws them along each surface's real edge.
 */
import { factoryPalette, hexToSrgb, srgbToLinear, FACTORY_PALETTES } from "../vdj/palette/palette";
import { FACTORY_PRESETS } from "../vdj/presets/registry";
import { FRAGMENTS } from "../vdj/presets/shaders";
import type { SurfaceSource } from "./model";

export type EffectCategory = "Geometric" | "Particles" | "Plasma & flow" | "Tunnels" | "Gradients & waves" | "Architectural" | "Outlines" | "Spectrum";
export type Mood = "calm" | "mid" | "high";
export interface EffectDef {
  id: string; name: string; category: EffectCategory; mood: Mood;
  /** Labels of the two adjustable values. */
  p1: string; p2: string;
  kind: "shader" | "vdj" | "outline";
  /** GLSL body (kind "shader"/"outline") or VDJ preset program name (kind "vdj"). */
  code: string;
}

const E = (id: string, name: string, category: EffectCategory, mood: Mood, p1: string, p2: string, code: string, kind: EffectDef["kind"] = "shader"): EffectDef => ({ id, name, category, mood, p1, p2, code, kind });

/** Uniforms available to mapping shaders: uv, uT (phase s), uP1, uP2, uAud (bass, mid, treble, level), uBeat (0..1 decaying), uBar (beats into bar 0..4), pal(t). */
export const HEAD = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform float uT, uP1, uP2, uBeat, uBar; uniform vec4 uAud; uniform float uPal[24];
const float TAU = 6.2831853;
vec3 palAt(float t){ t = clamp(t,0.0,1.0)*7.0; int i = int(min(6.0, floor(t))); float f = t-float(i);
  return mix(vec3(uPal[i*3],uPal[i*3+1],uPal[i*3+2]), vec3(uPal[i*3+3],uPal[i*3+4],uPal[i*3+5]), f); }
vec3 pal(float t){ return palAt(abs(fract(t)*2.0-1.0)); }
float h21(vec2 p){ p = mod(p,289.0); vec3 q = fract(vec3(p.xyx)*0.1031); q += dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<4;i++){ s+=a*vn(p); p=p*2.03+7.1; a*=0.5; } return s; }
vec3 enc(vec3 c){ c=clamp(c,0.0,1.0); return mix(c*12.92, 1.055*pow(c,vec3(1.0/2.4))-0.055, step(vec3(0.0031308),c)); }
`;
export const EFFECTS: readonly EffectDef[] = [
  E("hex-pulse", "Hex pulse", "Geometric", "mid", "Cells", "Line width", `
    vec2 g = uv*(3.0+uP1*9.0)*vec2(1.0,1.1547); float row=floor(g.y); g.x += mod(row,2.0)*0.5; vec2 id=floor(g), f=fract(g)-0.5;
    float d = max(abs(f.x), abs(f.x)*0.5+abs(f.y)*0.866); float wave = 0.5+0.5*sin(length(id)*0.9 - uT*2.0);
    c = pal(h21(id)*0.3+wave*0.4) * (smoothstep(0.06+uP2*0.1, 0.0, abs(d-0.42)) + 0.25*wave*uAud.x);`),
  E("squares", "Concentric squares", "Geometric", "mid", "Rings", "Twist", `
    float a = uP2*0.8*sin(uT*0.3); p = mat2(cos(a),-sin(a),sin(a),cos(a))*p; float d = max(abs(p.x),abs(p.y));
    float k = d*(4.0+uP1*14.0) - uT; c = pal(floor(k)*0.13 + 0.1) * smoothstep(0.45,0.15,abs(fract(k)-0.5)) * (0.6+0.4*uAud.x);`),
  E("kaleido", "Kaleidoscope", "Geometric", "high", "Segments", "Detail", `
    float r=length(p), a=atan(p.y,p.x); float seg=TAU/(3.0+floor(uP1*9.0)); a=abs(mod(a+uT*0.15,seg)-seg*0.5);
    vec2 q=vec2(cos(a),sin(a))*r*(3.0+uP2*6.0); float n=fbm(q+vec2(uT*0.25,-uT*0.2)); c = pal(n*1.6+r) * smoothstep(0.25,0.75,n+uAud.y*0.15);`),
  E("starfield", "Starfield", "Particles", "calm", "Density", "Star size", `
    float r=length(p), a=atan(p.y,p.x)/TAU+0.5;
    for(int i=0;i<3;i++){ float fi=float(i); float z=fract(uT*0.12+fi/3.0); float n=18.0+uP1*40.0; vec2 cell=vec2(floor(a*n*2.0), floor((r/(z*z+0.04))*3.0));
      float s=step(0.90-uP1*0.08, h21(cell+fi*17.0)); vec2 f=vec2(fract(a*n*2.0), fract((r/(z*z+0.04))*3.0))-0.5;
      c += pal(h21(cell)*0.5+0.2)*s*smoothstep(0.15+uP2*0.35,0.0,length(f))*z*(1.0+uAud.z); }`),
  E("sparks", "Rising sparks", "Particles", "mid", "Density", "Glow", `
    for(int i=0;i<3;i++){ float fi=float(i); vec2 g=uv*vec2(8.0+uP1*14.0, 5.0+uP1*8.0); g.y += uT*(1.2+fi*0.7); g.x += sin(g.y*0.6+fi)*0.4 + fi*3.7;
      vec2 id=floor(g), f=fract(g)-0.5; float n=h21(id+fi*31.0); f -= vec2(n-0.5, fract(n*7.0)-0.5)*0.5;
      c += pal(n)*step(0.6,n)*(0.012+uP2*0.04)/(dot(f,f)+0.012)*uv.y*(0.6+0.8*uAud.x); }`),
  E("liquid", "Liquid plasma", "Plasma & flow", "mid", "Scale", "Warp", `
    vec2 q=p*(2.0+uP1*5.0); for(int i=1;i<4;i++){ float fi=float(i); q += (0.25+uP2*0.5)/fi*vec2(sin(fi*q.y+uT*0.7), cos(fi*q.x+uT*0.6)); }
    float v=0.5+0.5*sin(q.x+q.y); c = pal(v*0.8+uT*0.03) * (0.35+0.65*v) * (0.8+0.35*uAud.x);`),
  E("flow", "Flowing texture", "Plasma & flow", "calm", "Scale", "Contrast", `
    vec2 q=uv*(2.0+uP1*5.0); float a=fbm(q+vec2(uT*0.12,0.0)), b=fbm(q+a*2.0-vec2(0.0,uT*0.1)); float v=fbm(q+b*2.4);
    c = pal(v*1.4+a*0.3) * smoothstep(0.5-0.4*(1.0-uP2), 0.75, v+uAud.y*0.1);`),
  E("square-tunnel", "Square tunnel", "Tunnels", "high", "Depth", "Line width", `
    float d=max(abs(p.x),abs(p.y))+1e-3; float z=(0.12+uP1*0.3)/d + uT*1.2;
    float line=smoothstep(0.08+uP2*0.3,0.0,abs(fract(z)-0.5)); float side=abs(p.x)>abs(p.y)?p.y/p.x:p.x/p.y; float spoke=smoothstep(0.08,0.0,abs(fract(side*2.0)-0.5));
    c = pal(floor(z)*0.11) * max(line, spoke*0.5) * smoothstep(0.02,0.25,d) * (0.7+0.6*uBeat);`),
  E("aurora", "Aurora", "Gradients & waves", "calm", "Ribbons", "Height", `
    for(int i=0;i<4;i++){ float fi=float(i); float y=0.25+0.15*fi + (0.06+uP2*0.18)*sin(uv.x*(2.0+fi+uP1*4.0)+uT*(0.4+0.1*fi)+fi*2.0) + 0.08*fbm(vec2(uv.x*3.0+uT*0.2,fi));
      c += pal(fi*0.22+uT*0.02) * smoothstep(0.22,0.0,abs(uv.y-y)) * (0.35+0.4*uAud.w); }`),
  E("waves", "Wave lines", "Gradients & waves", "mid", "Lines", "Amplitude", `
    float n=4.0+floor(uP1*12.0); for(float i=0.0;i<16.0;i++){ if(i>=n) break; float y=(i+0.5)/n + (0.02+uP2*0.08)*sin(uv.x*TAU*1.5+uT*1.5+i*0.7)*(0.6+uAud.x);
      c += pal(i/n) * smoothstep(0.012,0.0,abs(uv.y-y)); }`),
  E("wash", "Colour wash", "Gradients & waves", "calm", "Spread", "Angle", `
    float a=uP2*TAU; float t=dot(p, vec2(cos(a),sin(a)))*(0.3+uP1*1.5); c = pal(t+uT*0.05) * (0.85+0.15*uAud.w);`),
  E("columns", "Column lights", "Architectural", "mid", "Columns", "Softness", `
    float n=3.0+floor(uP1*13.0); float id=floor(uv.x*n), f=fract(uv.x*n)-0.5; float phase=0.5+0.5*sin(uT*1.6-id*0.7);
    float h=0.25+0.75*mix(phase, uAud.x, 0.5); c = pal(id/n+uT*0.02) * smoothstep(0.1+uP2*0.35,0.0,abs(f)-0.22) * smoothstep(h, h-0.25, 1.0-uv.y);`),
  E("bricks", "Brick chase", "Architectural", "mid", "Rows", "Lit share", `
    float rows=4.0+floor(uP1*12.0); vec2 g=uv*vec2(rows*0.6, rows); g.x+=mod(floor(g.y),2.0)*0.5; vec2 id=floor(g), f=fract(g);
    float mortar=step(0.06,f.x)*step(f.x,0.94)*step(0.1,f.y)*step(f.y,0.9); float v=0.5+0.5*sin(uT*1.3+h21(id)*TAU);
    c = pal(h21(id+3.0)*0.6) * mortar * smoothstep(1.0-uP2-0.1, 1.0-uP2+0.3, v) ;`),
  E("window-scan", "Window light", "Architectural", "calm", "Panes", "Warmth spread", `
    vec2 g=uv*(2.0+floor(uP1*4.0)); vec2 id=floor(g), f=fract(g); float pane=step(0.08,f.x)*step(f.x,0.92)*step(0.08,f.y)*step(f.y,0.92);
    float v=0.5+0.5*sin(uT*0.7+h21(id)*TAU+id.y); c = pal(0.1+h21(id)*uP2) * pane * (0.15+0.85*v*v);`),
  E("edge-chase", "Edge chase", "Outlines", "mid", "Width", "Segments", `
    float k=fract(uv.x*(1.0+floor(uP2*7.0))-uT*0.35); c = pal(uv.x+uT*0.05)*pow(1.0-k,2.0)*(0.7+0.5*uAud.x);`, "outline"),
  E("neon-edge", "Neon outline", "Outlines", "calm", "Width", "Colour travel", `
    c = pal(uv.x*(0.5+uP2*2.0)+uT*0.08)*(0.75+0.25*uBeat);`, "outline"),
  E("vdj-bars", "Spectrum bars", "Spectrum", "high", "", "", "bars", "vdj"),
  E("vdj-circular", "Circular spectrum", "Spectrum", "mid", "", "", "circular", "vdj"),
  E("vdj-tunnel", "Neon tunnel", "Tunnels", "high", "", "", "tunnel", "vdj"),
  E("vdj-plasma", "Plasma field", "Plasma & flow", "mid", "", "", "plasma", "vdj"),
  E("vdj-geometric", "Geometric bloom", "Geometric", "high", "", "", "geometric", "vdj"),
  E("vdj-liquid", "Liquid light", "Plasma & flow", "calm", "", "", "liquid", "vdj"),
];
export const effectById = (id: string): EffectDef => EFFECTS.find((e) => e.id === id) ?? EFFECTS[0]!;
export const CATEGORIES: readonly EffectCategory[] = ["Geometric", "Particles", "Plasma & flow", "Tunnels", "Gradients & waves", "Architectural", "Outlines", "Spectrum"];
export const PALETTE_CHOICES: readonly { id: string; name: string }[] = [{ id: "custom", name: "Surface colours" }, ...FACTORY_PALETTES.map((p) => ({ id: p.id, name: p.name }))];

/** The VDJ fragment shader for a "vdj" entry, converted to GLSL 3 the way three.js does it, plus its packed default parameters. */
export function vdjProgram(program: string): { fragment: string; params: number[] } | null {
  const fragment = FRAGMENTS[program], def = FACTORY_PRESETS.find((p) => p.program === program);
  if (!fragment || !def) return null;
  return { fragment: `#version 300 es\nprecision highp float;\nout vec4 pcColor;\n#define varying in\n#define gl_FragColor pcColor\n${fragment}`, params: def.pack(def.defaultParams, { particleCount: 0, quality: 1 }) };
}

/** Eight linear-light palette stops for a surface: a factory VDJ palette, or a blend of the surface's two colours. */
export function paletteStops(s: Pick<SurfaceSource, "palette" | "color" | "color2">): Float32Array {
  const named = s.palette === "custom" ? null : factoryPalette(s.palette);
  const stops = named ? named.stops : [{ pos: 0, color: s.color }, { pos: 1, color: s.color2 }];
  const out = new Float32Array(24);
  for (let i = 0; i < 8; i++) {
    const t = i / 7; let k = 0; while (k < stops.length - 2 && t > stops[k + 1]!.pos) k++;
    const a = stops[k]!, b = stops[k + 1]!; const f = Math.max(0, Math.min(1, (t - a.pos) / (b.pos - a.pos || 1)));
    const x = srgbToLinear(hexToSrgb(a.color)), y = srgbToLinear(hexToSrgb(b.color));
    out.set([x[0] + (y[0] - x[0]) * f, x[1] + (y[1] - x[1]) * f, x[2] + (y[2] - x[2]) * f], i * 3);
  }
  return out;
}

/** Surfaces showing the same picture share one render. */
export const effectKey = (s: SurfaceSource): string => `fx|${s.effect}|${s.palette}|${s.palette === "custom" ? s.color + s.color2 : ""}|${s.p1}|${s.p2}|${s.speed}`;
