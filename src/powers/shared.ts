import type { Texture } from 'three';
import type { Physics } from '../physics';
import type { Earth } from '../world/earth';
import type { Living } from '../world/living';
import type { Particles } from '../world/particles';
import type { Water } from '../world/water';
import type { WaveField } from '../world/waves';
import type { Chunks } from './chunks';

/** What every element needs from the world. */
export interface ElementWorld {
  physics: Physics; waves: WaveField; water: Water; particles: Particles;
  living: Living; chunks: Chunks; earth: Earth;
  ferns: Texture; detail: Texture;
}

/** Cheap ease that settles instead of stopping dead. */
export const settle = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - (1 - t) ** 3);
