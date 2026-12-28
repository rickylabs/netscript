/** The picture of the system: its bodies with their names, the necks and the arms. */
import { calm, clamp, smooth, svg } from '../motion.ts';
import type { Line } from '../shapes.ts';
import { LINKS, type NodeId, PART_IDS, type PartId, PARTS } from './model.ts';
import { arm, neck } from './shapes.ts';
import type { Simulation, SystemNode } from './simulation.ts';

/** A connection between two processes. */
export interface Link {
  readonly from: SystemNode;
  readonly to: SystemNode;
  readonly wide: number | null;
  readonly narrow: number | null;
  /** The first stage that shows it. */
  readonly stage: number;
  readonly path: SVGPathElement;
  /** How much of its arm has grown. Without a number it was never drawn. */
  on?: number;
  line?: Line;
  length: number;
}

interface Drawn {
  readonly node: SystemNode;
  readonly group: SVGGElement;
  readonly ring: SVGCircleElement;
  readonly body: SVGCircleElement;
  readonly arms: SVGGElement;
  readonly name: HTMLButtonElement;
  /** Space between the body and the arms that reach it. */
  gap: number;
  look?: string;
}

interface Neck {
  readonly a: SystemNode;
  readonly b: SystemNode;
  readonly path: SVGPathElement;
  on?: boolean;
}

type Size = readonly [width: number, height: number];

/** Something outside of the system has a name where its arm leaves the page. */
interface OutsideName {
  readonly wide: Link;
  readonly narrow: Link;
  readonly full: string;
  readonly short: string;
  readonly atEnd: boolean;
  readonly element: HTMLElement;
  way?: number;
  y?: number;
  /** It still moves to its place. */
  late?: boolean;
}

const GAP = 5.5;
const hide = (element: SVGElement, hidden: boolean) => {
  element.style.display = hidden ? 'none' : '';
};
const distance = (a: SystemNode, b: SystemNode) => Math.hypot(a.x - b.x, a.y - b.y);

export class Drawing {
  readonly links: readonly Link[];
  readonly signals: { readonly drops: SVGGElement; readonly cores: SVGGElement };
  /** The script has nothing to draw as long as nothing moves. */
  isStill = false;

  readonly #simulation: Simulation;
  readonly #views: readonly SVGSVGElement[];
  readonly #drawn: Record<PartId, Drawn>;
  readonly #necks: readonly Neck[];
  readonly #names: readonly OutsideName[];
  readonly #spots = new Map<NodeId, string>();
  readonly #still = new Set<SystemNode>();
  readonly #sizes = new Map<string, Size>();
  readonly #pen = document.createElement('canvas').getContext('2d')!;
  #all = true;
  #namesFit = true;

