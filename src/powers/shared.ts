import type { Texture } from 'three';
import type { Physics } from '../physics';
import type { Particles } from '../world/particles';
import type { Water } from '../world/water';
import type { WaveField } from '../world/waves';

/** What every element needs from the world. */
export interface ElementWorld {
  physics: Physics; waves: WaveField; water: Water; particles: Particles;
  ferns: Texture; detail: Texture;
}

/** Cheap ease that settles instead of stopping dead. */
export const settle = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - (1 - t) ** 3);
