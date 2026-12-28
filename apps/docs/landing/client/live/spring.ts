/** A value that moves to its goal and can go a little further before it rests. */
export class Spring {
  value: number;
  speed = 0;

  constructor(value: number) {
    this.value = value;
  }

  /** Returns how far it still has to go. */
  move(goal: number, stiffness: number, damping: number, seconds: number): number {
    this.speed += ((goal - this.value) * stiffness - this.speed * damping) * seconds;
    this.value += this.speed * seconds;
    return Math.abs(goal - this.value) + Math.abs(this.speed) * .05;
  }

  rest(value: number): void {
    this.value = value;
    this.speed = 0;
  }
}
