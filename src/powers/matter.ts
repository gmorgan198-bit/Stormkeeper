import type { PowerId } from '../core/input';
import { clamp } from '../core/math';

export type Base = 'rock' | 'water' | 'ice' | 'fire' | 'spark' | 'wind' | 'void';
/** What the hand is holding, and everything that has been done to it. */
export interface Matter {
  base: Base;
  /** 1 is ordinary. */
  size: number;
  /** 1 is alight or scalding, 2 is molten. */
  heat: 0 | 1 | 2;
  charge: boolean; rime: boolean; gust: boolean; wet: boolean;
  /** Without weight: it flies straight. */
  light: boolean;
  /** Turned to black glass. */
  glass: boolean;
  /** How many pieces it has been broken into. 0 is whole. */
  split: number;
}
export const SMALL = 0.5, GIANT = 3, PIECES = 64;
const BASE: Record<PowerId, Base> = { surge: 'water', gale: 'wind', frost: 'ice', bolt: 'spark', ember: 'fire', star: 'void', stone: 'rock' };
/** The element that each thing came from. */
export const ORIGIN: Record<Base, PowerId> = { water: 'surge', wind: 'gale', ice: 'frost', spark: 'bolt', fire: 'ember', void: 'star', rock: 'stone' };
const NONE = { heat: 0, charge: false, rime: false, gust: false, wet: false, light: false, glass: false, split: 0 } as const;

export const conjure = (id: PowerId, size = 1): Matter => ({ ...NONE, base: BASE[id], size });
export const sized = (m: Matter, size: number): Matter => { const s = clamp(size, SMALL, GIANT); return { ...m, size: s, split: m.split ? pieces(s) : 0 }; };
/** About forty from an ordinary boulder, more from a giant. */
const pieces = (size: number) => clamp(Math.round(40 * Math.sqrt(size)), 16, PIECES);
export const canSplit = (m: Matter) => m.base !== 'void';
/** Breaks it up, or draws the pieces back together. */
export const shatter = (m: Matter): Matter => (canSplit(m) ? { ...m, split: m.split ? 0 : pieces(m.size) } : m);

/** Works another element into what is held. did: what to call that. */
export function blend(m: Matter, id: PowerId): { matter: Matter; did: string } {
  const to = (change: Partial<Matter>, did: string) => ({ matter: { ...m, ...change }, did }), more = (by: number, did: string) => ({ matter: sized(m, m.size + by), did });
  // A black hole eats whatever it is given, and grows.
  if (m.base === 'void') { const fed: Partial<Matter> = id === 'ember' ? { heat: 1 } : id === 'bolt' ? { charge: true } : id === 'frost' ? { rime: true } : id === 'surge' ? { wet: true } : id === 'gale' ? { gust: true } : {}; return { matter: { ...sized(m, m.size + (id === 'star' ? 0.5 : 0.2)), ...fed }, did: id === 'star' ? 'It grows' : 'Swallowed' }; }
  // More of the same.
  if (BASE[id] === m.base && !(m.base === 'rock' && m.heat)) return m.base === 'fire' && m.rime ? to({ rime: false, heat: 1 }, 'Rekindled') : more(0.35, 'It grows');
  switch (id) {
    case 'stone':
      if (m.base === 'rock') return more(0.35, 'It grows');
      // Everything else is taken up by the rock.
      return m.base === 'water' ? to({ base: 'rock', wet: true, heat: 0 }, 'Silt to stone') : m.base === 'ice' ? to({ base: 'rock', rime: true }, 'Frost in the rock') : m.base === 'fire' ? to({ base: 'rock', heat: 2, rime: false }, 'Magma') : m.base === 'spark' ? to({ base: 'rock', charge: true }, 'Lodestone') : to({ base: 'rock', gust: true }, 'Rock on the wind');
    case 'surge':
      if (m.base === 'rock') return m.heat ? to({ heat: 0, glass: true }, 'Quenched to glass') : m.wet ? more(0.2, 'It grows') : to({ wet: true, rime: false }, 'Soaked');
      if (m.base === 'ice') return more(0.35, 'It grows');
      return m.base === 'fire' ? to({ base: 'water', heat: 1, rime: false }, 'Scalding') : m.base === 'spark' ? to({ base: 'water', charge: true }, 'Live water') : to({ base: 'water', gust: true }, 'Spindrift');
    case 'frost':
      if (m.base === 'rock') return m.heat ? to({ heat: 0, glass: true }, 'Cracked to glass') : m.rime ? more(0.2, 'It grows') : to({ rime: true, wet: false }, 'Frostbound');
      if (m.base === 'water') return m.heat ? to({ heat: 0 }, 'Cooled') : to({ base: 'ice' }, 'Frozen');
      if (m.rime) return more(0.2, 'It grows');
      return m.base === 'fire' ? to({ rime: true }, 'Cold flame') : m.base === 'spark' ? to({ base: 'ice', charge: true }, 'Live ice') : to({ base: 'ice', gust: true }, 'Blizzard');
    case 'ember':
      if (m.base === 'rock') return m.rime || m.wet ? to({ rime: false, wet: false }, 'Dried') : m.heat < 2 ? to({ heat: (m.heat + 1) as 1 | 2, glass: false }, m.heat ? 'Magma' : 'Set alight') : more(0.2, 'It grows');
      if (m.base === 'ice') return to({ base: 'water' }, 'Melted');
      if (m.base === 'water') return m.heat ? more(0.2, 'It seethes') : to({ heat: 1 }, 'Scalding');
      return m.base === 'spark' ? to({ base: 'fire', charge: true }, 'Plasma') : to({ base: 'fire', gust: true }, 'Fire on the wind');
    case 'bolt': return m.charge ? more(0.15, 'Surging') : to({ charge: true }, 'Charged');
    case 'gale': return m.gust ? more(0.15, 'Howling') : to({ gust: true }, 'Windborne');
    case 'star': return m.light ? more(0.15, 'It swells') : to({ light: true }, 'Weightless');
  }
}

