import { Vector4 } from 'three';
import { clamp, lerp, rng, smoothstep } from '../core/math';
import { ISLES } from './layout';
import type { Sea, SeaSample } from './sea';
import { Swell } from './swell';

export const WAVES = 8;
export const SURGES = 4;
export const ICES = 5;
export const SPOUTS = 2;

/**
 * THE wave function. This text is the only definition of the sea surface: it is pasted into the water
 * vertex shader and also compiled to JavaScript for physics, so the two cannot drift apart. It uses only
 * syntax that means the same in both languages after "float x" becomes "let x".
 *
 * In: rest position x, z and mesh spacing lod (0 in physics; waves too short for the mesh fade out).
 * Out: displacement dx dy dz, slope sx sz, crest pinch, surge push gx gz.
 */
const WAVE_BODY = `
  float dx = 0.0; float dy = 0.0; float dz = 0.0;
  float sx = 0.0; float sz = 0.0; float pinch = 0.0;
  float gx = 0.0; float gz = 0.0;

  // Islands shelter their shallows.
  float lee = 1.0; float open = 1.0;
  for (int i = 0; i < ISLE_COUNT; i++) {
    float ax = x - uIsles[i].x; float az = z - uIsles[i].y;
    lee *= 0.1 + 0.9 * smoothstep(uIsles[i].z, uIsles[i].w, sqrt(ax * ax + az * az));
  }
  // Frozen patches hold the water still.
  float thaw = 1.0;
  for (int i = 0; i < ICE_COUNT; i++) {
    if (uIce[i].w > 0.0) {
      float ax = x - uIce[i].x; float az = z - uIce[i].y;
      thaw *= 1.0 - uIce[i].w * (1.0 - smoothstep(uIce[i].z * 0.8, uIce[i].z * 1.7, sqrt(ax * ax + az * az)));
    }
  }
  // Travelling surges: steep front, long back, a trough ahead, crest leaning forward.
  float hush = 1.0;
  for (int i = 0; i < SURGE_COUNT; i++) {
    if (uSurgeB[i].y > 0.0) {
      float ax = x - uSurgeA[i].x; float az = z - uSurgeA[i].y;
      float dirx = uSurgeA[i].z; float dirz = uSurgeA[i].w;
      float along = ax * dirx + az * dirz; float across = az * dirx - ax * dirz;
      float u = (along + across * across * 0.12 / uSurgeB[i].w - uSurgeB[i].x) / uSurgeB[i].z;
      if (u > -4.0 && u < 5.0) {
        float lat = 1.0 - smoothstep(uSurgeB[i].w * 0.2, uSurgeB[i].w, abs(across));
        float amp = uSurgeB[i].y * thaw * open * (0.3 + 0.7 * lee) * lat;
        float g = u > 0.0 ? 2.4 : 0.6;
        float e = exp(-g * u * u);
        float w = u - 2.2;
        float q = 0.2 * exp(-1.6 * w * w);
        float slope = amp * (3.2 * w * q - 2.0 * g * u * e) / uSurgeB[i].z;
        dy += amp * (e - q);
        dx += dirx * amp * e * 0.35; dz += dirz * amp * e * 0.35;
        sx += dirx * slope; sz += dirz * slope;
        pinch += 0.35 * max(0.0, 0.0 - slope);
        gx += dirx * amp * e; gz += dirz * amp * e;
        hush *= 1.0 - 0.6 * e * lat;
      }
    }
  }
  // Whirlwinds draw the sea up into a spinning mound with a moat around it.
  for (int i = 0; i < SPOUT_COUNT; i++) {
    if (uSpout[i].w > 0.0) {
      float ax = (x - uSpout[i].x) / uSpout[i].z; float az = (z - uSpout[i].y) / uSpout[i].z;
      float rr = ax * ax + az * az;
      if (rr < 14.0) {
        float amp = uSpout[i].w * thaw;
        float peak = 1.4 * exp(-2.4 * rr); float moat = 0.4 * exp(-0.5 * rr);
        float slope = 2.0 * amp * (0.5 * moat - 2.4 * peak) / uSpout[i].z;
        dy += amp * (peak - moat);
        sx += ax * slope; sz += az * slope;
        pinch += 0.09 * amp * peak;
        gx += (az * 1.5 - ax * 0.5) * amp * moat * 2.0; gz += (0.0 - ax * 1.5 - az * 0.5) * amp * moat * 2.0;
        hush *= 1.0 - 0.7 * min(1.0, peak);
      }
    }
  }
  // Trochoidal swell: points gather at crests, which sharpens them.
  float calm = lee * thaw * hush;
  for (int i = 0; i < WAVE_COUNT; i++) {
    float k = uWaveA[i].z;
    float amp = uWaveA[i].w * calm * (1.0 - smoothstep(0.7, 1.9, k * lod));
    float ph = k * (uWaveA[i].x * x + uWaveA[i].y * z) - uWaveB[i].x;
    float s = sin(ph); float c = cos(ph);
    dy += amp * s;
    dx += uWaveA[i].x * uWaveB[i].y * amp * c; dz += uWaveA[i].y * uWaveB[i].y * amp * c;
    sx += uWaveA[i].x * k * amp * c; sz += uWaveA[i].y * k * amp * c;
    pinch += uWaveB[i].y * k * amp * s;
  }
`;

