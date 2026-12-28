/** The signals that run through the system. Each one is a drop, and its arm is thicker there. */
import { clamp, svg } from '../motion.ts';
import type { Drawing, Link } from './drawing.ts';
import {
  type NodeId,
  PART_IDS,
  type PartId,
  PARTS,
  type RouteName,
  ROUTES,
  STILL,
} from './model.ts';
import type { Simulation } from './simulation.ts';

interface Drop {
  readonly body: SVGPathElement;
  readonly core: SVGCircleElement;
}

type Leg = readonly [link: Link, forward: boolean];

interface Signal {
  readonly legs: readonly Leg[];
  leg: number;
  /** How far it is on this leg, from 0 to 1. */
  at: number;
  /** The visitor sent it, so it is larger and faster. */
  readonly own: boolean;
  /** It makes room for the signal of the visitor: from 1 to 0. */
  fading?: number;
  drop: Drop;
}

const DROP = 'M-27 0C-14 -3.4 -11 -9 0 -9C11 -9 14 -3.4 27 0C14 3.4 11 9 0 9C-11 9 -14 3.4 -27 0Z';
const any = <Item>(list: readonly Item[]): Item => list[Math.random() * list.length | 0];

export class Signals {
  readonly #simulation: Simulation;
  readonly #drawing: Drawing;
  readonly #running: Signal[] = [];
  readonly #resting: Drop[] = [];

  constructor(simulation: Simulation, drawing: Drawing) {
    this.#simulation = simulation;
    this.#drawing = drawing;
  }

  get isEmpty(): boolean {
    return this.#running.length === 0;
  }

  /**
   * Send a signal along a route. It stays with the copies it picked, so it takes a route only when
   * every arm of that route is there.
   */
  send(name: RouteName, own = false): boolean {
    for (let left = 12; left--;) {
      const legs = this.#legs(name, left > 0);
      if (!legs) continue;
      this.#running.push({ legs, leg: 0, at: 0, own, drop: this.#drop(legs[0][0]) });
      return true;
    }
    return false;
  }

  /** The other signals make room. */
  fade(): void {
    for (const signal of this.#running) signal.fading = 1;
  }

  move(dt: number): void {
    const { unit } = this.#simulation;
    const pace = Math.max(unit, .62);
    for (let i = this.#running.length; i--;) {
      const signal = this.#running[i];
      const [link, forward] = signal.legs[signal.leg];
      if (signal.fading) signal.fading -= dt * 5;
      if ((link.on ?? 0) < .9 || (signal.fading ?? 1) <= 0) {
        this.#remove(signal.drop);
        this.#running.splice(i, 1);
        continue;
      }
      const start = link.from.r * .92;
      const span = Math.max(12, link.length - start - this.#stop(link));
      signal.at += dt * (signal.own ? 330 : 250) * pace / (signal.own ? Math.max(span, 150) : span);
      if (signal.at >= 1) {
        const target = forward ? link.to : link.from;
        if (target.part) target.beat = signal.own ? 1 : .55;
        this.#remove(signal.drop);
        signal.at = -.12;
        if (++signal.leg < signal.legs.length) signal.drop = this.#drop(signal.legs[signal.leg][0]);
        else this.#running.splice(i, 1);
        continue;
      }
      const at = clamp(signal.at);
      const size = (signal.own ? 1.35 : 1) * Math.max(signal.fading ?? 1, .01) *
        Math.min(1, at * 7 + .01, (1 - at) * 7 + .01);
      this.#place(signal.drop, link, (start + span * (forward ? at : 1 - at)) / link.length, size);
    }
  }

  /** Without motion the signals stand still on their way. */
  rest(show: boolean): void {
    for (const drop of this.#resting.splice(0)) this.#remove(drop);
    if (!show) return;
    const { time, isWide } = this.#simulation;
    const links = STILL[Math.round(time)]
      .map((key) => this.#drawing.link(...key.split('>') as [NodeId, NodeId]))
      .filter((link) => link.on === 1 && (link.to.part || isWide));
    for (const [index, link] of links.entries()) {
      const span = link.length - link.from.r - this.#stop(link);
      const share = !link.from.part ? .8 : !link.to.part ? .36 : [.62, .7, .56][index % 3];
      const drop = this.#drop(link);
      this.#place(drop, link, (link.from.r + span * share) / link.length, 1);
      this.#resting.push(drop);
    }
  }

  /** The connections of a route, each with one of the copies that are there. */
  #legs(name: RouteName, withCopies: boolean): Leg[] | null {
    const { nodes } = this.#simulation;
    const picked = new Map<NodeId, NodeId>();
    const pick = (id: NodeId): NodeId => {
      let copy = picked.get(id);
      if (!copy) {
        const copies = PART_IDS.filter((part) =>
          PARTS[part].copyOf === id && nodes[part].on > .9 && nodes[part].away > .9
        );
        copy = withCopies ? any([id, ...copies]) : id;
        picked.set(id, copy);
      }
      return copy;
    };
    const legs: Leg[] = [];
    for (const step of ROUTES[name]) {
      const forward = step.includes('>');
      const [from, to] = step.split(forward ? '>' : '<') as [NodeId, NodeId];
      const [a, b] = [pick(from), pick(to)];
      const link = this.#drawing.links.find((item) => item.from.id === a && item.to.id === b);
      if (link && this.#drawing.bend(link) === null) continue;
      if (link?.on !== 1) return null;
      legs.push([link, forward]);
    }
    return legs;
  }

  /** The space at the end of an arm that a signal leaves free. */
  #stop({ to }: Link): number {
    return to.r + (to.part ? 15 * this.#simulation.unit : 0);
  }

  #drop({ from }: Link): Drop {
    const { drops, cores } = this.#drawing.signals;
    const kind = !from.part ? 'out' : from.part.infra ? 'infra' : 'own';
    return {
      body: svg('path', drops, { class: kind, transform: 'scale(0)', d: DROP }),
      core: svg('circle', cores, { r: 5.6, transform: 'scale(0)' }),
    };
  }

  #remove({ body, core }: Drop): void {
    body.remove();
    core.remove();
  }

  #place({ body, core }: Drop, link: Link, at: number, size: number): void {
    if (!link.line) return;
    const { unit } = this.#simulation;
    const [x, y, dx, dy] = link.line(at);
    const scale = size * Math.max(unit, .72);
    const place = `translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${
      (this.#isBehind(x, y, link) ? 0 : scale).toFixed(2)
    })`;
    const room = link.to.part
      ? clamp((link.length * (1 - at) - link.to.r - 6 * unit) / (27 * scale), .36)
      : 1;
    const angle = (Math.atan2(dy, dx) * 180 / Math.PI).toFixed(1);
    body.setAttribute('transform', `${place} rotate(${angle}) scale(${room.toFixed(2)} 1)`);
    core.setAttribute('transform', place);
  }

  /** Where an arm passes behind another body, its signal is hidden too. */
  #isBehind(x: number, y: number, { from, to }: Link): boolean {
    return this.#simulation.parts.some((node) =>
      node !== from && node !== to && node.on > .5 &&
      Math.hypot(x - node.x, y - node.y) < node.r + 3
    );
  }
}

/** The route that shows what a part does. A copy does the same as the part it was copied from. */
export function originalOf(id: PartId): PartId {
  return PARTS[id].copyOf ?? id;
}
