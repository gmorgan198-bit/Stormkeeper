import { BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh, Scene, ShaderMaterial, Vector2, Vector3 } from 'three';
import { clamp, smoothstep } from '../core/math';
import { terrainHeight } from '../world/layout';
import { SKY_GLSL } from '../world/sky';
import { SHORE_HALF } from '../world/water';
import { WAVE_GLSL, WaveField, type Surge } from '../world/waves';
import type { ElementWorld } from './shared';

export const GATHER = 1.05;
const LIFE = 7.5, STREAMS = 6;

interface Roller { surge: Surge | null; mesh: Mesh<BufferGeometry, ShaderMaterial>; spray: number }

/** Colour of a thin wall of moving water, matching the sea it rises from. */
export const BODY = `
  uniform sampler2D uDetail; uniform float uTime; ${SKY_GLSL}
  vec3 waterWall(vec3 N, vec3 V, vec2 flow, float thin, float foam) {
    vec2 d = texture2D(uDetail, flow * vec2(0.16, 0.10)).rg - 0.5;
    N = normalize(N + vec3(d.x, d.y * 0.5, d.y) * 0.9);
    float f = 0.03 + 0.85 * pow(max(1.0 - max(dot(N, V), 0.0), 0.0), 4.0);
    vec3 R = reflect(-V, N); R.y = abs(R.y);
    float through = pow(max(dot(V, -normalize(vec3(uSunDir.x, 0.1, uSunDir.z))), 0.0), 2.0);
    vec3 c = mix(vec3(0.01, 0.17, 0.27), vec3(0.05, 0.60, 0.60), thin) * (1.0 - uStorm * 0.4) * mix(vec3(1.0), vec3(0.34, 0.44, 0.62), uNight);
    c += vec3(0.05, 0.42, 0.36) * thin * (0.35 + through * 1.4);
    c = mix(c, skyColor(normalize(R)), f * 0.8);
    c += vec3(1.0, 0.9, 0.7) * pow(max(dot(N, normalize(V + uSunDir)), 0.0), 90.0) * 1.3 * (1.0 - uStorm);
    return mix(c, vec3(0.92, 0.98, 1.0) * (1.0 - uStorm * 0.35) * mix(vec3(1.0), vec3(0.34, 0.44, 0.62), uNight) + uFlash * 0.3, foam);
  }`;

/**
 * Water that gathers before it goes. Streams spiral up around the caster and pour forward; a wall rises, its lip
 * thins, throws ahead and curls over, peeling from the middle out, then collapses into whitewater.
 * At sea it rides on a real surge in the wave field; over land the same wall rolls along the ground.
 */
export class Breakers {
  private rollers: Roller[];
  private streams: Mesh<BufferGeometry, ShaderMaterial>;
  private age = 99;
  private wet = 0;

