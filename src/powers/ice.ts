import {
  BatchedMesh, BufferAttribute, BufferGeometry, CylinderGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshPhongMaterial, Quaternion, Scene, ShaderMaterial,
  Vector3, Vector4, type WebGLProgramParametersWithUniforms,
} from 'three';
import { clamp, lerp, rng, smoothstep } from '../core/math';
import { RAPIER, groups, type Actor } from '../physics';
import { terrainHeight } from '../world/layout';
import { SKY_GLSL, env } from '../world/sky';
import type { IcePatch } from '../world/waves';
import { sheetLayout, type PlateShape } from './iceLayout';
import { settle, type ElementWorld } from './shared';

export const SHEET_RADIUS = 9;
/** The sheet's middle, measured from the caster. */
export const SHEET_AHEAD = SHEET_RADIUS + 1.2;
const PLATES = 30, SHEETS = 2, THICK = 0.62, FREEBOARD = 0.26;
/** Seconds for the freezing front to cross the sheet. */
export const CREEP = 2.3;
/** Ages at which the sheet starts to crack, breaks up, and is gone. */
const CRACK = 12, BREAK = 14, MELT = 24;
const SPIKES = 90, GROUND = 2, GROUND_LIFE = 11;

/** Shared look of solid ice: depth below the surface, trapped fractures, frost on top, cold sky reflections. */
const ICE_PARS = /* glsl */ `
uniform sampler2D uFerns; uniform sampler2D uDetail; ${SKY_GLSL}
varying vec3 vIceWorld; varying vec3 vIceUv; varying vec4 vIce;
vec3 iceColor(vec3 n, vec3 v, vec2 uv, float edge, float cracked, out float shine) {
  // Two fracture layers seen through the surface, shifted by view angle to read as depth.
  vec2 slip = v.xz / max(v.y, 0.25);
  float deep = texture2D(uDetail, uv * 0.10 - slip * 0.055).b, mid = texture2D(uDetail, uv * 0.19 - slip * 0.02 + 0.4).b;
  float cloud = texture2D(uDetail, uv * 0.045 - slip * 0.03).a;
  vec3 fern = texture2D(uFerns, uv * 0.16).rgb;
  float up = smoothstep(0.35, 0.9, n.y);
  vec3 c = mix(vec3(0.015, 0.17, 0.29), vec3(0.10, 0.47, 0.60), smoothstep(0.3, 0.7, cloud));
  c += vec3(0.20, 0.50, 0.58) * pow(deep, 3.0) * 0.55 + vec3(0.5, 0.78, 0.85) * pow(mid, 5.0) * 0.7;
  float rime = up * (fern.r * 0.5 + smoothstep(0.52, 0.72, cloud + (fern.b - 0.5) * 0.35) * 0.4) + edge * 0.85;
  c = mix(c, vec3(0.80, 0.93, 0.98), clamp(rime, 0.0, 0.92));
  c += vec3(0.35, 0.85, 1.0) * cracked * (pow(mid, 2.0) * 1.2 + edge * 0.5);
  float f = 0.04 + 0.75 * pow(1.0 - max(dot(n, v), 0.0), 4.0);
  vec3 r = reflect(-v, n); r.y = abs(r.y);
  shine = f * (1.0 - rime * 0.7);
  float glint = step(0.93, texture2D(uFerns, uv * 1.7).b + 0.32 * pow(max(dot(normalize(v + uSunDir), n), 0.0), 8.0));
  return mix(c, skyColor(normalize(r)), shine) + vec3(1.0, 0.95, 0.85) * glint * up * 0.55 * (1.0 - uStorm * 0.6);
}`;

interface Plate { shape: PlateShape; geometry: BufferGeometry; hull: Float32Array; floats: Vector3[]; id: number }
interface LivePlate { plate: Plate; instance: number; actor: Actor | null; arrive: number; world: Vector3; mass: number }
interface Sheet { patch: IcePatch | null; age: number; yaw: number; plates: LivePlate[]; broken: boolean; origin: Vector3; tick: number }
interface Spike { until: number; born: number; host: LivePlate | null; at: Vector3; turn: Quaternion; size: Vector3 }
interface Ground { mesh: Mesh<BufferGeometry, ShaderMaterial>; age: number }

