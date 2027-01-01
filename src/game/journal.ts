import type { PowerId } from '../core/input';
import { ALTARS, CINDER_BEACH, COVE, HEAD, HOLLOW, KILN, NICHE, PINES, PLACES, RING, STORM, SUMMIT, TIDE, TOWARDS, placeOf } from '../world/layout';
import { BOONS, offer, type BoonId } from './boons';
import type { FoeKind } from './foeShapes';

/** What keeps a chest shut: an element, whoever guards the place, the sea above it, or nothing. A stone seal means it is buried. */
export type Seal = PowerId | 'guard' | 'sea' | null;
export interface Chest { id: string; place: string; x: number; z: number; seal: Seal; heart: boolean; hint: string }
export const CHESTS: Chest[] = [
  { id: 'falls', place: 'falls', ...NICHE, seal: null, heart: true, hint: '' },
  { id: 'ring', place: 'ring', x: RING.x + 3.4, z: RING.z + 2, seal: 'bolt', heart: false, hint: 'Sealed. The rod beside it is hungry for lightning.' },
  { id: 'turbine', place: 'sky', x: SUMMIT.x - 3.6, z: SUMMIT.z + 1.5, seal: 'gale', heart: true, hint: 'Sealed. The great sails want a strong wind.' },
  { id: 'lamp', place: 'head', x: HEAD.x - 2.6, z: HEAD.z + 1.8, seal: 'bolt', heart: false, hint: 'Sealed. Something should spark the old lamp.' },
  { id: 'cove', place: 'cove', x: COVE.x - 1, z: COVE.z - 2, seal: 'surge', heart: true, hint: 'These flames never tire. Water might teach them.' },
  { id: 'tide', place: 'tide', x: TIDE.x + 1, z: TIDE.z + 2, seal: 'frost', heart: false, hint: 'Sealed. Still the sea around the blue float.' },
  { id: 'pines', place: 'pines', x: PINES.x + 1, z: PINES.z - 3.5, seal: 'guard', heart: true, hint: 'Sealed while the gloom holds this place.' },
  { id: 'hollow', place: 'hollow', x: HOLLOW.x - 3, z: HOLLOW.z + 4, seal: 'guard', heart: false, hint: 'Sealed while Murkmaw lives.' },
  { id: 'storm', place: 'storm', x: STORM.x + 7, z: STORM.z - 3, seal: 'guard', heart: false, hint: 'Sealed while the Warden stands.' },
  { id: 'cinder', place: 'cinder', x: CINDER_BEACH.x - 2.7, z: CINDER_BEACH.z + 3.6, seal: 'guard', heart: false, hint: 'Sealed while the cinderlings play.' },
  { id: 'kiln', place: 'kiln', x: KILN.x - TOWARDS.x * 8, z: KILN.z - TOWARDS.z * 8, seal: 'guard', heart: true, hint: 'Sealed while Scoria burns.' },
  { id: 'sunk', place: 'court', x: 6, z: 104, seal: 'sea', heart: true, hint: 'Something glows on the sea bed. If only the water would stand aside.' },
  { id: 'deep', place: 'pines', x: -10, z: -96, seal: 'sea', heart: false, hint: 'Something glows on the sea bed. If only the water would stand aside.' },
  { id: 'buried', place: 'court', x: 20, z: 50, seal: 'stone', heart: false, hint: 'Something is buried here. Lift the ground away.' },
];
export interface Camp { id: string; foes: [FoeKind, number][]; text: string }
/** In the order they are worth trying. */
export const CAMPS: Camp[] = [
  { id: 'ring', foes: [['wisp', 4]], text: 'Clear the Old Ring' },
  { id: 'cove', foes: [['wisp', 2], ['brute', 1]], text: 'Clear Quiet Cove' },
  { id: 'pines', foes: [['wisp', 3], ['hexer', 2]], text: 'Clear Whisper Pines' },
  { id: 'hollow', foes: [['murkmaw', 1]], text: 'Face Murkmaw in Ember Hollow' },
  { id: 'tide', foes: [['wisp', 2], ['hexer', 2], ['brute', 1]], text: 'Clear Tide Rest' },
  { id: 'storm', foes: [['warden', 1]], text: 'Face the Storm Warden' },
  { id: 'cinder', foes: [['cinder', 5], ['hexer', 1]], text: 'Clear Cinder Shore' },
  { id: 'kiln', foes: [['wyrm', 1]], text: 'Face Scoria in the Kiln' },
];