/** What to call it. */
export function title(m: Matter) {
  const big = m.size >= 2.1, n = m.split, hot = m.heat;
  if (m.base === 'void') return m.size < 0.8 ? 'Pocket black hole' : big ? 'Giant black hole' : 'Black hole';
  const live = m.charge && m.base !== 'spark' ? 'live ' : '', cold = m.rime ? 'frosted ' : '', whole: Record<Base, string> = {
    rock: hot === 2 ? 'magma boulder' : hot ? 'burning boulder' : m.glass ? 'obsidian boulder' : 'boulder', water: hot ? 'scalding water' : 'ball of water', ice: 'block of ice', fire: m.rime ? 'cold flame' : big ? 'small sun' : 'fireball', spark: big ? 'thunderhead' : 'ball lightning', wind: big ? 'bottled storm' : 'ball of wind', void: '',
  }, many: Record<Base, string> = { rock: hot === 2 ? 'magma shards' : hot ? 'burning shards' : m.glass ? 'obsidian blades' : 'rock shards', water: hot ? 'scalding darts' : 'water darts', ice: 'ice spears', fire: m.rime ? 'cold embers' : 'embers', spark: 'sparks', wind: 'wind blades', void: '' };
  const s = n ? `${n} ${m.base === 'fire' ? '' : cold}${live}${many[m.base]}` : `${big && !['fire', 'spark', 'wind'].includes(m.base) ? 'giant ' : ''}${m.base === 'fire' ? '' : cold}${live}${whole[m.base]}`;
  return s[0]!.toUpperCase() + s.slice(1);
}

/** Everything it does when it lands: each element, and its share of the blow. */
export function elements(m: Matter): [PowerId, number][] {
  const out: [PowerId, number][] = m.base === 'void' ? [] : [[ORIGIN[m.base], m.glass ? 1.3 : 1]];
  if (m.base === 'fire' && m.rime) out.push(['frost', 0.5]); else if (m.rime) out.push(['frost', 0.35]);
  if (m.heat && m.base !== 'fire') out.push(['ember', m.heat === 2 ? 0.55 : 0.35]);
  if (m.charge && m.base !== 'spark') out.push(['bolt', 0.35]);
  if (m.wet) out.push(['surge', 0.2]);
  if (m.gust && m.base !== 'wind') out.push(['gale', 0.2]);
  if (m.light) out.push(['star', 0.2]);
  return out;
}
/** How hard the whole of it strikes. */
export const blow = (m: Matter) => 52 * m.size ** 0.85;
/** How big it looks, in metres from the middle. */
export const girth = (m: Matter) => (m.base === 'void' ? 0.62 : 0.78) * m.size ** 0.85;
/** How quickly it falls. */
export const weight = (m: Matter) => (m.light ? 0 : { rock: 20, water: 17, ice: 18, fire: 6, spark: 0, wind: 0, void: 2 }[m.base]);
/** How much holding it slows you down, 0 to 1. */
export const burden = (m: Matter | null) => (!m || m.light ? 0 : Math.min(0.4, m.size * { rock: 0.13, water: 0.1, ice: 0.11, fire: 0.05, spark: 0.03, wind: 0, void: 0.12 }[m.base]));

/** The changes most worth offering for what is held, best first. */
export function offers(m: Matter): PowerId[] {
  const all: Record<Base, PowerId[]> = { rock: ['ember', 'surge', 'frost', 'bolt', 'star'], water: ['frost', 'ember', 'bolt', 'gale', 'star'], ice: ['bolt', 'ember', 'gale', 'star', 'frost'], fire: ['stone', 'gale', 'frost', 'star', 'ember'], spark: ['surge', 'ember', 'frost', 'stone', 'bolt'], wind: ['ember', 'frost', 'surge', 'bolt', 'stone'], void: ['star', 'ember', 'bolt', 'surge'] };
  const first = all[m.base].filter((id) => !(id === 'bolt' && m.charge && m.base !== 'spark') && !(id === 'star' && m.light) && !(id === 'gale' && m.gust) && !(id === 'frost' && m.base === 'rock' && m.rime));
  return first.slice(0, 4);
}
