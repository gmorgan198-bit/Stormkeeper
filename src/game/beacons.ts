import {
  AdditiveBlending, BoxGeometry, BufferGeometry, Color, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshLambertMaterial, OctahedronGeometry,
  Scene, ShaderMaterial, TorusGeometry, Vector3, type Texture,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { damp, lerp } from '../core/math';
import { RAPIER, groups, type Actor, type Physics } from '../physics';
import { HEART, HILL, STORM_BEACON, TIDE_BEACON, terrainHeight } from '../world/layout';
import { paint } from '../world/terrain';
import { BEACON_IDS, type BeaconId } from './challenge';

const COLORS: Record<BeaconId | 'heart', number> = { storm: 0xffd95a, tide: 0x9fe8ff, wind: 0x9dffc0, heart: 0x4ff5e6 };
const part = (g: BufferGeometry, hex: number) => paint(g.index ? g.toNonIndexed() : g, () => new Color(hex));
const STONE = 0xb9b09a, DARK = 0x6f6a60, NAVY = 0x33497c;

const beamGeometry = new CylinderGeometry(0.5, 0.9, 90, 14, 1, true).translate(0, 45, 0);

class Crystal {
  group = new Group();
  private gem: Mesh<BufferGeometry, MeshLambertMaterial>;
  private beam: Mesh<BufferGeometry, ShaderMaterial>;
  private halo: Mesh<BufferGeometry, MeshBasicMaterial>;
  private color: Color;
  private shown = 0;

  constructor(hex: number, private size: number, private y: number) {
    this.color = new Color(hex);
    this.gem = new Mesh(mergeGeometries([new OctahedronGeometry(1).scale(0.62, 1, 0.62), new OctahedronGeometry(0.34).scale(0.7, 1.3, 0.7).translate(0.75, -0.2, 0), new OctahedronGeometry(0.28).scale(0.7, 1.3, 0.7).translate(-0.6, 0.25, 0.35)])!,
      new MeshLambertMaterial({ color: 0x7d8794, emissive: hex, emissiveIntensity: 0.1, flatShading: true }));
    this.gem.scale.setScalar(size); this.gem.castShadow = true;
    this.beam = new Mesh(beamGeometry, new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending, uniforms: { uColor: { value: this.color }, uPower: { value: 0 } },
      vertexShader: 'varying vec2 vUv; varying float vEdge; void main() { vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vEdge = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz))); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'varying vec2 vUv; varying float vEdge; uniform vec3 uColor; uniform float uPower; void main() { gl_FragColor = vec4(uColor * uPower * vEdge * vEdge * pow(1.0 - vUv.y, 1.6) * 0.85, 1.0); }',
    }));
    this.beam.visible = false; this.beam.renderOrder = 5;
    this.halo = new Mesh(new TorusGeometry(1.25, 0.05, 6, 28).rotateX(Math.PI / 2), new MeshBasicMaterial({ color: hex, transparent: true, opacity: 0.2 }));
    this.halo.scale.setScalar(size);
    this.group.add(this.gem, this.beam, this.halo);
  }
  /** power: 0 asleep, 1 fully charged. */
  update(dt: number, time: number, power: number, lit: boolean) {
    this.shown = lerp(this.shown, power, damp(6, dt));
    this.gem.position.y = this.y + Math.sin(time * 1.6) * 0.1 * this.size;
    this.gem.rotation.y = time * lerp(0.3, 1.6, this.shown);
    this.halo.position.y = this.gem.position.y;
    this.halo.rotation.set(Math.sin(time * 0.9) * 0.3, time, Math.cos(time * 0.7) * 0.3);
    this.halo.material.opacity = 0.2 + 0.7 * this.shown;
    this.gem.material.emissiveIntensity = 0.12 + this.shown * (0.75 + 0.2 * Math.sin(time * 6));
    this.beam.position.y = this.y;
    this.beam.visible = lit;
    if (lit) this.beam.material.uniforms.uPower!.value = lerp(this.beam.material.uniforms.uPower!.value as number, 1, damp(1.5, dt));
    else this.beam.material.uniforms.uPower!.value = 0;
  }
}

