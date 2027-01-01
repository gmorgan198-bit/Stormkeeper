import {
  AdditiveBlending, BufferGeometry, Color, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshLambertMaterial, OctahedronGeometry, ShaderMaterial, TorusGeometry,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { damp, lerp } from '../core/math';

const beamGeometry = new CylinderGeometry(0.5, 0.9, 90, 14, 1, true).translate(0, 45, 0);

/** A floating gem that wakes up: it turns faster, glows, and can send a beam into the sky. */
export class Crystal {
  group = new Group();
  private gem: Mesh<BufferGeometry, MeshLambertMaterial>;
  private beam: Mesh<BufferGeometry, ShaderMaterial>;
  private halo: Mesh<BufferGeometry, MeshBasicMaterial>;
  private shown = 0;

  constructor(hex: number, private size: number, private y: number) {
    this.gem = new Mesh(mergeGeometries([new OctahedronGeometry(1).scale(0.62, 1, 0.62), new OctahedronGeometry(0.34).scale(0.7, 1.3, 0.7).translate(0.75, -0.2, 0), new OctahedronGeometry(0.28).scale(0.7, 1.3, 0.7).translate(-0.6, 0.25, 0.35)])!,
      new MeshLambertMaterial({ color: 0x7d8794, emissive: hex, emissiveIntensity: 0.1, flatShading: true }));
    this.gem.scale.setScalar(size); this.gem.castShadow = true;
    this.beam = new Mesh(beamGeometry, new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending, uniforms: { uColor: { value: new Color(hex) }, uPower: { value: 0 } },
      vertexShader: 'varying vec2 vUv; varying float vEdge; void main() { vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vEdge = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz))); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'varying vec2 vUv; varying float vEdge; uniform vec3 uColor; uniform float uPower; void main() { gl_FragColor = vec4(uColor * uPower * vEdge * vEdge * pow(max(1.0 - vUv.y, 0.0), 1.6) * 0.85, 1.0); }',
    }));
    this.beam.visible = false; this.beam.renderOrder = 5;
    this.halo = new Mesh(new TorusGeometry(1.25, 0.05, 6, 28).rotateX(Math.PI / 2), new MeshBasicMaterial({ color: hex, transparent: true, opacity: 0.2 }));
    this.halo.scale.setScalar(size);
    this.group.add(this.gem, this.beam, this.halo);
  }
  /** power: 0 asleep, 1 awake. beam: 0 none, 1 full. */
  update(dt: number, time: number, power: number, beam = 0) {
    this.shown = lerp(this.shown, power, damp(3, dt));
    this.gem.position.y = this.y + Math.sin(time * 1.6) * 0.1 * this.size;
    this.gem.rotation.y += dt * lerp(0.3, 1.6, this.shown);
    this.halo.position.y = this.gem.position.y;
    this.halo.rotation.set(Math.sin(time * 0.9) * 0.3, time, Math.cos(time * 0.7) * 0.3);
    this.halo.material.opacity = 0.2 + 0.7 * this.shown;
    this.gem.material.emissiveIntensity = 0.12 + this.shown * (0.75 + 0.2 * Math.sin(time * 6));
    this.beam.position.y = this.y;
    const u = this.beam.material.uniforms.uPower!;
    u.value = lerp(u.value as number, beam, damp(1.5, dt));
    this.beam.visible = (u.value as number) > 0.01;
  }
}
