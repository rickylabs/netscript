/** Round steps for a value axis. The ends are ticks too, so the axis always closes on a number. */
export function valueTicks(low: number, high: number, count = 4): number[] {
  if (low > high) [low, high] = [high, low];
  const mag = Math.max(Math.abs(low), Math.abs(high));
  const scale = mag > 1e307 ? 4 : 1;
  const lo = low / scale;
  let hi = high / scale;
  // A step that is too small for a large number would never reach the end of the axis.
  const least = mag / scale * 1e-9;
  if (!(hi - lo > least)) hi = lo + Math.max(1, least);
  const raw = (hi - lo) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const part = raw / power;
  // Steps of 0.25 would need two decimal places.
  const step = ([1, 2, power < 1 ? 5 : 2.5, 5].find((size) => part <= size) ?? 10) * power;
  const ticks: number[] = [];
  if (step > 0 && step < Infinity) {
    for (let i = Math.floor(lo / step + 1e-9); ticks.length < 32; i++) {
      // Sums of decimal fractions end in digits such as 0.30000000000000004.
      const value = Number((i * step).toPrecision(12)) * scale;
      ticks.push(value === Infinity ? high : value === -Infinity ? low : value);
      if (i * step >= hi - step * 1e-9) return ticks;
    }
  }
  return [0, 1];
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
  if (low > high) [low, high] = [high, low];
  if (!(low > 0 && high < Infinity)) return [];
  const first = Math.min(307, Math.max(-323, Math.floor(Math.log10(low))));
  const last = Math.min(308, Math.max(first + 1, Math.ceil(Math.log10(high))));
  const step = Math.ceil((last - first) / 64);
  const ticks: number[] = [];
  for (let i = first; i < last; i += step) ticks.push(10 ** i);
  ticks.push(10 ** last);
  return ticks;
}
