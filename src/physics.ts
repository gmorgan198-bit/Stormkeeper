import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';

export const STEP = 1 / 60;
const MAX_STEPS = 3;

const member = { terrain: 1, solid: 2, player: 4, prop: 8, debris: 16 } as const;
export type Layer = keyof typeof member;
const filters: Record<Layer, number> = {
  terrain: member.player | member.prop | member.debris,
  solid: member.player | member.prop | member.debris,
  player: member.terrain | member.solid | member.prop,
  prop: 31,
  debris: member.terrain | member.solid | member.prop,
};
export const groups = (layer: Layer) => ((member[layer] << 16) | filters[layer]) >>> 0;
export const rayGroups = (...layers: Layer[]) =>
  ((0xffff << 16) | layers.reduce((m, l) => m | member[l], 0)) >>> 0;

/** A dynamic body with display interpolation and optional buoyancy. */
export interface Actor {
  body: RAPIER.RigidBody;
  position: Vector3;
  rotation: Quaternion;
  /** Local points where buoyancy is sampled, empty for bodies that sink. */
  floats: Vector3[];
  /** Upward acceleration factor when fully submerged; 1 is neutral. */
  buoyancy: number;
  /** Height over which a float point goes from dry to fully submerged. */
  draft: number;
  wet: number;
  prevP: Vector3; prevQ: Quaternion; curP: Vector3; curQ: Quaternion;
}

export class Physics {
  world!: RAPIER.World;
  actors: Actor[] = [];
  /** Runs before each fixed step. */
  onStep: ((dt: number) => void)[] = [];
  /** Simulation clock, seconds. */
  time = 0;
  alpha = 0;
  events!: RAPIER.EventQueue;
  private accumulator = 0;

  static async create() {
    await RAPIER.init();
    const p = new Physics();
    p.world = new RAPIER.World({ x: 0, y: -18, z: 0 });
    p.world.timestep = STEP;
    p.events = new RAPIER.EventQueue(true);
    return p;
  }

  fixed(desc: RAPIER.ColliderDesc, layer: Layer = 'solid', friction = 0.8) {
    return this.world.createCollider(desc.setCollisionGroups(groups(layer)).setFriction(friction));
  }

  addActor(body: RAPIER.RigidBody, opts: Partial<Pick<Actor, 'floats' | 'buoyancy' | 'draft'>> = {}): Actor {
    const t = body.translation(), r = body.rotation();
    const p = new Vector3(t.x, t.y, t.z), q = new Quaternion(r.x, r.y, r.z, r.w);
    const actor: Actor = {
      body, floats: [], buoyancy: 2, draft: 0.6, wet: 0, ...opts,
      position: p, rotation: q, prevP: p.clone(), prevQ: q.clone(), curP: p.clone(), curQ: q.clone(),
    };
    this.actors.push(actor);
    return actor;
  }

  removeActor(actor: Actor) {
    const i = this.actors.indexOf(actor);
    if (i < 0) return;
    this.actors.splice(i, 1);
    this.world.removeRigidBody(actor.body);
  }

  /** Moves an actor without smearing it across the jump. */
  teleport(actor: Actor, p: Vector3) {
    actor.body.setTranslation(p, true);
    actor.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    actor.prevP.copy(p); actor.curP.copy(p); actor.position.copy(p);
  }

  update(frameDt: number) {
    this.accumulator = Math.min(this.accumulator + frameDt, STEP * MAX_STEPS);
    while (this.accumulator >= STEP) {
      this.accumulator -= STEP;
      this.time += STEP;
      for (const f of this.onStep) f(STEP);
      for (const a of this.actors) { a.prevP.copy(a.curP); a.prevQ.copy(a.curQ); }
      this.world.step(this.events);
      for (const a of this.actors) {
        if (a.body.isSleeping()) continue;
        const t = a.body.translation(), r = a.body.rotation();
        a.curP.set(t.x, t.y, t.z); a.curQ.set(r.x, r.y, r.z, r.w);
      }
    }
    this.alpha = this.accumulator / STEP;
    for (const a of this.actors) {
      a.position.lerpVectors(a.prevP, a.curP, this.alpha);
      a.rotation.slerpQuaternions(a.prevQ, a.curQ, this.alpha);
    }
  }

  /** Clock for drawing: one step behind, blended, matching the interpolated bodies. */
  get displayTime() { return this.time - STEP + this.alpha * STEP; }

  ray(from: Vector3, dir: Vector3, max: number, ...layers: Layer[]) {
    const hit = this.world.castRay(new RAPIER.Ray(from, dir), max, true, undefined, rayGroups(...layers));
    return hit ? hit.timeOfImpact : null;
  }
}

export { RAPIER };
