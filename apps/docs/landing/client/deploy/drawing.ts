/** Keeps the figure of the machines at the width of its field, and moves it to another target. */
import type { Machine } from '../../data/deploy.ts';
import { calm, clamp, easeOut } from '../motion.ts';
import { drawMachines, gapsOf } from './machines.ts';

const DURATION_MS = 760;

export class MachineDrawing {
  readonly #field: HTMLElement;
  readonly #svg: SVGSVGElement;
  #machines: readonly Machine[];
  #before: readonly Machine[] = [];
  /** How far apart the neighbours are now, from 0 to 1, where they started, and where they go. */
  #apart: readonly number[];
  #from: readonly number[];
  #to: readonly number[];
  #frame = 0;

  constructor(field: HTMLElement, machines: readonly Machine[]) {
    this.#field = field;
    this.#svg = field.querySelector('svg')!;
    this.#machines = machines;
    this.#apart = this.#from = this.#to = gapsOf(machines);
    let width = 0;
    new ResizeObserver(() => {
      if (field.clientWidth === width) return;
      width = field.clientWidth;
      this.#draw(1);
    }).observe(field);
  }

  show(machines: readonly Machine[]): void {
    if (`${machines}` === `${this.#machines}`) return;
    cancelAnimationFrame(this.#frame);
    this.#before = this.#machines;
    this.#machines = machines;
    this.#from = this.#apart;
    this.#to = gapsOf(machines);
    if (calm.matches) return this.#draw(1);
    const start = performance.now();
    const step = (time: number) => {
      const share = clamp((time - start) / DURATION_MS);
      this.#draw(easeOut(share));
      if (share < 1) this.#frame = requestAnimationFrame(step);
    };
    this.#frame = requestAnimationFrame(step);
  }

  #draw(change: number): void {
    const width = this.#field.clientWidth;
    if (!width) return;
    this.#apart = this.#from.map((from, index) => from + (this.#to[index] - from) * change);
    const { height, body } = drawMachines({
      width,
      machines: this.#machines,
      apart: this.#apart,
      before: this.#before,
      change,
    });
    this.#svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    this.#svg.style.height = `${height}px`;
    this.#svg.innerHTML = body;
  }
}