/** The Heartstone and three beacons: meshes, colliders and where they are. */
export class Beacons {
  crystals: Record<BeaconId, Crystal>;
  heart: Crystal;
  /** Where each crystal floats. */
  at: Record<BeaconId, Vector3>;
  heartAt: Vector3;
  buoy: Actor;
  private buoyMesh: Group;
  private rotor: Mesh;
  private spin = 0;

  constructor(scene: Scene, private physics: Physics, grain: Texture) {
    const stone = new MeshLambertMaterial({ vertexColors: true, map: grain });
    const place = (g: BufferGeometry, x: number, y: number, z: number) => { const m = new Mesh(g, stone); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; scene.add(m); return m; };
    const crystal = (id: BeaconId | 'heart', size: number, y: number) => new Crystal(COLORS[id], size, y);

    // Heartstone
    const hy = terrainHeight(HEART.x, HEART.z);
    place(mergeGeometries([
      part(new CylinderGeometry(3.4, 3.7, 0.35, 10).translate(0, 0.1, 0), DARK), part(new CylinderGeometry(2.5, 2.8, 0.35, 10).translate(0, 0.42, 0), STONE),
      ...[0, 1, 2, 3].map((i) => part(new BoxGeometry(0.42, 1.7, 0.42).rotateX(0.22).translate(0, 1.2, 1.95).rotateY((i * Math.PI) / 2 + 0.78), NAVY)),
    ])!, HEART.x, hy, HEART.z);
    physics.fixed(RAPIER.ColliderDesc.cylinder(0.17, 3.5).setTranslation(HEART.x, hy + 0.1, HEART.z));
    physics.fixed(RAPIER.ColliderDesc.cylinder(0.17, 2.6).setTranslation(HEART.x, hy + 0.42, HEART.z));
    physics.fixed(RAPIER.ColliderDesc.cylinder(0.9, 0.7).setTranslation(HEART.x, hy + 1.5, HEART.z));
    this.heart = crystal('heart', 1.15, 2.3);
    this.heart.group.position.set(HEART.x, hy, HEART.z);
    this.heartAt = new Vector3(HEART.x, hy + 2.3, HEART.z);

    // Storm: a rod inside the sealed ring
    const sy = terrainHeight(STORM_BEACON.x, STORM_BEACON.z);
    place(mergeGeometries([part(new CylinderGeometry(1.1, 1.3, 0.4, 8), DARK), part(new CylinderGeometry(0.32, 0.62, 2.2, 8).translate(0, 1.2, 0), NAVY), part(new TorusGeometry(0.5, 0.08, 6, 14).rotateX(Math.PI / 2).translate(0, 2.1, 0), 0xd8b24a)])!, STORM_BEACON.x, sy, STORM_BEACON.z);
    physics.fixed(RAPIER.ColliderDesc.cylinder(1.2, 0.6).setTranslation(STORM_BEACON.x, sy + 1.2, STORM_BEACON.z));

    // Wind: a turbine on the hill
    const wy = terrainHeight(HILL.x, HILL.z);
    place(mergeGeometries([part(new CylinderGeometry(1.2, 1.4, 0.4, 8), DARK), part(new CylinderGeometry(0.28, 0.6, 6, 8).translate(0, 3, 0), STONE), part(new BoxGeometry(0.7, 0.6, 1.3).translate(0, 6.1, 0.2), NAVY)])!, HILL.x, wy, HILL.z);
    physics.fixed(RAPIER.ColliderDesc.cylinder(3, 0.5).setTranslation(HILL.x, wy + 3, HILL.z));
    const blades = [0, 1, 2, 3].map((i) => mergeGeometries([part(new BoxGeometry(0.12, 2.7, 0.08).translate(0, 1.5, 0), DARK), part(new BoxGeometry(0.72, 2.1, 0.05).rotateY(0.35).translate(0.3, 1.8, 0), 0xe9f3ee)])!.rotateZ((i * Math.PI) / 2));
    this.rotor = place(mergeGeometries([...blades, part(new CylinderGeometry(0.22, 0.22, 0.4, 10).rotateX(Math.PI / 2), 0xd8b24a)])!, HILL.x, wy + 6.1, HILL.z + 1);

    // Tide: a moored float
    const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(TIDE_BEACON.x, 0.5, TIDE_BEACON.z).setCanSleep(false).setLinearDamping(0.2));
    physics.world.createCollider(RAPIER.ColliderDesc.cylinder(0.35, 1.5).setDensity(0.8).setFriction(0.9).setCollisionGroups(groups('prop')), body);
    this.buoy = physics.addActor(body, { floats: [[-1.1, 0, 0], [1.1, 0, 0], [0, 0, -1.1], [0, 0, 1.1]].map((f) => new Vector3(...(f as [number, number, number]))), buoyancy: 2.2, draft: 0.9 });
    this.buoyMesh = new Group();
    const raft = new Mesh(mergeGeometries([part(new CylinderGeometry(1.5, 1.3, 0.6, 10), NAVY), part(new TorusGeometry(1.42, 0.17, 6, 18).rotateX(Math.PI / 2).translate(0, 0.1, 0), 0xf2ead8), part(new CylinderGeometry(0.16, 0.4, 1.5, 8).translate(0, 0.9, 0), STONE)])!, stone);
    raft.castShadow = raft.receiveShadow = true;
    this.buoyMesh.add(raft);
    scene.add(this.buoyMesh);
    physics.onStep.push((dt) => {
      const t = body.translation(), v = body.linvel(), k = body.mass() * dt;
      body.applyImpulse({ x: ((TIDE_BEACON.x - t.x) * 3.5 - v.x * 1.5) * k, y: 0, z: ((TIDE_BEACON.z - t.z) * 3.5 - v.z * 1.5) * k }, true);
    });

