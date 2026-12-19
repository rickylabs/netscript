const sell = (n, gap = 420) =>
  Array.from({ length: n }, (_, i) => [gap, 's' + [0, 1, 0, 2, 1, 0][i % 6]]);
const cut = [...sell(2), [2000, 'line'], ...sell(4, 500)];
export const scenes = [
  ['1-start', 0, [[0, '']]],
  ['2-publishing', 0, [[0, 's0'], [700, 's1'], [420, '']]],
  ['3-live', 0, [...sell(3), [2200, '']]],
  ['4-lost-in-transit', 1, [[0, 's0'], [800, 'line'], [190, '']]],
  ['5-offline', 1, [...cut, [1500, '']]],
  ['6-catching-up', 2, [...cut, [1200, 'line'], [2350, '']]],
  ['7-up-to-date', 2, [...cut, [1200, 'line'], [7000, '']]],
  ['8-reloading', 3, [...cut, [1200, 'line'], [7000, 'reload'], [1400, '']]],
  ['9-long-stream', 3, [...sell(16, 260), [3000, 'line'], ...sell(7, 300), [900, 'line'], [
    6500,
    'reload',
  ], [2600, '']]],
];
