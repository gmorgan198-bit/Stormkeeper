import { BufferAttribute, BufferGeometry, Color, Matrix4, Vector3 } from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

export type V3 = [number, number, number];
/** Cross-section: centre, half-width, half-depth. */
export type Section = [V3, number, number];

/**
 * Skins a tube through a list of cross-sections. Sections face along the path, with their width axis kept
 * close to world X. This one primitive makes limbs, plates, fins, claws and the tail.
 */
export function tube(sections: Section[], sides = 10, square = 0) {
  const pos: number[] = [], idx: number[] = [], n = sections.length;
  const c = sections.map(([p]) => new Vector3(...p));
  const t = new Vector3(), x = new Vector3(), z = new Vector3();
  for (let i = 0; i < n; i++) {
    t.subVectors(c[Math.min(i + 1, n - 1)]!, c[Math.max(i - 1, 0)]!).normalize();
    x.set(1, 0, 0).addScaledVector(t, -t.x).normalize();
    z.crossVectors(x, t);
    const [, w, d] = sections[i]!;
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2 + Math.PI / sides;
      let u = Math.cos(a), v = Math.sin(a);
      // Pushes a circle towards a rounded box.
      const k = 1 + square * (1 / Math.max(Math.abs(u), Math.abs(v)) - 1);
      u *= k * w; v *= k * d;
      pos.push(c[i]!.x + x.x * u + z.x * v, c[i]!.y + x.y * u + z.y * v, c[i]!.z + x.z * u + z.z * v);
    }
  }
  for (let i = 0; i < n - 1; i++) for (let s = 0; s < sides; s++) {
    const a = i * sides + s, b = i * sides + ((s + 1) % sides), e = a + sides, f = b + sides;
    idx.push(a, b, e, b, f, e);
  }
  for (const [end, flip] of [[0, true], [n - 1, false]] as const) {
    const m = pos.length / 3;
    pos.push(c[end]!.x, c[end]!.y, c[end]!.z);
    for (let s = 0; s < sides; s++) {
      const a = end * sides + s, b = end * sides + ((s + 1) % sides);
      if (flip) idx.push(m, b, a); else idx.push(m, a, b);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  // The winding depends on the path direction; make sure that faces point outwards.
  let volume = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const [a, b, d] = [idx[i]! * 3, idx[i + 1]! * 3, idx[i + 2]! * 3] as [number, number, number];
    const o = c[0]!;
    x.set(pos[a]! - o.x, pos[a + 1]! - o.y, pos[a + 2]! - o.z);
    z.set(pos[b]! - o.x, pos[b + 1]! - o.y, pos[b + 2]! - o.z);
    volume += x.cross(z).dot(t.set(pos[d]! - o.x, pos[d + 1]! - o.y, pos[d + 2]! - o.z));
  }
  if (volume < 0) for (let i = 0; i < idx.length; i += 3) { const k = idx[i + 1]!; idx[i + 1] = idx[i + 2]!; idx[i + 2] = k; }
  g.setIndex(idx);
  return g;
}

/** Collects coloured parts bound to bones and merges them into one skinned geometry. */
export class PartList {
  private parts: BufferGeometry[] = [];

  add(bone: number, g: BufferGeometry, color: number, glow = 0, crease = 0.75) {
    const flat = toCreasedNormals(g, crease), n = flat.attributes.position!.count, c = new Color(color);
    flat.deleteAttribute('uv');
    const col = new Float32Array(n * 3), idx = new Uint16Array(n * 4), w = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { col.set([c.r, c.g, c.b], i * 3); idx[i * 4] = bone; w[i * 4] = 1; }
    flat.setAttribute('color', new BufferAttribute(col, 3));
    flat.setAttribute('aGlow', new BufferAttribute(new Float32Array(n).fill(glow), 1));
    flat.setAttribute('skinIndex', new BufferAttribute(idx, 4));
    flat.setAttribute('skinWeight', new BufferAttribute(w, 4));
    this.parts.push(flat);
    return flat;
  }
  /** Adds a part for the left side (x > 0) and its mirror image for the right. */
  pair(left: number, right: number, g: BufferGeometry, color: number, glow = 0, crease = 0.75) {
    this.add(left, g, color, glow, crease);
    const m = g.index ? g.toNonIndexed() : g.clone();
    m.applyMatrix4(new Matrix4().makeScale(-1, 1, 1));
    const p = m.attributes.position!;
    for (let i = 0; i < p.count; i += 3) {
      const x = p.getX(i + 1), y = p.getY(i + 1), z = p.getZ(i + 1);
      p.setXYZ(i + 1, p.getX(i + 2), p.getY(i + 2), p.getZ(i + 2)); p.setXYZ(i + 2, x, y, z);
    }
    this.add(right, m, color, glow, crease);
  }
  build() { return mergeGeometries(this.parts)!; }
}