const NAMES = ['uWaveA', 'uWaveB', 'uSurgeA', 'uSurgeB', 'uIsles', 'uIce', 'uSpout'] as const;
type WaveParams = Record<(typeof NAMES)[number], Vector4[]>;

const withCounts = (s: string) => s.replaceAll('ISLE_COUNT', `${ISLES.length}`).replaceAll('ICE_COUNT', `${ICES}`)
  .replaceAll('SPOUT_COUNT', `${SPOUTS}`).replaceAll('SURGE_COUNT', `${SURGES}`).replaceAll('WAVE_COUNT', `${WAVES}`);

/** GLSL: void stormWave(x, z, lod, out displacement, out slope, out pinch, out push). */
export const WAVE_GLSL = `
uniform vec4 uWaveA[${WAVES}]; uniform vec4 uWaveB[${WAVES}];
uniform vec4 uSurgeA[${SURGES}]; uniform vec4 uSurgeB[${SURGES}];
uniform vec4 uIsles[${ISLES.length}]; uniform vec4 uIce[${ICES}]; uniform vec4 uSpout[${SPOUTS}];
void stormWave(float x, float z, float lod, out vec3 oDisp, out vec2 oSlope, out float oPinch, out vec2 oPush) {
${withCounts(WAVE_BODY)}
  oDisp = vec3(dx, dy, dz); oSlope = vec2(sx, sz); oPinch = pinch; oPush = vec2(gx, gz);
}`;

type WaveFn = (x: number, z: number, lod: number, p: WaveParams, out: Float64Array) => void;
const evaluate: WaveFn = (() => {
  const js = withCounts(WAVE_BODY).replace(/\b(?:float|int) (\w+) =/g, 'let $1 =');
  const make = new Function('smoothstep', `
    const { sin, cos, exp, abs, sqrt, max, min } = Math;
    return function stormWave(x, z, lod, p, out) {
      const { ${NAMES.join(', ')} } = p;
      ${js}
      out[0] = dx; out[1] = dy; out[2] = dz; out[3] = sx; out[4] = sz; out[5] = pinch; out[6] = gx; out[7] = gz;
    };`);
  return make(smoothstep) as WaveFn;
})();

const vec4s = (n: number) => Array.from({ length: n }, () => new Vector4());
const blank = (): WaveParams => ({
  uWaveA: vec4s(WAVES), uWaveB: vec4s(WAVES), uSurgeA: vec4s(SURGES), uSurgeB: vec4s(SURGES), uIce: vec4s(ICES), uSpout: vec4s(SPOUTS),
  uIsles: ISLES.map((i) => new Vector4(i.x, i.z, i.r * 0.92, i.r + 34)),
});

export interface Surge {
  x: number; z: number; dx: number; dz: number;
  speed: number; amp: number; width: number; half: number;
  born: number; life: number; rise: number;
}
/** Water held still under ice. The ice itself is in living.ts. */
export interface IcePatch { x: number; z: number; radius: number; born: number; life: number }

const TAU = Math.PI * 2;
const G = 9.81;
const LENGTHS = [97, 61, 39, 25.5, 16.5, 10.7, 7.1, 4.7];

/** Owns the state of the sea. Physics samples it at simulation time; `gpu` holds display-time uniforms. */
export class WaveField implements Sea {
  /** Set to change the weather, 0..1. */
  storm = 0.15;
  surges: Surge[] = [];
  ices: IcePatch[] = [];
  gpu = blank();
  /** Where powers have taken hold of the water itself. */
  readonly swell = new Swell();
  /** Where whirlwinds pull the sea up: x, z, radius, height. */
  spouts = vec4s(SPOUTS);
  private sim = blank();
  private now = 0;
  private level = 0.15;
  private seeds: { x: number; z: number; k: number; amp: number; omega: number; phase: number }[];
  private out = new Float64Array(8);
  private result: SeaSample = { y: 0, nx: 0, nz: 0, pushX: 0, pushZ: 0 };

  constructor() {
    const r = rng(19), wind = Math.PI * 1.42;
    this.seeds = LENGTHS.map((length, i) => {
      const a = wind + (r() - 0.5) * (0.5 + i * 0.22), k = TAU / length;
      return { x: Math.cos(a), z: Math.sin(a), k, amp: length * 0.0105, omega: Math.sqrt(G * k) * 0.92, phase: r() * TAU };
    });
    this.advance(0, 0);
    this.present(0);
  }