  constructor(host: HTMLElement, simulation: Simulation) {
    this.#simulation = simulation;
    const { nodes } = simulation;
    const back = svg('svg', host, { 'aria-hidden': 'true' });
    const outside = svg('g', back, { class: 'out' });
    const bodies = svg('g', back);
    const necks = svg('g', back, { class: 'own' });
    const infra = svg('g', back);
    const front = svg('svg', host, { 'aria-hidden': 'true', class: 'signals' });
    this.#views = [back, front];
    this.signals = { drops: svg('g', front), cores: svg('g', front, { class: 'cores' }) };

    this.#drawn = Object.fromEntries(PART_IDS.map((id): [PartId, Drawn] => {
      const kind = PARTS[id].infra ? 'infra' : 'own';
      const group = svg('g', PARTS[id].infra ? infra : bodies, { class: kind });
      const name = document.createElement('button');
      name.type = 'button';
      name.textContent = PARTS[id].label;
      name.dataset.id = id;
      name.className = kind;
      host.append(name);
      const ring = svg('circle', group, { class: 'ring' });
      const body = svg('circle', group);
      return [id, { node: nodes[id], group, ring, body, arms: svg('g', group), name, gap: 0 }];
    })) as Record<PartId, Drawn>;

    this.links = LINKS.map(([from, to, wide, narrow]) => ({
      from: nodes[from],
      to: nodes[to],
      wide,
      narrow,
      stage: Math.max(nodes[from].part?.from ?? 0, nodes[to].part?.from ?? 0),
      path: svg('path', nodes[from].part ? this.#drawn[from as PartId].arms : outside),
      length: 1,
    }));

    // Bodies of one process are joined by a neck. A new body leaves through a neck too.
    const pairs: [PartId, PartId][] = [['web', 'svc'], ['web', 'ai'], ['ai', 'svc']];
    for (const id of PART_IDS) if (PARTS[id].parent) pairs.push([PARTS[id].parent, id]);
    this.#necks = pairs.map(([a, b]) => ({ a: nodes[a], b: nodes[b], path: svg('path', necks) }));

    const name = (
      wide: Link,
      narrow: Link,
      full: string,
      short: string,
      atEnd: boolean,
    ): OutsideName => {
      const element = document.createElement('span');
      element.textContent = full;
      host.append(element);
      return { wide, narrow, full, short, atEnd, element };
    };
    const [visitor, second, mail] = [
      this.link('in', 'web'),
      this.link('in2', 'web'),
      this.link('worker', 'mail'),
    ];
    this.#names = [
      name(visitor, second, 'Browsers', 'Browsers', false),
      name(mail, mail, 'Email and other\u00a0APIs', 'Email', true),
    ];
  }

  link(from: NodeId, to: NodeId): Link {
    return this.links.find((link) => link.from.id === from && link.to.id === to)!;
  }

  bend(link: Link): number | null {
    return this.#simulation.isWide ? link.wide : link.narrow;
  }

  nameOf(id: PartId): HTMLButtonElement {
    return this.#drawn[id].name;
  }

  /** The size of the drawing or its font has changed, so everything is drawn again. */
  resize(): void {
    const { width, height, nodes } = this.#simulation;
    for (const view of this.#views) view.setAttribute('viewBox', `0 0 ${width} ${height}`);
    this.#pen.font = '500 100px "Host Grotesk"';
    for (const id of PART_IDS) {
      const { label } = PARTS[id];
      nodes[id].nameWidth = this.#pen.measureText(label).width / 100 - .025 * label.length;
    }
    this.#sizes.clear();
    this.#namesFit = this.#simulation.namesFit;
    this.#all = true;
  }

  /** Show which part the visitor has pressed. */
  light(pressed?: PartId): void {
    for (const id of PART_IDS) this.#drawn[id].group.classList.toggle('lit', id === pressed);
  }

  /** Draw what has moved. At rest these are the arms that carry a signal. */
  draw(dt = 0): void {
    this.#measure();
    this.#drawNecks();
    for (const id of PART_IDS) this.#drawBody(this.#drawn[id]);
    const armsMoved = this.#drawArms(dt);
    if (armsMoved || this.#names.some((name) => name.late)) {
      for (const name of this.#names) this.#drawName(name);
    }
    this.#all = false;
    this.isStill = this.#still.size >= Object.keys(this.#simulation.nodes).length &&
      !this.#names.some((name) => name.late);
  }

  /** Which bodies stand still, and how much space each of them keeps around itself. */
  #measure(): void {
    const { unit, parts, nodes } = this.#simulation;
    for (const node of parts) {
      const parent = this.#simulation.parentOf(node);
      this.#drawn[node.id as PartId].gap = GAP * unit;
      node.away = parent
        ? clamp(distance(node, parent) / ((parent.r + node.r) * .98))
        : node.part?.infra
        ? node.on
        : 1;
    }
    this.#still.clear();
    for (const node of Object.values(nodes)) {
      const { x, y, r, on } = node;
      const spot = [x.toFixed(1), y.toFixed(1), r.toFixed(1), (on * 50).toFixed()].join(' ');
      if (this.#spots.get(node.id) === spot && !this.#all) this.#still.add(node);
      this.#spots.set(node.id, spot);
    }
    // A new body has no border until it stands clear of the others.
    for (const node of parts) {
      if (node.part?.infra || node.on < .02 || node.grown === 1) continue;
      for (const other of parts) {
        if (other === node || other.part?.infra || other.on < .02) continue;
        const sum = node.r + other.r;
        this.#limitGap(node, other, (distance(node, other) - sum * 1.04) / (sum * .16));
      }
    }
  }

  #limitGap(a: SystemNode, b: SystemNode, share: number): void {
    const gap = GAP * this.#simulation.unit * clamp(share);
    for (const { id } of [a, b]) {
      const drawn = this.#drawn[id as PartId];
      drawn.gap = Math.min(drawn.gap, gap);
    }
  }

  #drawNecks(): void {
    const { time, held, unit } = this.#simulation;
    for (const joint of this.#necks) {
      const { b } = joint;
      const a = this.#simulation.parentOf(b) ?? joint.a;
      const length = distance(a, b);
      const sum = a.r + b.r;
      const close = a.on > .1 && b.on > .1 && length < sum * 1.3 &&
        length > Math.abs(a.r - b.r) * 1.02;
      const speed = Math.hypot(a.vx, a.vy) + Math.hypot(b.vx, b.vy);
      const on = close &&
        (b.id === 'ai' || time < 1 || b.grown < 1 || held !== null || speed > 6);
      if (on !== joint.on || this.#all) hide(joint.path, !on);
      if (on && !(this.#still.has(a) && this.#still.has(b) && joint.on)) {
        joint.path.setAttribute('d', neck(a, b, unit));
      }
      joint.on = on;
      if (on) this.#limitGap(a, b, (length - sum * 1.12) / (sum * .18));
    }
  }

  #drawBody(drawn: Drawn): void {
    const { node, name, ring, body, group, gap } = drawn;
    const still = this.#still.has(node);
    const r = node.r * (1 + node.beat * .05);
    const look = `${r.toFixed(1)} ${gap.toFixed(1)} ${node.grown === 1}`;
    if (still && drawn.look === look) return;
    drawn.look = look;

    const on = node.on > .02;
    hide(group, !on);
    if (!on) {
      name.hidden = true;
      return;
    }
    for (const circle of [ring, body]) {
      circle.setAttribute('cx', node.x.toFixed(1));
      circle.setAttribute('cy', node.y.toFixed(1));
    }
    body.setAttribute('r', r.toFixed(1));
    ring.setAttribute('r', (r + gap).toFixed(1));
    hide(ring, gap <= .4);

    if (still && name.style.opacity === '1') return;
    const opacity = Math.min(clamp(node.away * 7 - 6), clamp(node.grown * 4 - 2.4));
    name.hidden = opacity < .02 || (node.part?.copyOf !== undefined && !this.#namesFit);
    const size = `${(node.r * 2).toFixed(1)}px`;
    const [x, y] = [node.x - node.r, node.y - node.r];
    Object.assign(name.style, {
      width: size,
      height: size,
      transform: `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`,
      fontSize: `${this.#nameSize(node).toFixed(1)}px`,
      opacity: `${+opacity.toFixed(2)}`,
    });
  }

  #nameSize({ r, nameWidth }: SystemNode): number {
    const room = (r * 2 - 17 * this.#simulation.unit - 3) / nameWidth;
    return clamp(room, 12, Math.min(30, Math.max(12, r * .44)));
  }

  /** An arm grows when its two bodies stand on their own, and it goes back before they join. */
  #isOpen(link: Link): boolean {
    const { from, to } = link;
    return this.bend(link) !== null && this.#simulation.stage > link.stage - .5 &&
      Math.min(from.on, to.on, from.away, to.away) > .93;
  }

  #drawArms(dt: number): boolean {
    const { unit, isWide } = this.#simulation;
    let moved = false;
    for (const link of this.links) {
      const { from, to, path } = link;
      const open = this.#isOpen(link);
      const on = dt ? clamp((link.on ?? 0) + (open ? dt * 2.2 : dt * -7)) : +open;
      if (this.#still.has(from) && this.#still.has(to) && link.on === on) continue;
      link.on = on;
      moved = true;
      hide(path, !on);
      if (!on) continue;
      const { path: d, line, length } = arm(from, to, {
        bend: this.bend(link) ?? 0,
        grown: smooth(on),
        half: (!from.part ? 2.6 : isWide ? 3.8 : 3.3) * unit,
        unit,
      });
      link.line = line;
      link.length = length;
      path.setAttribute('d', d);
    }
    return moved;
  }

  /**
   * On a wide field the name stands over the arm or under it, and a long name gets short when there
   * is no room. On a narrow one it goes down a little further.
   */
  #drawName(name: OutsideName): void {
    const { width, isWide, time, stage } = this.#simulation;
    const { element, atEnd } = name;
    const link = isWide ? name.wide : name.narrow;
    const { line } = link;
    element.hidden = !link.on || !line;
    if (element.hidden || !line) return;

    // Where the arm crosses the edge of the page.
    const isOutside = (t: number) => atEnd ? line(t)[0] > width : line(t)[0] < 0;
    let t = atEnd ? 1 : 0;
    for (let i = 0; i < 60 && isOutside(t); i++) t += atEnd ? -.016 : .016;
    const edge = line(t)[1];

    const over = (height: number) => edge - height - 10;
    const under = () => edge + 9;
    const ways: [text: string, y: (height: number) => number][] = isWide
      ? [[name.full, over], [name.full, under], [name.short, over], [name.short, under]]
      : [0, 10, 20].map((more) => [name.short, () => under() + more]);
    const isFree = ([text, place]: (typeof ways)[number]) => {
      const [w, h] = this.#sizeOf(element, text);
      const [x, y] = [atEnd ? width - w : 0, place(h)];
      return !this.#simulation.parts.some((node) =>
        node.on > .1 &&
        Math.hypot(node.x - clamp(node.x, x, x + w), node.y - clamp(node.y, y, y + h)) <
          node.r + (isWide ? 8 : 5)
      );
    };

    // The place stays as long as it is free.
    const old = name.way !== undefined && name.way < ways.length ? name.way : undefined;
    const kept = time !== stage && old !== undefined && isFree(ways[old]);
    const found = kept ? old : ways.findIndex(isFree);
    if (found >= 0) name.way = found;
    const way = ways[found >= 0 ? found : old ?? ways.length - 1];
    const [w, h] = this.#sizeOf(element, way[0]);
    if (element.textContent !== way[0]) element.textContent = way[0];
    const goal = way[1](h);
    const jump = calm.matches || this.#all || +element.style.opacity < .1 || name.y === undefined;
    name.y = jump ? goal : name.y! + (goal - name.y!) * .16;
    name.late = Math.abs(name.y - goal) > .3;
    element.style.transform = `translate(${(atEnd ? width - w : 0).toFixed(1)}px,${
      name.y.toFixed(1)
    }px)`;
    element.style.opacity = found >= 0 ? '1' : '0';
  }

  /** A text is measured once, because each time takes a layout of the page. */
  #sizeOf(element: HTMLElement, text: string): Size {
    let size = this.#sizes.get(text);
    if (!size) {
      element.textContent = text;
      size = [element.offsetWidth, element.offsetHeight];
      this.#sizes.set(text, size);
    }
    return size;
  }
}
