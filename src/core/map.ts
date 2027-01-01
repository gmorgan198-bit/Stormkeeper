import { BRIDGE, CINDER, PLACES, lavaAt, pathAt, terrainHeight } from '../world/layout';
import { clamp, smoothstep } from './math';

/** The stretch of world that the map covers, in metres. */
const X0 = -166, Z0 = -138, WIDE = 320, DEEP = 252, STEP = 0.6;
export const mapSpot = (x: number, z: number) => ({ left: clamp(((x - X0) / WIDE) * 100, 1, 99), top: clamp(((z - Z0) / DEEP) * 100, 1, 99) });

/** The islands from above, drawn once from the same ground you walk on. */
export function drawMap() {
  const c = document.createElement('canvas'), g = c.getContext('2d')!, w = (c.width = Math.round(WIDE / STEP)), d = (c.height = Math.round(DEEP / STEP)), img = g.createImageData(w, d);
  const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i]! - v) * t);
  for (let j = 0, k = 0; j < d; j++) for (let i = 0; i < w; i++, k += 4) {
    const x = X0 + i * STEP, z = Z0 + j * STEP, h = terrainHeight(x, z);
    let col: number[];
    if (h < 0) col = mix([72, 176, 186], [22, 58, 96], smoothstep(0, 9, -h));
    else {
      col = h < 1.6 ? [235, 219, 172] : mix(mix([126, 176, 96], [104, 142, 88], smoothstep(3, 12, h)), [158, 156, 150], smoothstep(14, 24, h));
      col = mix(col, [226, 208, 164], pathAt(x, z) * 0.9);
      if (Math.hypot(x - CINDER.x, z - CINDER.z) < 52) col = lavaAt(x, z) !== null ? [255, 132, 48] : mix(col.map((v) => v * 0.2 + 52), [150, 128, 116], pathAt(x, z) * 0.8);
      // Light from the north-west picks out the slopes.
      const s = clamp((h - terrainHeight(x - 1.4, z - 1.4)) * 0.16, -0.34, 0.3);
      col = col.map((v) => v * (1 + s));
    }
    img.data.set([col[0]!, col[1]!, col[2]!, 255], k);
  }
  g.putImageData(img, 0, 0);
  const at = (x: number, z: number): [number, number] => [(x - X0) / STEP, (z - Z0) / STEP];
  g.strokeStyle = '#8a6238'; g.lineWidth = 5; g.beginPath(); g.moveTo(...at(BRIDGE.x, BRIDGE.z0 - 1)); g.lineTo(...at(BRIDGE.x, BRIDGE.z1 + 1)); g.stroke();
  return c;
}
export const MAP_PLACES = PLACES.map((p) => ({ ...p, ...mapSpot(p.x, p.z) }));
