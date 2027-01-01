import type { PowerId } from '../core/input';
import { rng } from '../core/math';

/** Gifts chosen as you grow. Each changes how something behaves. */
export interface Boon { id: string; name: string; text: string; kind: PowerId | 'body' }
export const BOONS = [
  { id: 'tides', name: 'Twin Tides', text: 'Breakwater strikes a second time.', kind: 'surge' },
  { id: 'tailwind', name: 'Tailwind', text: 'Run, skim and glide a sixth faster.', kind: 'gale' },
  { id: 'brittle', name: 'Brittle', text: 'Shattered foes throw ice at those around them.', kind: 'frost' },
  { id: 'longchain', name: 'Long Chain', text: 'Chain lightning leaps to five foes, not three.', kind: 'bolt' },
  { id: 'cinders', name: 'Dying Embers', text: 'Foes that fall while burning burst into flame.', kind: 'ember' },
  { id: 'starfall', name: 'Starfall', text: 'Falling stars come twice.', kind: 'star' },
  { id: 'aftershock', name: 'Aftershock', text: 'Groundswell heaves a second time.', kind: 'stone' },
  { id: 'hands', name: 'Quick Hands', text: 'Bursts are ready a third sooner.', kind: 'body' },
  { id: 'breath', name: 'Deep Breath', text: 'Great powers are ready a third sooner.', kind: 'body' },
  { id: 'grasp', name: 'Long Grasp', text: 'Hold the world for half as long again.', kind: 'body' },
  { id: 'heart', name: 'Stout Heart', text: 'One more heart.', kind: 'body' },
  { id: 'ghost', name: 'Ghost Step', text: 'Your dodge strikes whoever you pass, with the element in hand.', kind: 'body' },
  { id: 'moment', name: 'Long Moment', text: 'Perfect dodges slow time for twice as long, and you hit half as hard again in it.', kind: 'body' },
  { id: 'mending', name: 'Gloom Eater', text: 'Every foe that falls leaves you a light to heal with.', kind: 'body' },
  { id: 'lodestone', name: 'Lodestone', text: 'Shards fly to you, and show on the map.', kind: 'body' },
  { id: 'wind', name: 'Second Wind', text: 'Once in each fight, a last blow leaves you standing.', kind: 'body' },
] as const satisfies readonly Boon[];
export type BoonId = (typeof BOONS)[number]['id'];

/** Three to choose from. The same seed and the same gifts give the same three, so that closing the game does not deal again. */
export function offer(seed: number, held: ReadonlySet<BoonId>): Boon[] {
  const r = rng(seed * 31 + held.size * 977 + 5), left = (BOONS as readonly Boon[]).filter((b) => !held.has(b.id as BoonId)).map((b) => ({ b, k: r() })).sort((a, b) => a.k - b.k).map((x) => x.b);
  // At least one that belongs to an element, where any are left.
  const three = left.slice(0, 3), spare = left.slice(3).find((b) => b.kind !== 'body');
  if (spare && three.length === 3 && three.every((b) => b.kind === 'body')) three[2] = spare;
  return three;
}
