/**
 * Where every body of the system stands. The scale moves the time from stage 0 to stage 3, each
 * body has a place for that time, and a spring takes it there.
 */
import { clamp, smooth } from '../motion.ts';
import {
  type Field,
  NARROW,
  NARROW_PARENT,
  type NodeId,
  OUTSIDE,
  type OutsideId,
  type Part,
  PART_IDS,
  type PartId,
  PARTS,
  TURNS,
  WIDE,
} from './model.ts';

/** A place with a size. `on` is how much of the body is there, `grown` how far it has divided. */
interface Goal {
  x: number;
  y: number;
  r: number;
  on: number;
  grown: number;
}

export interface SystemNode extends Goal {
  readonly id: NodeId;
  /** Something outside of the system has no part. */
  readonly part?: Part;
  goal: Goal;
  /** Speed of the spring. */
  vx: number;
  vy: number;
  /** How far the visitor has drawn it from its place. */
  pullX: number;
  pullY: number;
  /** A signal has just arrived. */
  beat: number;
  /** Free from the body it came from: 1 stands on its own. */
  away: number;
  /** Width of the name at a font size of 1. */
  nameWidth: number;
}

const FIRST: readonly PartId[] = ['web', 'svc', 'pg', 'worker'];
/** A body follows the one it divides from, so that one moves first. */
const ORDER: readonly NodeId[] = [
  ...FIRST,
  ...PART_IDS.filter((id) => !FIRST.includes(id)),
  ...OUTSIDE,
];

const NOWHERE: Goal = { x: 0, y: 0, r: 0, on: 0, grown: 1 };

export function mix(from: number, to: number, share: number): number {
  return from + (to - from) * share;
}

export class Simulation {
  readonly nodes: Record<NodeId, SystemNode>;
  readonly parts: readonly SystemNode[];
  /** The stage that is drawn, with everything between two stages, and the stage to go to. */
  time = 0;
  stage = 0;
  held: SystemNode | null = null;

  width = 0;
  height = 0;
  /** Size of the drawing. Every distance follows it. */
  unit = 1;
  isWide = true;
  /** The space between the drawing and the edge of the page. */
  #margin = 0;
  #field: Field = WIDE;
  #scaleX = 1;
  #scaleY = 1;

  constructor() {
    const create = (id: NodeId): [NodeId, SystemNode] => [id, {
      ...NOWHERE,
      id,
      part: PARTS[id as PartId],
      on: PARTS[id as PartId] ? 0 : 1,
      goal: NOWHERE,
      vx: 0,
      vy: 0,
      pullX: 0,
      pullY: 0,
      beat: 0,
      away: 1,
      nameWidth: 0,
    }];
    this.nodes = Object.fromEntries([...PART_IDS, ...OUTSIDE].map(create)) as Record<
      NodeId,
      SystemNode
    >;
    this.parts = PART_IDS.map((id) => this.nodes[id]);
  }

  resize(width: number, height: number, margin: number): void {
    this.width = width;
    this.height = height;
    this.#margin = margin;
    this.isWide = width >= 860 && width > height * 1.9;
    this.#field = this.isWide ? WIDE : NARROW;
    const x = this.#scaleX = width / this.#field.width;
    const y = this.#scaleY = height / this.#field.height;
    this.unit = this.isWide
      ? Math.min(y * 1.08, Math.max(x, .74))
      : Math.min(x, Math.sqrt(x * y), y * 1.12);
  }

  parentOf({ id, part }: SystemNode): SystemNode | null {
    if (!part?.parent) return null;
    return this.nodes[(!this.isWide && NARROW_PARENT[id as PartId]) || part.parent];
  }

