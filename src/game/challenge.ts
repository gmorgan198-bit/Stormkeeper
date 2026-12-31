import { clamp } from '../core/math';

export type BeaconId = 'storm' | 'tide' | 'wind';
export const BEACON_IDS: BeaconId[] = ['storm', 'tide', 'wind'];
export type Phase = 'beacons' | 'gathering' | 'wave' | 'won' | 'lost';
export type GameEvent =
  | { type: 'lit'; id: BeaconId; remaining: number }
  | { type: 'sealed' } | { type: 'gathering' } | { type: 'wave'; count: number }
  | { type: 'clash'; left: number } | { type: 'impact'; damage: number } | { type: 'won'; time: number } | { type: 'lost' };

export const FREEZE_TIME = 2.6;
export const WAVE_POWER = 3;
const GATHER_FIRST = 13, GATHER_NEXT = 7;

/** Rules of the island challenge. Knows nothing about rendering or physics. */
export class Challenge {
  phase: Phase = 'beacons';
  time = 0;
  heart = 100;
  charge: Record<BeaconId, number> = { storm: 0, tide: 0, wind: 0 };
  lit = new Set<BeaconId>();
  /** Strength left in the current giant wave. */
  wavePower = 0;
  waves = 0;
  countdown = 0;
  events: GameEvent[] = [];

  get active() { return this.phase !== 'won' && this.phase !== 'lost'; }

  /** Weather that builds with time and with each beacon, so that the pressure never drops. */
  get storm() {
    if (this.phase === 'won') return 0;
    if (this.phase === 'gathering' || this.phase === 'wave') return 1;
    return clamp(0.15 + this.time / 420 + this.lit.size * 0.14, 0, 0.85);
  }
  /** Seconds between enemies. */
  get spawnGap() { return clamp(10 - this.time / 60 - this.lit.size, 4.5, 10); }

  private add(id: BeaconId, amount: number) {
    if (this.phase !== 'beacons' || this.lit.has(id)) return;
    this.charge[id] = clamp(this.charge[id] + amount, 0, 1);
    if (this.charge[id] < 0.999) return;
    this.charge[id] = 1;
    this.lit.add(id);
    this.heart = Math.min(100, this.heart + 12);
    const remaining = BEACON_IDS.length - this.lit.size;
    this.events.push({ type: 'lit', id, remaining });
    if (!remaining) this.gather(GATHER_FIRST);
  }

  /** Lightning reached the storm beacon. */
  bolt(sealed: boolean) { if (sealed) { if (this.phase === 'beacons' && !this.lit.has('storm')) this.events.push({ type: 'sealed' }); } else this.add('storm', 0.5); }
  /** Wind reached the turbine. */
  gale() { this.add('wind', 0.42); }

  private gather(seconds: number) { this.phase = 'gathering'; this.countdown = seconds; this.events.push({ type: 'gathering' }); }

  /** A player surge met the giant wave head on. */
  clash(strength: number) {
    if (this.phase !== 'wave' || this.wavePower <= 0) return;
    this.wavePower = Math.max(0, this.wavePower - strength);
    this.events.push({ type: 'clash', left: this.wavePower });
    if (this.wavePower === 0) { this.phase = 'won'; this.events.push({ type: 'won', time: this.time }); }
  }

  /** The giant wave reached the island. */
  impact() {
    if (this.phase !== 'wave') return;
    const damage = 14 * this.wavePower;
    this.events.push({ type: 'impact', damage });
    this.hurt(damage);
    if (this.active) this.gather(GATHER_NEXT);
  }

  hurt(amount: number) {
    if (!this.active) return;
    this.heart = Math.max(0, this.heart - amount);
    if (this.heart === 0) { this.phase = 'lost'; this.events.push({ type: 'lost' }); }
  }

  update(dt: number, tideFrozen: boolean) {
    if (!this.active) return;
    this.time += dt;
    if (this.phase === 'beacons') {
      if (!this.lit.has('tide')) {
        if (tideFrozen) this.add('tide', dt / FREEZE_TIME); else this.charge.tide = Math.max(0, this.charge.tide - dt * 0.12);
      }
      if (!this.lit.has('wind')) this.charge.wind = Math.max(0, this.charge.wind - dt * 0.035);
    } else if (this.phase === 'gathering' && (this.countdown -= dt) <= 0) {
      this.phase = 'wave'; this.waves++;
      // Damage done to a wave carries over, so every hit counts.
      if (!this.wavePower) this.wavePower = WAVE_POWER;
      this.events.push({ type: 'wave', count: this.waves });
    }
  }
}

export const RANKS = [[150, 'Tempest'], [240, 'Gale'], [Infinity, 'Breeze']] as const;
export const rankFor = (time: number) => RANKS.find(([limit]) => time <= limit)![1];
export const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
