/** Round steps for a value axis. The ends are ticks too, so the axis always closes on a number. */
export function valueTicks(low: number, high: number, count = 4): number[] {
  // A step that is too small for a large number would never reach the end of the axis.
  const least = Math.max(Math.abs(low), Math.abs(high)) * 1e-9;
  if (!(high - low > least)) high = low + Math.max(1, least);
  const raw = (high - low) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const part = raw / power;
  // Steps of 0.25 would need two decimal places.
  const step = ([1, 2, power < 1 ? 5 : 2.5, 5].find((size) => part <= size) ?? 10) * power;
  const ticks: number[] = [];
  for (let i = Math.floor(low / step + 1e-9);; i++) {
    // Sums of decimal fractions end in digits such as 0.30000000000000004.
    ticks.push(Number((i * step).toPrecision(12)));
    if (i * step >= high - step * 1e-9) return ticks;
  }
}

/**
 * Eight ticks or fewer inside a range of numbers. None of them is closer to the next one than the
 * rows are, so an axis of steps has its ticks at the ends of steps.
 *
 * @param step The smallest distance between two rows.
 * @param exact Whether the text of a tick says its exact place. Other ticks are left out, because
 * their text would belong to another place.
 */
export function numberTicks(
  from: number,
  to: number,
  step: number,
  exact: (value: number) => boolean,
): number[] {
  // Sums of decimal fractions can lie a little beside their tick.
  const edge = (to - from) * 1e-9;
  for (let count = 8; count; count--) {
    let ticks = valueTicks(from, to, count);
    if (ticks[1] - ticks[0] < step) {
      ticks = ticks.map((_, i) => Number((from + i * step).toPrecision(12)));
    }
    ticks = ticks.filter((value) => value >= from - edge && value <= to + edge);
    if (ticks.every(exact)) return ticks;
  }
  return [];
}

/** Powers of ten that close a logarithmic axis. Equal values still get an axis with two ends. */
export function logTicks(low: number, high: number): number[] {
  const first = Math.floor(Math.log10(low));
  const last = Math.max(first + 1, Math.ceil(Math.log10(high)));
  return Array.from({ length: last - first + 1 }, (_, i) => 10 ** (first + i));
}
