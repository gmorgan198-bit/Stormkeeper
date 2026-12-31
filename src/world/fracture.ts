import { DestructibleMesh, FractureOptions } from '@dgreenheck/three-pinata';
import { BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, Vector3 } from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { fbm } from '../core/math';
import { SIZE, type Shape } from './ruinPlan';

export interface Piece { geometry: BufferGeometry; offset: Vector3; hull: Float32Array; volume: number }
export interface Fractured { whole: BufferGeometry; hull: Float32Array; pieces: Piece[] }

const PIECES: Record<Shape, number> = { drum: 9, block: 8, cap: 6, lintel: 12 };
const STONE = new Color(0xc9bfa6), SHADE = new Color(0x958d7c), MOSS = new Color(0x7f9a5a), CORE = new Color(0xe9dcc0);

/** Is a point on the skin of the unbroken shape? */
function onSkin(shape: Shape, x: number, y: number, z: number) {
  const [w, h, d] = SIZE[shape], e = 0.004;
  if (Math.abs(y) > h / 2 - e) return true;
  if (shape !== 'drum') return Math.abs(x) > w / 2 - e || Math.abs(z) > d / 2 - e;
  // Distance to the nearest flat side of the twelve-sided drum.
  const side = Math.PI / 6, a = ((Math.atan2(z, x) % side) + side) % side - side / 2;
  return Math.hypot(x, z) * Math.cos(a) > (w / 2) * Math.cos(side / 2) - e;
}

/** Gives stone its colour and box-projected texture coordinates. Faces cut by the fracture look freshly broken. */
function dress(g: BufferGeometry, offset: Vector3, shape: Shape) {
  const height = SIZE[shape][1];
  const flat = g.index ? g.toNonIndexed() : g;
  const p = flat.attributes.position!, n = flat.attributes.normal!;
  const color = new Float32Array(p.count * 3), uv = new Float32Array(p.count * 2), c = new Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) + offset.x, y = p.getY(i) + offset.y, z = p.getZ(i) + offset.z, t0 = i - (i % 3);
    // Judge the whole triangle by its centre.
    const cx = (p.getX(t0) + p.getX(t0 + 1) + p.getX(t0 + 2)) / 3 + offset.x, cy = (p.getY(t0) + p.getY(t0 + 1) + p.getY(t0 + 2)) / 3 + offset.y;
    const cz = (p.getZ(t0) + p.getZ(t0 + 1) + p.getZ(t0 + 2)) / 3 + offset.z;
    if (!onSkin(shape, cx, cy, cz)) c.copy(CORE);
    else {
      const t = fbm(x * 1.7 + 20, y * 1.7 + z * 1.3 + 20, 3);
      c.copy(SHADE).lerp(STONE, Math.min(1, t * 1.5));
      if (n.getY(i) > 0.6) c.lerp(MOSS, Math.min(1, t * 1.3)); else c.multiplyScalar(0.88 + 0.12 * (y / height + 0.5));
    }
    color.set([c.r, c.g, c.b], i * 3);
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    uv.set(ay > ax && ay > az ? [x * 0.4, z * 0.4] : ax > az ? [z * 0.4, y * 0.4] : [x * 0.4, y * 0.4], i * 2);
  }
  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(new Float32Array(p.array), 3));
  out.setAttribute('normal', new BufferAttribute(new Float32Array(n.array), 3));
  out.setAttribute('color', new BufferAttribute(color, 3));
  out.setAttribute('uv', new BufferAttribute(uv, 2));
  return out;
}

function signedVolume(p: ArrayLike<number>) {
  let v = 0;
  for (let i = 0; i < p.length; i += 9) {
    v += p[i]! * (p[i + 4]! * p[i + 8]! - p[i + 5]! * p[i + 7]!) - p[i + 1]! * (p[i + 3]! * p[i + 8]! - p[i + 5]! * p[i + 6]!)
      + p[i + 2]! * (p[i + 3]! * p[i + 7]! - p[i + 4]! * p[i + 6]!);
  }
  return Math.abs(v / 6);
}

/** Uses three-pinata once per shape at load. Every block of that shape then shares the pieces. */
export function fractureShape(shape: Shape, seed: number): Fractured {
  const [w, h, d] = SIZE[shape];
  const base = shape === 'drum' ? new CylinderGeometry(w / 2, w / 2, h, 12) : new BoxGeometry(w, h, d);
  const zero = new Vector3();
  const fragments = new DestructibleMesh(base).fracture(new FractureOptions({ fractureMethod: 'voronoi', fragmentCount: PIECES[shape], voronoiOptions: { mode: '3D' }, seed }));
  const pieces = fragments.map((f): Piece => {
    // three-pinata leaves pinholes in the caps of round shapes. Voronoi cells of a convex shape are convex, so
    // skinning the hull of each piece's points gives the same piece, watertight.
    const pos = f.geometry.attributes.position!, points = Array.from({ length: pos.count }, (_, i) => new Vector3().fromBufferAttribute(pos, i));
    const geometry = dress(new ConvexGeometry(points), f.position, shape), hull = geometry.attributes.position!.array as Float32Array;
    return { geometry, offset: f.position.clone(), hull, volume: signedVolume(hull) };
  }).sort((a, b) => b.volume - a.volume);
  const whole = dress(base, zero, shape);
  return { whole, hull: whole.attributes.position!.array as Float32Array, pieces };
}
