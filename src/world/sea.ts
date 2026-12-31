export interface SeaSample { y: number; nx: number; nz: number; pushX: number; pushZ: number }

export interface Sea {
  /** Surface at a world position. The result object is reused by the next call. */
  sample(x: number, z: number): SeaSample;
}
