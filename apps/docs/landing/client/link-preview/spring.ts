/** A value that follows its goal like a weight on a spring. */
export class Spring {
  now: number;
  goal: number;
  speed = 0;
  readonly #rate: number;
  readonly #damping: number;

  /** With a damping below 1 the value goes a little too far, and comes back. */
  constructor(rate: number, damping = 1) {
    this.now = this.goal = 0;
    this.#rate = rate;
    this.#damping = damping;
  }

  /** Go on for a part of a second. The answer is whether the value has arrived. */
  step(seconds: number): boolean {
    const pull = (this.goal - this.now) * this.#rate ** 2;
    this.speed += (pull - 2 * this.#damping * this.#rate * this.speed) * seconds;
    this.now += this.speed * seconds;
    const rests = Math.abs(this.goal - this.now) < .15 && Math.abs(this.speed) < 3;
    if (rests) this.set(this.goal);
    return rests;
  }

  set(value: number): void {
    this.now = this.goal = value;
    this.speed = 0;
  }
}