  constructor(scene: Scene, private w: ElementWorld) {
    const group = new Group(), shared = w.water.uniforms;
    scene.add(group);
    this.rollers = [0, 1, 2].map(() => {
      const mesh = new Mesh(this.sheet(), new ShaderMaterial({
        transparent: true, side: DoubleSide,
        uniforms: { ...shared, uFrom: { value: new Vector3() }, uDir: { value: new Vector2() }, uFront: { value: 0 }, uHalf: { value: 1 }, uRise: { value: 0 }, uCurl: { value: 0 }, uCrash: { value: 0 } },
        vertexShader: `${WAVE_GLSL}
          uniform sampler2D uShore; uniform vec3 uFrom; uniform vec2 uDir; uniform float uFront; uniform float uHalf; uniform float uRise; uniform float uCurl; uniform float uCrash;
          uniform float uTime; uniform sampler2D uDetail;
          varying vec3 vW; varying vec3 vN; varying vec4 vS;
          vec3 wall(float u, float v) {
            vec2 side = vec2(-uDir.y, uDir.x);
            float across = v * uHalf, run = uFront - across * across * 0.12 / uHalf;
            vec2 mid = uFrom.xz + uDir * run + side * across;
            float land = textureLod(uShore, mid / ${(SHORE_HALF * 2).toFixed(1)} + 0.5, 0.0).r;
            vec3 d; vec2 s; float p; vec2 g; stormWave(mid.x, mid.y, 0.0, d, s, p, g);
            float ends = pow(max(0.0, 1.0 - v * v), 0.7), lump = textureLod(uDetail, vec2(across * 0.05, uTime * 0.05), 0.0).a - 0.5;
            float dry = smoothstep(-0.8, 0.8, land - d.y + 1.0), climb = 1.0 - smoothstep(4.0, 10.0, land);
            // On land the wall supplies its own height; at sea the surge already does.
            float base = mix(d.y - 0.45, land - 0.2, dry), H = uRise * ends * mix(1.5, 3.0, dry) * (1.0 + lump * 0.7) * climb;
            // The curl starts in the middle and runs out to both shoulders.
            float curl = clamp(uCurl * 1.9 - abs(v) * 0.9 + lump * 0.4, 0.0, 1.0);
            float r = (0.25 + 0.95 * uRise * ends) * (1.0 - 0.45 * uCrash);
            vec2 q;
            if (u < 0.42) { float k = u / 0.42; q = vec2(mix(-4.6, 0.0, k), H * smoothstep(0.0, 1.0, k)); }
            else { float th = (u - 0.42) / 0.58 * mix(0.35, 3.7, curl); q = vec2(sin(th) * r * (1.0 + 0.55 * curl), H - r + cos(th) * r); }
            q.y *= 1.0 - 0.8 * uCrash;
            return vec3(mid.x + uDir.x * (q.x + d.x * (1.0 - dry)), base + q.y, mid.y + uDir.y * (q.x + d.z * (1.0 - dry)) );
          }
          void main() {
            float u = position.x, v = position.y, e = 0.02;
            vec3 p = wall(u, v), a = wall(min(u + e, 1.0), v) - wall(max(u - e, 0.0), v), b = wall(u, min(v + e, 1.0)) - wall(u, max(v - e, -1.0));
            vW = p; vN = normalize(cross(b, a) + 1e-5); vS = vec4(u, v, uCurl, uCrash);
            gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
          }`,
        fragmentShader: `precision highp float; varying vec3 vW; varying vec3 vN; varying vec4 vS; uniform float uHalf; uniform float uRise; ${BODY}
          void main() {
            vec3 V = normalize(cameraPosition - vW), N = normalize(vN); if (dot(N, V) < 0.0) N = -N;
            float u = vS.x, lip = smoothstep(0.42, 1.0, u);
            // Water is drawn up the face and over, so its streaks climb.
            vec2 flow = vec2(vS.y * uHalf, u * 9.0 - uTime * 5.5);
            vec4 t = texture2D(uDetail, flow * vec2(0.10, 0.045)), t2 = texture2D(uDetail, flow * vec2(0.27, 0.09) + 0.3);
            float lace = t.b * 0.65 + t2.b * 0.5;
            float foam = smoothstep(0.95 - lip * 0.55 - vS.w * 0.9, 1.15 - lip * 0.35, lace + lip * 0.35 + vS.w * 0.5) + smoothstep(0.9, 1.0, u) * 0.8 + smoothstep(0.35, 0.44, u) * smoothstep(0.56, 0.44, u) * 0.35;
            vec3 c = waterWall(N, V, flow, 0.25 + 0.75 * lip, clamp(foam, 0.0, 1.0));
            // The lip tears into strands; the back melts into the sea; the shoulders thin away.
            float a = smoothstep(0.02, 0.32, u) * smoothstep(1.0, 0.72, abs(vS.y) + (t.a - 0.5) * 0.3);
            a *= 1.0 - smoothstep(0.84, 1.0, u + (t2.a - 0.5) * 0.5);
            a *= smoothstep(0.02, 0.3, uRise) * (1.0 - smoothstep(0.45, 1.0, vS.w + (t.a - 0.5) * 0.5));
            if (a < 0.01) discard;
            gl_FragColor = vec4(c, a * mix(0.93, 0.8, lip));
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }));
      mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 2;
      group.add(mesh);
      return { surge: null, mesh, spray: 0 };
    });

    // Streams: tubes whose path is worked out in the shader. x: along, y: around, z: which stream.
    const pos: number[] = [], idx: number[] = [], S = 34, A = 7;
    for (let k = 0; k < STREAMS; k++) for (let i = 0; i <= S; i++) for (let j = 0; j <= A; j++) {
      pos.push(i / S, j / A, k);
      if (i < S && j < A) { const a = pos.length / 3 - 1; idx.push(a, a + A + 1, a + 1, a + 1, a + A + 1, a + A + 2); }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setIndex(idx);
    this.streams = new Mesh(g, new ShaderMaterial({
      transparent: true, side: DoubleSide, uniforms: { ...shared, uFrom: { value: new Vector3() }, uGo: { value: new Vector3() }, uDir: { value: new Vector2() }, uAge: { value: 0 } },
      vertexShader: `uniform vec3 uFrom; uniform vec3 uGo; uniform vec2 uDir; uniform float uAge; uniform float uTime; varying vec3 vW; varying vec3 vN; varying vec2 vS;
        const float G = ${GATHER.toFixed(2)};
        // Where a drop of stream k is, t seconds after the cast.
        vec3 drop(float t, float k) {
          float id = k * 1.0472, up = clamp(t / G, 0.0, 1.0);
          float a = id + t * 6.2, r = mix(2.7, 0.62, smoothstep(0.0, 1.0, up)) + 0.12 * sin(t * 9.0 + id);
          vec3 coil = uFrom + vec3(cos(a) * r, -0.85 + 2.0 * up * up + 0.15 * sin(t * 7.0 + id * 2.0), sin(a) * r);
          float f = max(0.0, t - G);
          vec2 side = vec2(-uDir.y, uDir.x);
          vec3 go = uGo + vec3(uDir.x, 0.0, uDir.y) * f * 15.0;
          float w = (k - 2.5) * f * 3.6 + sin(f * 9.0 + id) * 0.35 * (1.0 - min(1.0, f));
          go.xz += side * w; go.y += 1.0 + f * 3.4 - f * f * 8.5 + cos(f * 9.0 + id) * 0.3;
          return mix(coil, go, smoothstep(G - 0.12, G + 0.14, t));
        }
        void main() {
          float s = position.x, k = position.z, t = uAge - (1.0 - s) * 0.52;
          vec3 c = drop(max(t, 0.0), k), tan = normalize(drop(max(t, 0.0) + 0.02, k) - c + 1e-5);
          vec3 x = normalize(cross(tan, vec3(0.0, 1.0, 0.13))), y = cross(x, tan);
          float an = position.y * 6.2832, bulge = 1.0 + 0.35 * sin(s * 21.0 - uTime * 13.0 + k * 2.0);
          float r = 0.135 * bulge * pow(max(0.0, sin(3.1416 * pow(max(s, 0.0), 0.7))), 0.6) * step(0.0, t) * smoothstep(0.0, 0.25, uAge);
          vN = x * cos(an) + y * sin(an); vW = c + vN * r; vS = vec2(s, position.y + k);
          gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
        }`,
      fragmentShader: `precision highp float; varying vec3 vW; varying vec3 vN; varying vec2 vS; uniform float uAge; ${BODY}
        void main() {
          vec3 V = normalize(cameraPosition - vW), N = normalize(vN); if (dot(N, V) < 0.0) N = -N;
          vec2 flow = vec2(vS.y * 4.0, vS.x * 8.0 - uTime * 6.0);
          float t = texture2D(uDetail, flow * vec2(0.12, 0.05)).b;
          vec3 c = waterWall(N, V, flow, 0.85, smoothstep(0.55, 0.95, t + pow(max(1.0 - max(dot(N, V), 0.0), 0.0), 3.0) * 0.5) * 0.85);
          gl_FragColor = vec4(c + vec3(0.02, 0.16, 0.17), 0.86 * (1.0 - smoothstep(${(GATHER + 0.75).toFixed(2)}, ${(GATHER + 1.15).toFixed(2)}, uAge)));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.streams.visible = false; this.streams.frustumCulled = false; this.streams.renderOrder = 5;
    group.add(this.streams);
  }

  private sheet() {
    const U = 30, V = 44, pos: number[] = [], idx: number[] = [];
    for (let j = 0; j <= V; j++) for (let i = 0; i <= U; i++) {
      pos.push(i / U, (j / V) * 2 - 1, 0);
      if (i < U && j < V) { const a = pos.length / 3 - 1; idx.push(a, a + 1, a + U + 1, a + 1, a + U + 2, a + U + 1); }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setIndex(idx);
    return g;
  }

  /** Begins drawing water in. */
  gather() { this.age = 0; this.streams.visible = true; }

  /** Lets the wave go from a caster at o. */
  release(o: Vector3, dir: Vector3) {
    const u = this.streams.material.uniforms;
    (u.uGo!.value as Vector3).copy(o); (u.uDir!.value as Vector2).set(dir.x, dir.z);
    const surge = this.w.waves.addSurge({ x: o.x - dir.x * 1.5, z: o.z - dir.z * 1.5, dx: dir.x, dz: dir.z, speed: 11.5, amp: 4.8, width: 5.6, half: 20, rise: 1.3, life: LIFE });
    const r = this.rollers.find((x) => !x.surge) ?? this.rollers[0]!, ru = r.mesh.material.uniforms;
    r.surge = surge; r.spray = 0;
    (ru.uFrom!.value as Vector3).set(surge.x, 0, surge.z); (ru.uDir!.value as Vector2).set(dir.x, dir.z); ru.uHalf!.value = surge.half * 0.66;
    return surge;
  }
  reset() { this.age = 99; this.streams.visible = false; for (const r of this.rollers) { r.surge = null; r.mesh.visible = false; } }

  /** 0 at launch, 1 when the lip lands. */
  static curl = (age: number) => smoothstep(0.7, 2.9, age);

  update(dt: number, caster: Vector3) {
    const now = this.w.physics.displayTime, { particles, waves } = this.w;
    if (this.streams.visible) {
      this.age += dt;
      const u = this.streams.material.uniforms;
      u.uAge!.value = this.age;
      if (this.age < GATHER + 0.2) (u.uFrom!.value as Vector3).copy(caster);
      if (this.age < GATHER) {
        (u.uGo!.value as Vector3).copy(caster);
        this.wet += dt * 60;
        for (; this.wet > 1; this.wet--) {
          const a = Math.random() * 6.28, r = 2.7 * (1 - (this.age / GATHER) * 0.7);
          particles.emit({ at: v.set(caster.x + Math.cos(a) * r, caster.y - 0.7 + Math.random() * 1.6 * (this.age / GATHER), caster.z + Math.sin(a) * r), count: 1, velocity: v2.set(-Math.sin(a) * 4, 2.4, Math.cos(a) * 4), scatter: 0.8, gravity: 5, life: 0.8, size: 0.13, look: 'drop', color: [0.7, 0.94, 1], alpha: 0.95 });
        }
      }
      if (this.age > GATHER + 1.2) this.streams.visible = false;
    }
    for (const r of this.rollers) {
      const s = r.surge;
      if (!s) continue;
      const age = now - s.born;
      if (age > s.life || !waves.surges.includes(s)) { r.surge = null; r.mesh.visible = false; continue; }
      const f = WaveField.surgeFront(s, now), rise = smoothstep(0, 1.4, age) * (1 - smoothstep(s.life - 1.6, s.life, age)), curl = Breakers.curl(age), crash = smoothstep(2.9, 4.6, age), u = r.mesh.material.uniforms;
      u.uFront!.value = f; u.uRise!.value = rise; u.uCurl!.value = curl; u.uCrash!.value = crash;
      r.mesh.visible = age > 0.05 && crash < 1;
      // Spray blows off the lip, then boils up where it lands and trails behind as whitewater.
      r.spray += dt * (60 + 150 * curl) * rise;
      for (; r.spray > 1; r.spray--) {
        const w = (Math.random() * 2 - 1) * s.half * 0.62 * (0.35 + 0.65 * curl), run = f - (w * w * 0.12) / s.half, landed = curl > 0.75;
        const x = s.x + s.dx * run - s.dz * w, z = s.z + s.dz * run + s.dx * w, y = Math.max(terrainHeight(x, z) + (landed ? 0.4 : 2.4), waves.sample(x, z).y + 0.3);
        v.set(x + s.dx * (landed ? 2 : 0.6), y, z + s.dz * (landed ? 2 : 0.6));
        if (Math.random() < 0.55) particles.emit({ at: v, count: 2, spread: 0.7, velocity: v2.set(s.dx * (landed ? 7 : 9), landed ? 5.5 : 1.5, s.dz * (landed ? 7 : 9)), scatter: 2, gravity: 10, life: 1, size: 0.15, look: 'drop', color: [0.82, 0.97, 1], alpha: 0.95 });
        else particles.emit({ at: v, count: 1, spread: 0.8, velocity: v2.set(s.dx * (landed ? 5 : 3), landed ? 3 : 3.4, s.dz * (landed ? 5 : 3)), scatter: 1.1, gravity: 1.6, life: 1.9, size: clamp(1.1 + curl * 1.3, 1.1, 2.4), grow: 1.5, look: 'mist', color: [0.93, 0.99, 1], alpha: 0.4 });
      }
    }
  }
}
const v = new Vector3(), v2 = new Vector3();
