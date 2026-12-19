const three = [[0, 'order'], [420, 'order'], [380, 'order']];
const crash = [[0, 'order'], [520, 'order'], [1900, 'worker']];
export const scenes = [
  ['1-start', 0, [[0, '']]],
  ['2-queued', 0, [...three, [220, '']]],
  ['3-running', 0, [...three, [900, '']]],
  ['4-full-queue', 0, [...Array(13).fill([130, 'order']), [4200, '']]],
  ['5-failed', 1, [[0, 'mail'], ...three, [1260, '']]],
  ['6-retrying', 1, [[0, 'mail'], ...three, [4400, '']]],
  ['7-dead-letter', 1, [[0, 'mail'], ...three, [13400, 'mail'], [2400, '']]],
  ['8-crashed', 2, [...crash, [170, '']]],
  ['9-leased', 2, [...crash, [1500, 'worker'], [1200, '']]],
  ['10-visibility-timeout', 2, [...crash, [900, 'worker'], [6300, '']]],
  ['11-duplicate', 2, [...crash, [900, 'worker'], [14200, '']]],
  ['12-idempotency-key', 3, [[0, 'key'], ...crash, [900, 'worker'], [10900, '']]],
  ['13-lease-renewed', 2, [[0, 'long'], [0, 'order'], [3900, '']]],
  ['14-grace', 2, [...crash, [900, 'worker'], [7900, '']]],
];