  /** Moves the simulation clock. Call before each physics step. */
  advance(dt: number, now: number) {
    this.now = now;
    this.level += (this.storm - this.level) * (1 - Math.exp(-0.45 * dt));
    this.surges = this.surges.filter((s) => now - s.born < s.life);
    this.ices = this.ices.filter((s) => now - s.born < s.life);
    this.fill(this.sim, now);
    if (dt > 0) this.swell.step(dt);
  }
  /** Writes the uniforms for the moment being drawn. */
  present(time: number) { this.fill(this.gpu, time); this.swell.present(); }

  addSurge(s: Omit<Surge, 'born'>) {
    if (this.surges.length >= SURGES) this.surges.splice(this.surges.findIndex((o) => o.amp < 5) >>> 0, 1);
    const surge = { ...s, born: this.now };
    this.surges.push(surge);
    return surge;
  }
  addIce(x: number, z: number, radius: number, life: number) {
    if (this.ices.length >= ICES) this.ices.shift();
    const ice = { x, z, radius, life, born: this.now };
    this.ices.push(ice);
    return ice;
  }

  static surgeAmp(s: Surge, now: number) {
    const age = now - s.born;
    return s.amp * smoothstep(0, s.rise, age) * (1 - smoothstep(s.life - Math.min(3, s.life * 0.4), s.life, age));
  }
  static surgeFront = (s: Surge, now: number) => (now - s.born) * s.speed;
  static iceStrength(i: IcePatch, now: number) {
    const age = now - i.born;
    return 0.97 * smoothstep(0, 2.2, age) * (1 - smoothstep(i.life - 2, i.life, age));
  }

  private fill(p: WaveParams, t: number) {
    const rough = lerp(0.42, 1.75, this.level);
    this.seeds.forEach((s, i) => {
      // Long swell grows most in a storm; chop saturates.
      const amp = s.amp * lerp(rough, Math.min(rough, 1.15), i / (WAVES - 1));
      p.uWaveA[i]!.set(s.x, s.z, s.k, amp);
      p.uWaveB[i]!.set((s.omega * t + s.phase) % TAU, 0.82, 0, 0);
    });
    for (let i = 0; i < SURGES; i++) {
      const s = this.surges[i];
      if (!s) { p.uSurgeB[i]!.set(0, 0, 1, 1); continue; }
      p.uSurgeA[i]!.set(s.x, s.z, s.dx, s.dz);
      p.uSurgeB[i]!.set(WaveField.surgeFront(s, t), Math.max(0, WaveField.surgeAmp(s, t)), s.width, s.half);
    }
    for (let i = 0; i < ICES; i++) {
      const s = this.ices[i];
      if (s) p.uIce[i]!.set(s.x, s.z, s.radius, clamp(WaveField.iceStrength(s, t), 0, 1)); else p.uIce[i]!.set(0, 0, 1, 0);
    }
    this.spouts.forEach((s, i) => { p.uSpout[i]!.copy(s); if (s.z <= 0) p.uSpout[i]!.set(0, 0, 1, 0); });
  }

  /** Raw evaluation at a rest position, for tests. */
  raw(x: number, z: number, params: WaveParams = this.sim) { evaluate(x, z, 0, params, this.out); return this.out; }

  sample(x: number, z: number): SeaSample {
    const o = this.out;
    let rx = x, rz = z;
    // Points move sideways too, so search for the rest position that ends up at (x, z).
    for (let i = 0; i < 6; i++) {
      evaluate(rx, rz, 0, this.sim, o);
      const ex = x - (rx + o[0]!), ez = z - (rz + o[2]!);
      if (ex * ex + ez * ez < 0.0009) break;
      rx += ex; rz += ez;
    }
    const n = Math.max(0.25, 1 - o[5]!), r = this.result;
    r.y = o[1]!; r.nx = clamp(-o[3]! / n, -2, 2); r.nz = clamp(-o[4]! / n, -2, 2);
    // Small surges carry things proportionally further than giant ones.
    const g = 1.1 + 2.6 / (1 + Math.hypot(o[6]!, o[7]!) * 0.3);
    r.pushX = o[6]! * g; r.pushZ = o[7]! * g;
    if (this.swell.active) {
      // What has been piled up runs off downhill, and takes things with it.
      const s = this.swell, e = 0.8, sx = (s.at(x + e, z) - s.at(x - e, z)) / (2 * e), sz = (s.at(x, z + e) - s.at(x, z - e)) / (2 * e);
      r.y += s.at(x, z); r.nx = clamp(r.nx - sx, -2, 2); r.nz = clamp(r.nz - sz, -2, 2); r.pushX -= clamp(sx * 3.5, -7, 7); r.pushZ -= clamp(sz * 3.5, -7, 7);
    }
    return r;
  }
}
