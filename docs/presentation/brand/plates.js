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
globalThis.processHosts = function (open) {
  const shell = (x, y, w, h) => slab(x, y, w, h, 11, '#1e2124', rim, black, 3);

  const cut = Math.round(116 * open);
  return cut < 2 ? shell(26, 31, 448, 148) : shell(26, 31, 224 - cut / 2, 148) +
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
};
globalThis.architecture = function (i) {
  const caption = (x, y, s) => label(x, y, s, ash, 19);
  const face = (x, y, t) => label(x, y, t, white, 27);
  const names = face(109, 115, 'Web') + face(391, 115, 'Orders');
  const wire = line('M161 95H323m-8 -8 8 8 -8 8', orange, 2) + g(0, 0, pin(240, 95), 'Outbound') +
    line('M323 117H161m8 -8 -8 8 8 8', ash, 1.6) + g(0, 0, pin(240, 117, white), 'Inbound');
  const note = i
    ? caption(109, 236, 'Process 1') + caption(391, 236, 'Process 2')
    : caption(250, 236, 'One process');
  const protocol = i ? label(246, 74, 'HTTP', white, 18, 'middle', true) : '';
  return plate(
    i ? 'Web calls Orders over HTTP in a separate process' : 'Web and Orders run in one process',
    258,
    g(0, 0, processHosts(i), 'Hosts') + names + g(0, 0, wire, 'Request') +
      g(0, 0, note + protocol, 'Caption'),
  );
};
// Destination glyphs show two configured channels. They do not imply a successful send.
globalThis.channels = function () {
  return plate(
    'The orders category defaults to in-app and push notifications',
    266,
    label(240, 28, 'orders', white, 21, 'middle', true) +
      line('M240 45V59L225 74H129L110 93V115M240 59L255 74H351L370 93V115', rim, 1.5) +
      pin(110, 115) + pin(370, 115) +
      g(
        70,
        136,
        slab(0, 0, 80, 55, 7, mid, rim) + line('M0 16H80M14 30H66M14 40H42', white, 2) +
          rect(5, 5, 6, 6, orange),
      ) +
      g(
        348,
        126,
        slab(0, 0, 44, 78, 7, mid, rim) + line('M16 7H28M14 70H30', white, 2) +
          rect(5, 24, 34, 20, white) + rect(9, 28, 6, 6, orange) +
          line('M18 31H34M9 38H28', carbon, 2),
      ) +
      label(110, 248, 'In-app', white, 20) + label(370, 248, 'Push', white, 20),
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