function plateGeometry(shape: PlateShape): Plate {
  const pos: number[] = [], rim: number[] = [], uv: number[] = [], o = shape.outline, n = o.length, [cx, cz] = shape.centre;
  const push = (x: number, y: number, z: number, e: number) => { pos.push(x, y, z); rim.push(e, e, e); uv.push(cx + x, cz + z); };
  const top = FREEBOARD, chamfer = 0.88;
  for (let i = 0; i < n; i++) {
    const a = o[i]!, b = o[(i + 1) % n]!;
    const ring = (p: readonly [number, number], k: number, y: number, e: number) => [p[0] * k, y, p[1] * k, e] as const;
    const quad = (p: ReturnType<typeof ring>, q: ReturnType<typeof ring>, r: ReturnType<typeof ring>, s: ReturnType<typeof ring>) => { push(...p); push(...q); push(...r); push(...q); push(...s); push(...r); };
    push(0, top, 0, 0); push(...ring(b, chamfer, top, 0.06)); push(...ring(a, chamfer, top, 0.06));
    quad(ring(a, chamfer, top, 0.06), ring(b, chamfer, top, 0.06), ring(a, 0.99, top - 0.07, 0.8), ring(b, 0.99, top - 0.07, 0.8));
    quad(ring(a, 0.99, top - 0.07, 0.8), ring(b, 0.99, top - 0.07, 0.8), ring(a, 0.93, top - THICK, 0), ring(b, 0.93, top - THICK, 0));
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(rim), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geometry.computeVertexNormals();
  const reach = o.map(([x, z]) => new Vector3(x * 0.8, -0.1, z * 0.8)), step = Math.max(1, Math.floor(n / 4));
  return { shape, geometry, hull: new Float32Array(o.flatMap(([x, z]) => [x, top, z, x * 0.93, top - THICK, z * 0.93])), floats: [0, 1, 2, 3].map((i) => reach[(i * step) % n]!), id: 0 };
}

/**
 * Ice that behaves like ice. A front of frost creeps over the water, calming it; plates harden and thicken behind
 * it; the sheet carries weight and is slippery; later it cracks, breaks into plates that float, tip and drift,
 * and melts. On land the frost runs along the ground and pushes crystals up.
 */
export class Ice {
  /** Fires with a place and a loudness 0..1 as ice creaks, cracks and breaks. */
  onCreak: ((at: Vector3, force: number) => void)[] = [];
  private kinds: Plate[];
  private batch: BatchedMesh;
  private sheets: Sheet[];
  private spikes: Spike[] = Array.from({ length: SPIKES }, () => ({ until: 0, born: 0, host: null, at: new Vector3(), turn: new Quaternion(), size: new Vector3() }));
  private spikeMesh: InstancedMesh;
  private nextSpike = 0;
  private grounds: Ground[];
  private group = new Group();

  constructor(scene: Scene, private w: ElementWorld) {
    scene.add(this.group);
    this.kinds = sheetLayout(SHEET_RADIUS, PLATES, 61).map(plateGeometry);
    const uniforms = { ...env, uFerns: { value: w.ferns }, uDetail: { value: w.detail } };
    const hook = (local: string, shape = '') => (s: WebGLProgramParametersWithUniforms) => {
      Object.assign(s.uniforms, uniforms);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vIceWorld; varying vec3 vIceUv; varying vec4 vIce;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>\n${shape}`)
        .replace('#include <project_vertex>', `#include <project_vertex>\n${local}`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${ICE_PARS}`)
        .replace('#include <color_fragment>', '')
        .replace('#include <normal_fragment_maps>', `
          { vec3 up = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz; if (vIce.x <= 1.0) normal = normalize(mix(normal, up, (1.0 - vIce.z) * step(0.4, dot(normal, up)))); }`)
        .replace('#include <emissivemap_fragment>', `
          vec3 toEye = normalize(cameraPosition - vIceWorld);
          vec3 wn = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
          float shine; float grown = min(vIce.x, 1.0), crystal = max(vIce.x - 1.0, 0.0), rim = vIceUv.z;
          // Until it cracks, the sheet is one smooth piece: seams neither catch light nor show frost.
          if (crystal == 0.0) { rim *= mix(step(wn.y, 0.4), 1.0, vIce.z); }
          // Young ice is dark and glassy; it whitens as it thickens, and goes glassy again as it melts.
          vec3 ice = iceColor(wn, toEye, vIceUv.xy, rim, vIce.y, shine);
          // Light soaks through edges and crystals and comes out turquoise.
          float glow = max(crystal * (0.45 + 0.3 * vIceUv.z), 0.5 * (1.0 - smoothstep(0.1, 0.5, wn.y)));
          ice = mix(ice, mix(vec3(0.10, 0.62, 0.78), vec3(0.72, 0.97, 1.0), pow(1.0 - abs(dot(wn, toEye)), 1.5) + rim * 0.4) * (1.0 - uStorm * 0.35), glow);
          ice = mix(ice, vec3(0.05, 0.33, 0.42), (1.0 - grown) * 0.55);
          diffuseColor.rgb = ice * 0.72;
          diffuseColor.a = mix(0.35, 0.97, grown) * vIce.w;
          totalEmissiveRadiance += ice * (0.26 + 0.35 * shine);`);
    };
    const material = new MeshPhongMaterial({ transparent: true, shininess: 160, specular: 0x9fc8d8, flatShading: false, vertexColors: true });
    material.onBeforeCompile = hook(`
      #ifdef USE_BATCHING
        vIceWorld = (modelMatrix * batchingMatrix * vec4(transformed, 1.0)).xyz;
        vIce = getBatchingColor(getIndirectIndex(gl_DrawID));
        vIceUv = vec3(uv, color.r);
      #endif`, `
      #ifdef USE_BATCHING
        // Seams stay closed until the sheet cracks.
        transformed.y += 0.07 * step(0.5, color.r) * (1.0 - getBatchingColor(getIndirectIndex(gl_DrawID)).z);
      #endif`);
    material.defines = { USE_UV: '' };
    const vertices = this.kinds.reduce((k, p) => k + p.geometry.attributes.position!.count, 0);
    this.batch = new BatchedMesh(this.kinds.length * SHEETS, vertices, 0, material);
    this.batch.castShadow = this.batch.receiveShadow = true;
    this.batch.frustumCulled = false; this.batch.sortObjects = false; this.batch.renderOrder = 2;
    for (const p of this.kinds) p.id = this.batch.addGeometry(p.geometry);
    this.group.add(this.batch);
    this.sheets = Array.from({ length: SHEETS }, () => ({
      patch: null, age: 0, yaw: 0, broken: false, origin: new Vector3(), tick: 0,
      plates: this.kinds.map((plate) => {
        const instance = this.batch.addInstance(plate.id);
        this.batch.setVisibleAt(instance, false); this.batch.setColorAt(instance, state.set(0, 0, 0, 0));
        return { plate, instance, actor: null, arrive: 0, world: new Vector3(), mass: 1 };
      }),
    }));

    // Crystals: six-sided prisms with a slanted point.
    const prism = new CylinderGeometry(0.72, 1, 1, 6, 1).translate(0, 0.5, 0), tip = new CylinderGeometry(0, 0.72, 0.55, 6, 1).translate(0, 1.27, 0);
    const join = (a: BufferGeometry, b: BufferGeometry) => {
      const parts = [a.toNonIndexed(), b.toNonIndexed()], g = new BufferGeometry(), p = parts.flatMap((x) => [...x.attributes.position!.array]);
      for (let i = 0; i < p.length; i += 3) if (p[i + 1]! > 1.5) { p[i]! += 0.3; }
      g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
      g.setAttribute('uv', new BufferAttribute(new Float32Array((p.length / 3) * 2), 2));
      g.computeVertexNormals();
      return g;
    };
    const crystal = new MeshPhongMaterial({ transparent: true, shininess: 200, specular: 0xbfe6f2 });
    crystal.onBeforeCompile = hook(`
      #ifdef USE_INSTANCING
        vec4 iw = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
        vIceWorld = iw.xyz; vIce = vec4(2.0, 0.0, 1.0, 0.9);
        vIceUv = vec3(iw.xz * 0.6 + iw.y * vec2(0.9, 0.5), smoothstep(0.75, 1.55, position.y) * 0.75 + (1.0 - smoothstep(0.0, 0.3, position.y)) * 0.5);
      #endif`);
    this.spikeMesh = new InstancedMesh(join(prism, tip), crystal, SPIKES);
    this.spikeMesh.castShadow = true; this.spikeMesh.frustumCulled = false; this.spikeMesh.renderOrder = 2;
    for (let i = 0; i < SPIKES; i++) this.spikeMesh.setMatrixAt(i, zero);
    this.group.add(this.spikeMesh);
    this.grounds = Array.from({ length: GROUND }, () => this.groundFrost(uniforms));
    w.physics.onStep.push((dt) => this.step(dt));
  }

  /** A patch of terrain that frost spreads across. */
  private groundFrost(uniforms: object): Ground {
    const n = 30, pos = new Float32Array((n + 1) ** 2 * 3), idx: number[] = [];
    for (let j = 0, k = 0; j <= n; j++) for (let i = 0; i <= n; i++, k++) {
      pos.set([(i / n - 0.5) * 2 * SHEET_RADIUS, 0, (j / n - 0.5) * 2 * SHEET_RADIUS], k * 3);
      if (i < n && j < n) idx.push(k, k + n + 1, k + 1, k + 1, k + n + 1, k + n + 2);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3)); g.setIndex(idx);
    const mesh = new Mesh(g, new ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      uniforms: { ...uniforms, uAge: { value: 0 }, uLife: { value: GROUND_LIFE } },
      vertexShader: 'varying vec2 vP; varying vec3 vW; void main() { vP = position.xz; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `varying vec2 vP; varying vec3 vW; uniform float uAge; uniform float uLife; uniform sampler2D uFerns; uniform sampler2D uDetail; ${SKY_GLSL}
        void main() {
          vec3 f = texture2D(uFerns, vW.xz * 0.17).rgb, f2 = texture2D(uFerns, vW.xz * 0.41 + 0.3).rgb;
          float soft = texture2D(uDetail, vW.xz * 0.05).a;
          // The front leaves the caster and runs ahead along the crystal branches.
          float d = length(vP + vec2(0.0, ${SHEET_RADIUS.toFixed(1)})) / ${(SHEET_RADIUS * 2).toFixed(1)};
          float side = 1.0 - smoothstep(0.35, 1.0, length(vP) / ${SHEET_RADIUS.toFixed(1)} + (soft - 0.5) * 0.9);
          float front = uAge / ${CREEP.toFixed(1)} * 1.35 - d - f.g * 0.32;
          float melt = smoothstep(uLife * 0.55, uLife, uAge + f.b * 2.0 - 1.0);
          float solid = smoothstep(0.12, 0.4, front) * (0.6 + 0.4 * soft);
          float branch = smoothstep(0.0, 0.05, front) * (f.r + f2.r * 0.6);
          float a = clamp(solid + branch, 0.0, 1.0) * side * (1.0 - melt);
          float edge = smoothstep(0.0, 0.03, front) * smoothstep(0.16, 0.03, front) * side;
          vec3 c = mix(vec3(0.42, 0.72, 0.84), vec3(0.88, 0.97, 1.0), clamp(branch + soft * 0.5, 0.0, 1.0)) * (1.0 - uStorm * 0.4);
          gl_FragColor = vec4(c + vec3(0.3, 0.8, 1.0) * edge, max(a * 0.92, edge * 0.8));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 1;
    this.group.add(mesh);
    return { mesh, age: 0 };
  }

  /** Starts freezing water ahead of a caster at o. */
  freezeWater(o: Vector3, dir: Vector3) {
    const sheet = this.sheets.find((s) => !s.patch) ?? this.sheets.reduce((a, b) => (a.age > b.age ? a : b));
    this.clear(sheet);
    const x = o.x + dir.x * SHEET_AHEAD, z = o.z + dir.z * SHEET_AHEAD;
    sheet.patch = this.w.waves.addIce(x, z, SHEET_RADIUS, BREAK + 2, dir.x, dir.z);
    sheet.age = 0; sheet.broken = false; sheet.tick = 0; sheet.yaw = Math.atan2(dir.x, dir.z); sheet.origin.set(x, 0, z);
    q.setFromAxisAngle(UP, sheet.yaw);
    for (const p of sheet.plates) {
      const [px, pz] = p.plate.shape.centre;
      p.world.set(px, 0, pz).applyQuaternion(q).add(sheet.origin);
      p.arrive = 0.15 + p.plate.shape.reach * CREEP + Math.random() * 0.25;
      // Leave room for whatever already floats there.
      if (terrainHeight(p.world.x, p.world.z) > -0.25 || this.w.physics.actors.some((a) => a.body.isDynamic() && a.curP.y > -1 && Math.hypot(a.curP.x - p.world.x, a.curP.z - p.world.z) < 1.5)) { p.arrive = Infinity; continue; }
      // Pressure pushes crystals up in clumps, not everywhere.
      if (Math.random() < 0.34) for (let i = 0, n = 3 + Math.floor(Math.random() * 3); i < n; i++) this.spike(p.world, p.arrive + 0.45 + i * 0.16 + Math.random() * 0.2, BREAK + 4, p, i ? 0.42 : 0.72);
    }
    return sheet.patch;
  }

  /** Runs frost over land and raises crystals behind the front. */
  freezeGround(o: Vector3, dir: Vector3) {
    const g = this.grounds.find((x) => !x.mesh.visible) ?? this.grounds.reduce((a, b) => (a.age > b.age ? a : b));
    const x = o.x + dir.x * SHEET_AHEAD, z = o.z + dir.z * SHEET_AHEAD, yaw = Math.atan2(dir.x, dir.z), c = Math.cos(yaw), s = Math.sin(yaw);
    const p = g.mesh.geometry.attributes.position!;
    for (let i = 0; i < p.count; i++) { const lx = p.getX(i), lz = p.getZ(i); p.setY(i, terrainHeight(x + lx * c + lz * s, z - lx * s + lz * c) + 0.05); }
    p.needsUpdate = true;
    g.mesh.position.set(x, 0, z); g.mesh.rotation.y = yaw; g.age = 0; g.mesh.visible = true;
    env.uFrostFrom.value[this.grounds.indexOf(g)]!.set(o.x, o.z, 0, 0); env.uFrost.value[this.grounds.indexOf(g)]!.set(x, z, 0, 1);
    const r = rng(Math.floor(Math.random() * 1e6));
    for (let i = 0; i < 26; i++) {
      // Crystals crowd along the path of the cast and thin out to the sides.
      const f = i / 26, side = (r() - 0.5) * (1.5 + f * 9), along = 2 + f * 14;
      const px = o.x + dir.x * along - dir.z * side, pz = o.z + dir.z * along + dir.x * side, y = terrainHeight(px, pz);
      if (y > -0.3) this.spike(v.set(px, y, pz), 0.2 + (along / 17) * CREEP + r() * 0.2, GROUND_LIFE - 2 + r() * 2, null, 0.6 + f * 0.9 * (1 - Math.abs(side) / 9));
    }
  }

  private spike(at: Vector3, delay: number, life: number, host: LivePlate | null, size: number) {
    const s = this.spikes[this.nextSpike]!, k = size * (0.6 + Math.random() * 0.8);
    this.nextSpike = (this.nextSpike + 1) % SPIKES;
    s.born = this.w.physics.time + delay; s.until = this.w.physics.time + life; s.host = host;
    if (host) { const o = host.plate.shape.outline[0]!; s.at.set(o[0] * 0.6 + (Math.random() - 0.5) * 0.7, 0.12, o[1] * 0.6 + (Math.random() - 0.5) * 0.7); } else s.at.copy(at).setY(at.y - 0.15);
    s.turn.setFromAxisAngle(v2.set(Math.random() - 0.5, 0, Math.random() - 0.5).normalize(), 0.15 + Math.random() * 0.5);
    s.size.set(k * 0.3, k * (1 + Math.random() * 1.1), k * 0.3);
  }

  /** Is this place under a sheet that has already hardened? */
  covers(x: number, z: number, margin = 0) {
    return this.sheets.some((s) => s.patch && !s.broken && s.age > CREEP * 0.7 && Math.hypot(s.origin.x - x, s.origin.z - z) < SHEET_RADIUS + margin);
  }
  /** Is a body standing on a plate, whole or drifting? */
  under(p: Vector3) {
    return this.sheets.some((s) => s.patch && s.plates.some((l) => l.actor && Math.hypot(l.actor.curP.x - p.x, l.actor.curP.z - p.z) < 2.2 && Math.abs(p.y - 1.1 - l.actor.curP.y) < 0.9));
  }

  /** Breaks any sheet a blow reaches. */
  shatter(at: Vector3, radius: number) {
    for (const s of this.sheets) if (s.patch && !s.broken && s.age > 0.8 && Math.hypot(s.origin.x - at.x, s.origin.z - at.z) < SHEET_RADIUS + radius) this.break(s, 2.5);
  }

  /** Bears down on whichever plate carries a load, so that plates tip underfoot. */
  press(p: Vector3, weight: number) {
    for (const s of this.sheets) if (s.broken) for (const l of s.plates) {
      if (!l.actor || Math.hypot(l.actor.curP.x - p.x, l.actor.curP.z - p.z) > 1.8 || p.y - l.actor.curP.y > 1.9) continue;
      l.actor.body.applyImpulseAtPoint({ x: 0, y: -weight * Math.min(l.mass, 1.5), z: 0 }, { x: p.x, y: l.actor.curP.y, z: p.z }, true);
      return;
    }
  }

  private break(s: Sheet, violence: number) {
    if (s.broken || !s.patch) return;
    s.broken = true;
    s.age = Math.max(s.age, BREAK);
    s.patch.life = Math.min(s.patch.life, this.w.physics.time - s.patch.born + 2.2);
    for (const l of s.plates) {
      if (!l.actor) continue;
      const b = l.actor.body, away = v.subVectors(l.world, s.origin).setY(0);
      b.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
      l.mass = b.mass();
      Object.assign(l.actor, { floats: l.plate.floats, buoyancy: 1.95, draft: THICK * 1.15 });
      away.normalize().multiplyScalar(0.5 + Math.random() * violence);
      b.setLinvel({ x: away.x, y: Math.random() * violence * 0.7, z: away.z }, true);
      b.setAngvel({ x: (Math.random() - 0.5) * violence * 0.4, y: (Math.random() - 0.5) * 0.5, z: (Math.random() - 0.5) * violence * 0.4 }, true);
      this.w.particles.emit({ at: l.world, count: 5, spread: 0.9, velocity: up, scatter: 1.6, gravity: 9, life: 0.9, size: 0.13, look: 'spark', color: [0.8, 0.96, 1], alpha: 0.9, glow: 0.5 });
    }
    for (const f of this.onCreak) f(s.origin, 1);
  }

  private clear(s: Sheet) {
    for (const l of s.plates) { if (l.actor) this.w.physics.removeActor(l.actor); l.actor = null; this.batch.setVisibleAt(l.instance, false); for (const k of this.spikes) if (k.host === l) k.until = 0; }
    if (s.patch) s.patch.life = 0;
    s.patch = null;
  }
  reset() { for (const s of this.sheets) this.clear(s); for (const g of this.grounds) g.mesh.visible = false; for (const s of this.spikes) s.until = 0; }

  private step(dt: number) {
    const { waves, physics, particles } = this.w;
    for (const s of this.sheets) {
      if (!s.patch) continue;
      s.age += dt;
      if (s.age > MELT) { this.clear(s); continue; }
      if (!s.broken && s.age > BREAK) this.break(s, 0.8);
      // Creaks come faster as the end nears.
      if (!s.broken && s.age > CREEP && (s.tick -= dt) < 0) { s.tick = s.age > CRACK ? 0.35 : 2.4; for (const f of this.onCreak) f(s.origin, s.age > CRACK ? 0.5 : 0.18); }
      for (const l of s.plates) {
        if (l.arrive === Infinity) continue;
        const grown = settle((s.age - l.arrive) / 1.5);
        if (!l.actor && !s.broken && s.age > l.arrive) {
          const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(l.world.x, waves.sample(l.world.x, l.world.z).y - THICK, l.world.z).setRotation(q.setFromAxisAngle(UP, s.yaw)).setCanSleep(false));
          physics.world.createCollider(RAPIER.ColliderDesc.convexHull(l.plate.hull)!.setDensity(0.5).setFriction(0.06).setCollisionGroups(groups('prop')), body);
          l.actor = physics.addActor(body);
          particles.emit({ at: l.world, count: 3, spread: 0.9, velocity: v.set(0, 0.7, 0), scatter: 0.5, life: 2, size: 1.3, grow: 1, look: 'mist', color: [0.86, 0.96, 1], alpha: 0.26 });
          particles.emit({ at: l.world, count: 4, spread: 1.1, velocity: v.set(0, 1.2, 0), scatter: 0.8, gravity: 0.8, life: 1.6, size: 0.11, look: 'spark', color: [0.75, 0.95, 1], alpha: 1, glow: 1 });
        }
        if (!l.actor || s.broken) continue;
        // Thin ice still bends with the swell; thick ice rides level.
        const w = waves.sample(l.world.x, l.world.z), shiver = s.age > CRACK ? Math.sin(s.age * 47 + l.instance * 3) * 0.012 : 0;
        l.actor.body.setNextKinematicTranslation({ x: l.world.x, y: w.y - lerp(FREEBOARD + 0.05, 0, grown) + shiver, z: l.world.z });
        n.set(w.nx, 1, w.nz).normalize();
        l.actor.body.setNextKinematicRotation(q2.setFromUnitVectors(UP, n).multiply(q.setFromAxisAngle(UP, s.yaw)));
      }
    }
  }

  update(dt: number) {
    const now = this.w.physics.time;
    for (const s of this.sheets) {
      if (!s.patch) continue;
      const melting = smoothstep(BREAK + 3, MELT - 0.5, s.age), cracked = s.broken ? 0 : smoothstep(CRACK, BREAK, s.age) * (0.6 + 0.4 * Math.sin(s.age * 9));
      for (const l of s.plates) {
        if (!l.actor) continue;
        const grown = settle((s.age - l.arrive) / 1.5), k = lerp(0.8, 1, settle((s.age - l.arrive) / 0.6)) * (1 - melting * 0.6);
        this.batch.setMatrixAt(l.instance, m.compose(l.actor.position, l.actor.rotation, scale.set(k, lerp(0.3, 1, grown) * (1 - melting * 0.7), k)));
        this.batch.setColorAt(l.instance, state.set(grown * (1 - melting * 0.6), cracked, s.broken ? 1 : smoothstep(CRACK, BREAK, s.age), smoothstep(0, 0.5, s.age - l.arrive) * (1 - smoothstep(MELT - 3, MELT - 0.2, s.age))));
        this.batch.setVisibleAt(l.instance, true);
      }
    }
    this.spikes.forEach((s, i) => {
      if (now > s.until || now < s.born || (s.host && !s.host.actor)) { this.spikeMesh.setMatrixAt(i, zero); return; }
      // Crystals shoot up in stages, the way brittle growth does.
      const t = now - s.born, grow = settle(t / 0.35) * 0.7 + settle((t - 0.4) / 0.5) * 0.3, melt = 1 - smoothstep(s.until - 2.5, s.until, now);
      scale.copy(s.size); scale.y *= grow * melt; scale.x *= grow * Math.sqrt(melt); scale.z = scale.x;
      m.compose(s.at, s.turn, scale);
      if (s.host) m.premultiply(m2.compose(s.host.actor!.position, s.host.actor!.rotation, ONE));
      this.spikeMesh.setMatrixAt(i, m);
    });
    this.spikeMesh.instanceMatrix.needsUpdate = true;
    this.grounds.forEach((g, i) => {
      const f = env.uFrost.value[i]!;
      if (!g.mesh.visible) { f.w = 0; return; }
      f.z = (g.age / CREEP) * SHEET_RADIUS * 2.2; f.w = 1 - smoothstep(GROUND_LIFE * 0.6, GROUND_LIFE, g.age);
      g.age += dt; g.mesh.material.uniforms.uAge!.value = g.age;
      if (g.age > GROUND_LIFE) g.mesh.visible = false;
      else if (g.age < CREEP * 1.2 && Math.random() < dt * 40) {
        const a = clamp(g.age / CREEP, 0, 1) * SHEET_RADIUS * 2 - SHEET_RADIUS, yaw = g.mesh.rotation.y, side = (Math.random() - 0.5) * 7;
        const x = g.mesh.position.x + Math.sin(yaw) * a + Math.cos(yaw) * side, z = g.mesh.position.z + Math.cos(yaw) * a - Math.sin(yaw) * side;
        this.w.particles.emit({ at: v.set(x, terrainHeight(x, z) + 0.2, z), count: 2, spread: 0.6, velocity: v2.set(0, 0.8, 0), scatter: 0.6, life: 1.8, size: 1.2, grow: 1, look: 'mist', color: [0.88, 0.97, 1], alpha: 0.25 });
      }
    });
  }
}
const UP = new Vector3(0, 1, 0), ONE = new Vector3(1, 1, 1), zero = new Matrix4().makeScale(0, 0, 0), state = new Vector4(), up = new Vector3(0, 3, 0);
const m = new Matrix4(), m2 = new Matrix4(), q = new Quaternion(), q2 = new Quaternion(), v = new Vector3(), v2 = new Vector3(), n = new Vector3(), scale = new Vector3();