/** Rows of shards: from, to, how many, and how far above the usual height. */
const ROWS: [number, number, number, number, number, number?][] = [
  [4.6, 71, 2, 50, 4], [-14, 29.4, -36, 20, 4], [-26, 46, -40, 55, 4], [-11, 4, -25, -6, 3], [-45, -22, -49, -38, 4], [-33, -56, -10, -60, 4], [25, -30, 35, -30, 4],
  [50, -2, 50, 19, 5, 5.9], [41, 33, 48, 46, 3], [28, -56, 26, -67, 4, 3.4], [-61, -15, -65, -30, 4], [70, -18, 101, -43, 6], [-78, 46, -101, 64, 5], [123, -52, 136, -63, 3], [-110, 84, -129, 86, 3], [18, 18, 33, 11, 4],
  // Cinder Isle came later. New rows go at the end, so that old saves still match.
  [-72, -38, -88, -62, 4], [-84, -98, -92, -118, 4], [-125, -51, -110, -48, 4],
];
/** lift above the ground, or the bridge deck's own height where noted. */
export interface ShardSpot { x: number; z: number; lift: number; deck: boolean }
export const SHARDS: ShardSpot[] = ROWS.flatMap(([x0, z0, x1, z1, n, lift = 0]) => Array.from({ length: n }, (_, i) => ({ x: x0 + ((x1 - x0) * i) / (n - 1), z: z0 + ((z1 - z0) * i) / (n - 1), lift, deck: x0 === 50 })));
export const PER_LEVEL = 20, CHEST_SHARDS = 12;

export interface Goal { kind: 'place' | 'camp' | 'altar' | 'chest' | 'done'; id: string; text: string; x: number; z: number }
export interface Saved { boons: string[]; seed: number; places: string[]; chests: string[]; solved: string[]; camps: string[]; shards: number[] }

const GUARDIANS = ['hollow', 'storm', 'kiln'];
export const ALTAR_NAME = { ember: 'fire', star: 'stars', surge: 'water' } as const;
const only = (list: unknown, valid: readonly string[]) => (Array.isArray(list) ? [...new Set(list.filter((x): x is string => valid.includes(x as string)))] : []);

/** What has been found, opened and cleared. Knows the rules, but nothing about how any of it looks. */
export class Journal {
  places = new Set<string>();
  chests = new Set<string>();
  /** Seals already undone, whether or not the chest was opened. */
  solved = new Set<string>();
  camps = new Set<string>();
  shards = new Set<number>();
  boons = new Set<BoonId>();
  /** Decides which boons are offered. */
  seed = 1 + Math.floor(Math.random() * 9999);

  /** Takes only what makes sense, so a damaged save costs progress rather than the game. */
  static from(raw: unknown) {
    const j = new Journal(), s = (raw && typeof raw === 'object' ? raw : {}) as Partial<Saved>, ids = CHESTS.map((c) => c.id);
    j.places = new Set(only(s.places, PLACES.map((p) => p.id))); j.chests = new Set(only(s.chests, ids)); j.solved = new Set(only(s.solved, [...ids, ...ALTARS.map((a) => a.id)])); j.boons = new Set(only(s.boons, BOONS.map((b) => b.id)) as BoonId[]); if (Number.isInteger(s.seed)) j.seed = s.seed!; j.camps = new Set(only(s.camps, CAMPS.map((c) => c.id)));
    if (Array.isArray(s.shards)) for (const i of s.shards) if (Number.isInteger(i) && i >= 0 && i < SHARDS.length) j.shards.add(i);
    return j;
  }
  toJSON(): Saved { return { places: [...this.places], chests: [...this.chests], solved: [...this.solved], camps: [...this.camps], shards: [...this.shards], boons: [...this.boons], seed: this.seed }; }

