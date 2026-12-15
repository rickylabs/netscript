// Shared coordinates for the offline plates and the editable design file.
const white = '#f9f9f7',
  ash = '#bfc3ca',
  rule = '#454a51',
  black = '#030303',
  carbon = '#111316',
  mid = '#272a2e',
  orange = '#ff6741',
  rim = '#858b91',
  clear = 'none';
function repeat(n, f) {
  return Array.from({ length: n }, (_, i) => f(i)).join('');
}
function g(x, y, a, name = '') {
  return '<g transform="translate(' + x + ' ' + y + ')" data-part="' + name + '">' + a + '</g>';
}
function path(d, fill = clear, stroke = clear, width = 1) {
  return '<path d="' + d + '" fill="' + fill + '" stroke="' + stroke + '" stroke-width="' + width +
    '"/>';
}
function line(d, col = rim, w = 1) {
  return path(d, clear, col, w);
}
function rect(x, y, w, h, c, k = clear) {
  return path('M' + x + ' ' + y + 'h' + w + 'v' + h + 'h-' + w + 'Z', c, k);
}
function label(x, y, txt, c = white, size = 19, anchor = 'middle', mon = false) {
  return '<text x="' + x + '" y="' + y + '" text-anchor="' + anchor + '" font-family="' +
    (mon ? 'Fragment Mono' : 'Host Grotesk') + '" font-size="' + size + '" font-weight="' +
    (mon ? 400 : 530) + '" fill="' + c + '">' + txt + '</text>';
}
function slab(x, y, w, h, d, face = mid, edge = rim, side = black, gap = 3) {
  const u = gap + 2, t = d + gap;
  return g(
    x,
    y,
    path(
      'M-' + gap + ' ' + u + 'L-' + t + ' ' + (u + d) + 'V' + (h + t - 2) + 'l' + d + ' -' + d +
        'Z',
      side,
      edge,
    ) +
      path(
        'M2 ' + (h + gap) + 'l-' + d + ' ' + d + 'H' + (w - t - 1) + 'l' + d + ' -' + d + 'Z',
        side,
        edge,
      ) + rect(0, 0, w, h, face, edge),
    'Plane',
  );
}
function plate(name, height, d) {
  return '<svg xmlns="http://www.w3.org/2000/svg" class="plate" role="img" aria-label="' + name +
    '" viewBox="0 0 480 ' + height + '">' + d + '</svg>';
}
const pin = (x, y, k = orange) => rect(x - 4, y - 4, 8, 8, k);
function chip(x, y, w, h, s, accent = false) {
  return g(
    x,
    y,
    slab(0, 0, w, h, 9, accent ? white : mid, accent ? white : rim) +
      label(w / 2, h / 2 + 7, s, accent ? carbon : white, 20),
    'Node ' + s,
  );
}
function flow(d, x, y) {
  return line(d, orange, 2) + pin(x, y);
}
globalThis.architecture = function (i, open = i) {
  const shell = (x, y, w, h) => slab(x, y, w, h, 11, '#1e2124', rim, black, 3);
  const caption = (x, y, s) => label(x, y, s, ash, 19);
  const face = (x, y, t) => label(x, y, t, white, 27);
  if (i < 2) {
    const cut = Math.round(116 * open);
    const hosts = cut < 2 ? shell(26, 31, 448, 148) : shell(26, 31, 224 - cut / 2, 148) +
      g(
        250 + cut / 2,
        31,
        slab(
          0,
          0,
          224 - cut / 2,
          148,
          Math.min(11, Math.max(0, cut - 4)),
          '#1e2124',
          rim,
          black,
          Math.min(3, cut / 3),
        ),
      );
    const names = face(109, 115, 'Web') + face(391, 115, 'Orders');
    const wire = line('M161 95H323m-8 -8 8 8 -8 8', orange, 2) + pin(240, 95) +
      line('M323 117H161m8 -8 -8 8 8 8', ash, 1.6);
    const note = i
      ? caption(109, 236, 'Process 1') + caption(391, 236, 'Process 2')
      : caption(250, 236, 'One process');
    const protocol = open > .77 ? label(246, 74, 'HTTP', white, 18, 'middle', true) : '';
    return plate(
      i ? 'Web calls Orders over HTTP in a separate process' : 'Web and Orders run in one process',
      258,
      g(0, 0, hosts, 'Hosts') + names + g(0, 0, wire, 'Request') +
        g(0, 0, (open === i ? note : '') + protocol, 'Caption'),
    );
  }
  return plate(
    'The saga completes on payment and requests a stock release on expiry',
    304,
    shell(130, 76, 240, 86) + face(250, 128, 'Payment saga') +
      label(250, 20, 'OrderPlaced', white, 19, 'middle', true) +
      line('M250 32V76m-8 -8 8 8 8 -8', orange, 2) + pin(250, 52) +
      line('M250 176V207H124V251m-8 -8 8 8 8 -8M250 207H378V251m-8 -8 8 8 8 -8', ash, 1.5) +
      caption(124, 196, 'Paid') + caption(378, 196, '15 min unpaid') +
      label(124, 283, 'Complete', white, 22) + label(378, 283, 'Release stock', white, 22),
  );
};
globalThis.fork = function (i, root, a, b, foot) {
  return plate(
    root,
    260,
    chip(140, 8, 218, 52, root, true) + line('M249 72V110H125V144M249 110H374V144', rim, 1.5) +
      (i
        ? flow('M249 72V110H' + (i === 1 ? 125 : 374) + 'V144', i === 1 ? 125 : 374, 126)
        : pin(249, 110)) +
      chip(30, 144, 190, 50, a, i === 1) + chip(277, 144, 190, 50, b, i === 2) +
      label(245, 246, foot, ash, 18),
  );
};
globalThis.gates = function (i, strings) {
  return plate(
    strings.join(' then '),
    220,
    repeat(3, (j) => {
      const active = j === i, live = j <= i;
      return g(
        26 + j * 161,
        32,
        (j < 2 ? line('M120 48H152', j < i ? orange : rule, 2) : '') +
          slab(0, 0, 120, 96, 10, active ? white : mid, active ? white : rim) +
          (active ? rect(15, 16, 12, 12, orange) : rect(15, 16, 12, 12, j < i ? white : rim)) +
          label(
            60,
            69,
            live ? (active && i < 2 ? 'Stop' : 'Pass') : 'Idle',
            active ? black : ash,
            21,
          ) + label(56, 158, strings[j], live ? white : ash, 18),
        'Gate ' + j,
      );
    }),
  );
};
globalThis.hundred = function (n) {
  return plate(
    n + ' loader calls out of 100 requests',
    260,
    repeat(100, (j) =>
      g(
        24 + j % 10 * 23,
        12 + Math.floor(j / 10) * 23,
        rect(0, 0, 17, 17, j % (100 / n) === 0 ? orange : rule),
      )) +
      label(283, 76, String(n), white, 52, 'start') +
      label(283, 106, n === 1 ? 'Loader call' : 'Loader calls', ash, 20, 'start') +
      label(283, 185, String(100 - n), white, 44, 'start') +
      label(283, 215, 'Joined callers', ash, 20, 'start'),
  );
};