    this.crystals = { storm: crystal('storm', 0.62, 3.1), tide: crystal('tide', 0.62, 2.35), wind: crystal('wind', 0.62, 7.6) };
    this.crystals.storm.group.position.set(STORM_BEACON.x, sy, STORM_BEACON.z);
    this.crystals.wind.group.position.set(HILL.x, wy, HILL.z);
    this.buoyMesh.add(this.crystals.tide.group);
    scene.add(this.heart.group, this.crystals.storm.group, this.crystals.wind.group);
    this.at = { storm: new Vector3(STORM_BEACON.x, sy + 3.1, STORM_BEACON.z), wind: new Vector3(HILL.x, wy + 6.1, HILL.z), tide: new Vector3(TIDE_BEACON.x, 2.3, TIDE_BEACON.z) };
  }

  gust() { this.spin += 7; }
  reset() { this.spin = 0; this.physics.teleport(this.buoy, new Vector3(TIDE_BEACON.x, 0.5, TIDE_BEACON.z)); }

  update(dt: number, time: number, charge: Record<BeaconId, number>, lit: Set<BeaconId>, heart: number) {
    this.buoyMesh.position.copy(this.buoy.position); this.buoyMesh.quaternion.copy(this.buoy.rotation);
    this.at.tide.copy(this.buoy.position).setY(this.buoy.position.y + 2.2);
    for (const id of BEACON_IDS) this.crystals[id].update(dt, time, charge[id], lit.has(id));
    this.heart.update(dt, time, 0.25 + heart * 0.0075, heart > 0 && lit.size === 3);
    this.spin = Math.max(lit.has('wind') ? 6 : 0.35, this.spin * Math.exp(-0.25 * dt));
    this.rotor.rotation.z -= this.spin * dt;
  }
}
