import { POWER_IDS, type PowerId } from '../core/input';
import { Journal, type Saved } from './journal';
import { ORIGIN } from '../world/layout';

/** One kept journey: what has been found, and where the keeper stood. */
export interface Save { journal: Saved; at: [number, number] | null; hour: number | null; element: PowerId; when: number }
/** auto: written as you play. before: the journey that was running when another was begun. */
export type Slot = 'auto' | 'one' | 'two' | 'three' | 'before';
export const SLOTS: Slot[] = ['one', 'two', 'three'];
const KEYS: Record<Slot, string> = { auto: 'stormkeeper.save', one: 'stormkeeper.slot.1', two: 'stormkeeper.slot.2', three: 'stormkeeper.slot.3', before: 'stormkeeper.before' };

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const within = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);

/** Takes only what makes sense, so an older or damaged save still opens. Null if there is nothing in it. */
export function readSave(raw: unknown): Save | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Partial<Omit<Save, 'journal'>>, journal = Journal.from(raw);
  if (journal.empty) return null;
  const x = Array.isArray(s.at) ? within(s.at[0], ORIGIN, -ORIGIN) : null, z = Array.isArray(s.at) ? within(s.at[1], ORIGIN, -ORIGIN) : null;
  return { journal: journal.toJSON(), at: x === null || z === null ? null : [x, z], hour: within(s.hour, 0, 1), element: POWER_IDS.includes(s.element as PowerId) ? s.element! : 'surge', when: within(s.when, 0, 1e14) ?? 0 };
}

/** Journeys kept on this device. Every call survives storage that is blocked, full or damaged. */
export class Saves {
  constructor(private store: Store | null = safe(() => localStorage)) {}
  read(slot: Slot) { return readSave(safe(() => JSON.parse(this.store!.getItem(KEYS[slot]) ?? 'null') as unknown)); }
  /** Returns whether it was kept. */
  write(slot: Slot, s: Save) { return safe(() => { const { journal, ...rest } = s; this.store!.setItem(KEYS[slot], JSON.stringify({ ...journal, ...rest })); return true; }) ?? false; }
  clear(slot: Slot) { safe(() => this.store!.removeItem(KEYS[slot])); }
}
function safe<T>(f: () => T): T | null { try { return f(); } catch { return null; } }

/** A line that tells one journey from another. */
export function summary(s: Save) {
  const j = Journal.from(s.journal);
  return `Power ${j.level}, ${j.places.size} ${j.places.size === 1 ? 'place' : 'places'}, ${j.camps.size} ${j.camps.size === 1 ? 'camp' : 'camps'} cleared`;
}
/** When it was kept, in words. */
export function ago(when: number, now = Date.now()) {
  if (!when) return 'Some time ago';
  const m = Math.max(0, Math.round((now - when) / 60000));
  return m < 1 ? 'Just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : m < 2880 ? 'Yesterday' : new Date(when).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
