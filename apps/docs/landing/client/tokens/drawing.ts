/** Keeps the river at the width of its field, and lets a drop run when the source changes. */
import { calm, clamp, easeOut, smooth } from '../motion.ts';
import { drawRiver } from './river.ts';

const CHANGE_MS = 420;
const WAY_MS = 1900;
const NARROW = '(max-width: 1099px)';

export class RiverDrawing {
  readonly #field: HTMLElement;
  readonly #svg: SVGSVGElement;
  readonly #targets: number;
  readonly #narrow = matchMedia(NARROW);
  #from: readonly number[];
  #weights: readonly number[];
  #current: number;
  #frame = 0;

  constructor(field: HTMLElement, sources: number, targets: number, current: number) {
    this.#field = field;
    this.#svg = field.querySelector('svg')!;
    this.#targets = targets;
    this.#current = current;
    this.#from = this.#weights = Array.from({ length: sources }, (_, i) => Number(i === current));
    new ResizeObserver(() => this.#frame || this.#draw()).observe(field);
  }

  /** The values of this source run into the files. */
  run(current: number = this.#current): void {
    cancelAnimationFrame(this.#frame);
    this.#from = this.#weights;
    this.#current = current;
    if (calm.matches) {
      this.#frame = 0;
      this.#mix(1);
      return this.#draw();
    }
    const start = performance.now();
    const step = (time: number) => {
      const passed = Math.max(0, time - start);
      this.#mix(easeOut(clamp(passed / CHANGE_MS)));
      const way = clamp(passed / WAY_MS);
      this.#frame = way < 1 ? requestAnimationFrame(step) : 0;
      this.#draw(way * .4 + smooth(way) * .6);
    };
    this.#frame = requestAnimationFrame(step);
  }

  #mix(change: number): void {
    this.#weights = this.#from.map((from, index) =>
      from + (Number(index === this.#current) - from) * change
    );
  }

  #draw(way = 0): void {
    const width = this.#field.clientWidth;
    if (!width) return;
    const { height, body } = drawRiver({
      width,
      narrow: this.#narrow.matches,
      targets: this.#targets,
      weights: this.#weights,
      way,
    });
    this.#svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    this.#svg.style.height = `${height}px`;
    this.#svg.innerHTML = body;
  }
}