  /** The place of a part in a stage. A body is never smaller than its name. */
  place(id: PartId, stage: number): readonly [x: number, y: number, r: number] | null {
    const spot = this.#field.parts[id][stage];
    if (!spot) return null;
    const name = this.nodes[id].nameWidth * 6;
    const least = !PARTS[id].copyOf ? name + 9 : this.isWide ? name + 5 : 0;
    return [spot[0] * this.#scaleX, spot[1] * this.#scaleY, Math.max(spot[2] * this.unit, least)];
  }

  /** The names of the copies are there when each of them has room. */
  get namesFit(): boolean {
    return PART_IDS.every((id) => {
      const place = PARTS[id].copyOf && this.place(id, 3);
      return !place || this.nodes[id].nameWidth * 12 <= place[2] * 2 - 9;
    });
  }

  /** Move everything. Without a step each body goes to its place at once. */
  settle(dt: number): void {
    for (const id of ORDER) {
      const node = this.nodes[id];
      const goal = node.goal = this.#join(node, this.#aim(node));
      const { r } = goal;
      const x = node.pullX ? clamp(goal.x + node.pullX, r, this.width - r) : goal.x;
      const y = node.pullY ? clamp(goal.y + node.pullY, r, this.height - r) : goal.y;
      if (dt && node.on) {
        node.vx += ((x - node.x) * 190 - node.vx * 25) * dt;
        node.vy += ((y - node.y) * 190 - node.vy * 25) * dt;
        node.x += node.vx * dt;
        node.y += node.vy * dt;
      } else {
        node.x = x;
        node.y = y;
        node.vx = node.vy = 0;
      }
      node.r = r;
      node.on = goal.on;
      node.grown = goal.grown;
      if (node.beat) node.beat = Math.max(0, node.beat - (dt || 1) * 3.4);
      if (node !== this.held && (node.pullX || node.pullY)) {
        const rest = Math.max(0, 1 - 9 * (dt || 1));
        node.pullX *= rest;
        node.pullY *= rest;
        if (Math.hypot(node.pullX, node.pullY) < .3) node.pullX = node.pullY = 0;
      }
    }
  }

  /** The place of a body at the current time. */
  #aim(node: SystemNode): Goal {
    if (!node.part) return this.#aimOutside(node.id as OutsideId);
    const id = node.id as PartId;
    const stage = Math.min(2, Math.floor(this.time));
    const turn = stage === 1 && TURNS[id];
    const share = turn
      ? clamp((this.time - stage - turn[0]) / (turn[1] - turn[0]))
      : this.time - stage;
    const from = this.place(id, stage);
    const to = this.place(id, stage + 1);
    if (!to) return NOWHERE;

    const eased = smooth(share);
    // The database goes down and the worker goes up, so they pass each other with room.
    const detour = this.isWide ? 4 * eased * (1 - eased) * this.#scaleY : 0;
    if (from) {
      return {
        x: mix(from[0], to[0], eased),
        y: mix(from[1], to[1], eased) + (id === 'pg' && stage === 1 ? detour * 26 : 0),
        r: mix(from[2], to[2], eased),
        on: 1,
        grown: 1,
      };
    }
    const parent = this.parentOf(node)?.goal;
    if (!parent) return { x: to[0], y: to[1], r: to[2] * eased, on: eased, grown: 1 };
    return {
      x: mix(parent.x, to[0], eased),
      y: mix(parent.y, to[1], eased) - (id === 'worker' ? detour * 58 : 0),
      r: Math.min(to[2], mix(parent.r * .72, to[2], smooth(clamp(share * 1.5)))),
      on: clamp(share * 6),
      grown: eased,
    };
  }

  #aimOutside(id: OutsideId): Goal {
    const [x, y] = this.#field.outside[id];
    const margin = id === 'hook' ? 0 : id === 'mail' ? this.#margin : -this.#margin;
    return { x: x * this.#scaleX + margin, y: y * this.#scaleY, r: 0, on: 1, grown: 1 };
  }

  /**
   * The parts of one process stay joined on every shape of screen: the agents always, the services
   * in the first stage.
   */
  #join({ id }: SystemNode, goal: Goal): Goal {
    const share = id === 'ai' ? 1 : id === 'svc' ? clamp(1 - this.time * 2) : 0;
    if (!share) return goal;
    const web = this.nodes.web.goal;
    const [dx, dy] = [goal.x - web.x, goal.y - web.y];
    const distance = Math.hypot(dx, dy) || 1;
    const sum = goal.r + web.r;
    const joined = clamp(distance, sum * .99, sum * (id === 'ai' ? 1.12 : 1.02));
    const scale = mix(1, joined / distance, share);
    return { ...goal, x: web.x + dx * scale, y: web.y + dy * scale };
  }
}