  get empty() { return !this.places.size && !this.shards.size && !this.camps.size; }
  /** In half hearts. */
  get maxHealth() { return 8 + 2 * CHESTS.filter((c) => c.heart && this.chests.has(c.id)).length + (this.boons.has('heart') ? 2 : 0); }
  get wealth() { return this.shards.size + CHEST_SHARDS * CHESTS.filter((c) => !c.heart && this.chests.has(c.id)).length + (this.boons.has('heart') ? 2 : 0); }
  get level() { return 1 + Math.floor(this.wealth / PER_LEVEL); }
  get toNext() { return (this.wealth % PER_LEVEL) / PER_LEVEL; }
  get might() { return 1 + 0.15 * (this.level - 1); }
  /** One boon for each level, and one for each guardian. */
  get owed() { return Math.max(0, Math.min(BOONS.length, this.level - 1 + GUARDIANS.filter((id) => this.camps.has(id)).length) - this.boons.size); }
  get offer() { return this.owed ? offer(this.seed, this.boons) : []; }
  take(id: string) { const b = this.offer.find((x) => x.id === id); if (b) this.boons.add(b.id as BoonId); return !!b; }
  get altars() { return ALTARS.map((a) => this.solved.has(a.id)); }
  get finished() { return this.places.size === PLACES.length && this.camps.size === CAMPS.length && this.chests.size === CHESTS.length; }

  discover(id: string) { if (this.places.has(id)) return false; this.places.add(id); return true; }
  sealed(c: Chest) { return c.seal === 'guard' ? !this.camps.has(c.place) : c.seal !== null && !this.solved.has(c.id); }
  open(c: Chest) { if (this.chests.has(c.id) || this.sealed(c)) return false; this.chests.add(c.id); return true; }

  /** What to do next, from here: see the main island, then clear it, then cross the sea, then sweep up. */
  goal(at: { x: number; z: number }): Goal {
    const far = (p: { x: number; z: number }) => Math.hypot(p.x - at.x, p.z - at.z), closest = <T extends { x: number; z: number }>(l: T[]) => l.reduce<T | null>((a, b) => (!a || far(b) < far(a) ? b : a), null);
    const abroad = (id: string) => id === 'tide' || id === 'storm' || id === 'cinder' || id === 'kiln';
    const place = closest(PLACES.filter((p) => !this.places.has(p.id) && !abroad(p.id)));
    if (place) return { kind: 'place', id: place.id, text: `Find ${place.name}`, x: place.x, z: place.z };
    const camp = CAMPS.find((c) => !this.camps.has(c.id));
    const altar = camp?.id === 'kiln' ? closest(ALTARS.filter((a) => !this.solved.has(a.id))) : null;
    if (altar) return { kind: 'altar', id: altar.id, text: `Wake the altar of ${ALTAR_NAME[altar.kind]}`, x: altar.x, z: altar.z };
    if (camp) { const p = placeOf(camp.id); return { kind: 'camp', id: camp.id, text: camp.text, x: p.x, z: p.z }; }
    const chest = closest(CHESTS.filter((c) => !this.chests.has(c.id)));
    if (chest) return { kind: 'chest', id: chest.id, text: chest.seal === 'sea' ? 'Part the sea where the bed glows' : chest.seal === 'stone' ? 'Lift the ground where it glows' : `Something is hidden at ${placeOf(chest.place).name}`, x: chest.x, z: chest.z };
    return { kind: 'done', id: '', text: 'The islands are yours to wander', x: at.x, z: at.z };
  }
}
