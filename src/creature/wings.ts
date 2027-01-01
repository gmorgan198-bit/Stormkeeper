import { BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Mesh, Scene, ShaderMaterial, Vector3 } from 'three';
import { damp } from '../core/math';
import { env } from '../world/sky';
import type { Creature } from './creature';

const ACROSS = 10, ALONG = 7;

/** Sails of light between arms and hips that fill with air while gliding. */
export class Wings {
  private open = 0;
  private pos = new BufferAttribute(new Float32Array(2 * (ACROSS + 1) * (ALONG + 1) * 3), 3);
  private mesh: Mesh<BufferGeometry, ShaderMaterial>;
  private fill = 0;
  private time = 0;

  constructor(scene: Scene) {
    const g = new BufferGeometry(), uv: number[] = [], idx: number[] = [];
    for (let s = 0; s < 2; s++) for (let i = 0; i <= ACROSS; i++) for (let j = 0; j <= ALONG; j++) { const a = uv.length / 2; uv.push(i / ACROSS, j / ALONG); if (i < ACROSS && j < ALONG) idx.push(a, a + ALONG + 1, a + 1, a + 1, a + ALONG + 1, a + ALONG + 2); }
    g.setAttribute('position', this.pos.setUsage(DynamicDrawUsage)); g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2)); g.setIndex(idx);
    this.mesh = new Mesh(g, new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide, uniforms: { uTint: { value: new Vector3(0.5, 0.9, 1) }, uOpen: { value: 0 }, uTime: env.uTime, uNoise: env.uNoise },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec2 vUv; uniform vec3 uTint; uniform float uOpen; uniform float uTime; uniform sampler2D uNoise;
        void main() {
          float u = vUv.x, v = vUv.y, ribs = pow(max(0.5 + 0.5 * cos(u * 25.13), 0.0), 14.0) * (1.0 - v * 0.5), lead = smoothstep(0.1, 0.0, v), hem = smoothstep(0.86, 1.0, v);
          float n = texture2D(uNoise, vec2(u * 0.5, v * 0.3 - uTime * 0.25)).a, a = 0.3 + 0.3 * smoothstep(0.42, 0.66, n) + 0.55 * ribs + 0.75 * lead + 0.5 * hem;
          gl_FragColor = vec4(mix(uTint, vec3(1.0), clamp(0.2 + 0.5 * ribs + lead * 0.7 + hem * 0.4, 0.0, 1.0)), a * uOpen * smoothstep(1.0, 0.94, u * v));
        }`,
    }));
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 4;
    scene.add(this.mesh);
  }

  update(dt: number, gliding: boolean, body: Creature, tint: [number, number, number], velocity: Vector3) {
    this.time += dt; this.open += ((gliding ? 1 : 0) - this.open) * damp(gliding ? 9 : 14, dt);
    this.mesh.visible = this.open > 0.02;
    if (!this.mesh.visible) return;
    // Air presses them upward: more of it on a steep fall.
    this.fill += (0.24 + Math.min(0.3, Math.max(0, -velocity.y) * 0.05) - this.fill) * damp(6, dt);
    const u = this.mesh.material.uniforms; u.uOpen!.value = this.open; (u.uTint!.value as Vector3).set(...tint);
    for (let s = 0; s < 2; s++) {
      const left = s === 0;
      body.part(left ? 'armL' : 'armR', shoulder); body.part(left ? 'foreL' : 'foreR', elbow); body.grip(left, hand); body.part('hips', hip); body.part(left ? 'shinL' : 'shinR', knee);
      hand.lerp(elbow, 1 - Math.min(1, this.open * 1.05));
      up.subVectors(hand, shoulder).cross(a.subVectors(hip, shoulder)).normalize(); if (up.y < 0) up.negate();
      for (let i = 0; i <= ACROSS; i++) {
        const k = i / ACROSS;
        // Leading edge: shoulder, elbow, hand. Trailing edge: hip to a point behind the hand.
        if (k < 0.5) a.lerpVectors(shoulder, elbow, k * 2); else a.lerpVectors(elbow, hand, k * 2 - 1);
        b.lerpVectors(knee, hip, 0.35).lerp(c.copy(hand).add(d.subVectors(hip, shoulder).multiplyScalar(0.62)), k ** 0.9);
        for (let j = 0; j <= ALONG; j++) {
          const q = j / ALONG, puff = Math.sin(q * Math.PI * 0.85) * Math.sin(Math.min(1, k * 1.1) * Math.PI * 0.9 + 0.15) * this.fill, flutter = Math.sin(this.time * 19 - k * 5 + s) * 0.022 * q * q;
          c.lerpVectors(a, b, q).addScaledVector(up, puff + flutter);
          this.pos.setXYZ((s * (ACROSS + 1) + i) * (ALONG + 1) + j, c.x, c.y, c.z);
        }
      }
    }
    this.pos.needsUpdate = true;
  }
}
const shoulder = new Vector3(), elbow = new Vector3(), hand = new Vector3(), hip = new Vector3(), knee = new Vector3(), up = new Vector3(), a = new Vector3(), b = new Vector3(), c = new Vector3(), d = new Vector3();
