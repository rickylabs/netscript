// Source artwork and cues for Figma Motion. Each layer has a fixed origin.
// Only its translation and opacity tracks change. Units are pixels and seconds.
globalThis.orderScene = function (kind, setting) {
  const layers = [], stops = [], notes = [];
  const draw = (name, x, y, paths = [], text = [], tracks = {}) =>
    layers.push({ name, x, y, paths, text, tracks });
  const mark = (d, fill = 'ink', stroke = '', weight = 1.5) => [d, fill, stroke, weight];
  const wire = (d, stroke = 'rim', weight = 1.5) => mark(d, '', stroke, weight);
  const text = (
    s,
    x,
    y,
    size = 22,
    tone = 'ink',
    type = 'label',
    anchor = 'start',
  ) => [s, x, y, size, tone, type, anchor];
  const lit = (
    a,
    b,
    fade = .1,
  ) => [
    ...(a > 0 ? [[0, 0], [a, 0], [a + fade, 1]] : [[0, 1]]),
    ...(b ? [[b, 1], [b + fade, 0]] : []),
  ];
  const shade = (d) => mark(d, 'shade', 'rim', 1.6);
  const tick = 'M0 8l6 6L20 0';
  const boxPath = (x, y, w, h) => 'M' + x + ' ' + y + 'h' + w + 'v' + h + 'h-' + w + 'Z';
  const bars = (x, y, h, arr) => arr.map((w, i) => boxPath(x + i * 6, y, w, h)).join('');

  let duration;
  if (kind === 'jobs') {
    // Receipt no. 10480 is issued once. The mail transport alone can fail.
    const starts = [.96, 3.07, 6.18], travel = 1.11;
    const n = setting;
    duration = starts[n] + travel + 1.95;
    draw('Order confirmed', 12, 15, [wire(tick, 'ink', 3)], [
      text('Order confirmed', 34, -8, 24),
      text('SO-10480', 574, -7, 22, 'muted', 'mono', 'end'),
    ]);
    draw('Hairline', 10, 58, [mark('M0 0H580V1H0Z', 'rule')]);
    draw('Mail route', 174, 202, [
      wire('M0 0H244', 'rule', 2),
      mark(Array.from({ length: 10 }, (_, i) => boxPath(10 + i * 23, -3, 2, 8)).join(''), 'rim'),
      wire('M232 -10l10 10-10 10', 'ink', 2.6),
    ]);
    if (n) {
      draw(
        'Return path',
        164,
        224,
        [wire('M0 0l35 35H221l35-35', 'rim', 1.5), wire('M42 45L32 35 42 25', 'signal', 3)],
        [],
        { a: lit(starts[0] + travel, starts[n] - .14, .07) },
      );
    }
    draw('Receipt printer', 15, 104, [
      shade('M10 75L0 85v72l10-10Z M15 152l-10 10h130l10-10Z'),
      mark('M15 70H149V147H15Z', 'panel', 'rim'),
      mark('M24 81H140v48H24Z', 'shade'),
      wire('M24 129H140', 'rim', 2),
      mark('M37 0l6 6 6-6 6 6 6-6 6 6 6-6 6 6 6-6 6 6 6-6 6 6 6-6 6 6 6-6 6 6v106H37Z', 'ink'),
      mark(
        'M46 17h38v7H46Z M46 36h70v3H46Z M46 47h51v3H46Z M46 58h62v3H46Z M46 76h70v4H46Z',
        'shade',
      ),
      mark(bars(46, 88, 13, [3, 1, 4, 2, 3, 2, 1, 4, 4, 2, 1, 3]), 'shade'),
      mark('M25 136h20v4H25Z', 'ink'),
    ]);
    draw('Mail server', 428, 114, [
      shade('M10 15L0 25v125l10-10Z M15 145l-10 10h131l10-10Z'),
      mark('M15 10H151V140H15Z', 'panel', 'rim'),
      ...[0, 1, 2].flatMap((i) => {
        const y = 21 + 39 * i;
        return [
          mark(boxPath(26, y, 114, 29), 'shade', 'rule', 1.5),
          mark(boxPath(34, y + 9, 10, 10), i === 0 ? 'rim' : 'ink'),
          mark(bars(93, y + 8, 13, [2, 2, 2, 2, 2, 2, 2]), 'rim'),
        ];
      }),
    ]);
    draw('Stations', 0, 287, [], [
      text('Worker', 97, 0, 24, 'ink', 'label', 'middle'),
      text('Mail server', 511, 0, 24, 'ink', 'label', 'middle'),
    ]);
    // The receipt leaves the printer, reaches the server, and returns on rejection.
    const envelopes = [
      shade('M8 4L0 12V66l8-8Z M13 63l-8 8h87l8-8Z'),
      mark('M12 0H104V59H12Z', 'ink', 'shade', 2),
      wire('M13 58L46 26H70L103 58', 'shade', 2),
      mark('M12 1L58 35L104 1Z', 'ink', 'shade', 2.5),
      mark('M49 25H67V43H49Z', 'signal', 'shade', 2),
    ];
    for (let i = 0; i <= n; i++) {
      const send = starts[i], arrive = send + travel, done = i === n;
      const next = starts[i + 1];
      draw('Send ' + (i + 1), 168, 166, envelopes, [], {
        a: lit(send - .26, arrive - .08, .14),
        x: [[send, 0], [arrive, 154]],
      });
      draw(
        'Mail response ' + (i + 1),
        461,
        135,
        [
          mark('M0 0h106v28H0Z', done ? 'ink' : 'signal'),
          wire(done ? 'M42 14l7 7L64 6' : 'M46 7l14 14M46 21L60 7', 'shade', 3),
        ],
        [],
        { a: lit(arrive, done ? null : next - .3) },
      );
      if (!done) {
        draw(
          'Rejected ' + (i + 1),
          365,
          243,
          [mark('M0 0h32v32H0Z', 'signal'), wire('M9 9l14 14M9 23L23 9', 'shade', 3)],
          [],
          { x: [[arrive + .06, 0], [arrive + .68, -146]], a: lit(arrive + .02, arrive + .69) },
        );
      }
      stops.push(arrive + (done ? .72 : .44));
      notes.push([send, i, 'Sending the receipt to the mail server.'], [
        arrive,
        i,
        done
          ? 'Receipt delivered. Checkout ran once.'
          : 'The mail server rejected the receipt. Retry in ' + (i + 1) + ' s.',
      ]);
    }
    for (let i = 0; i < 3; i++) {
      const x = 12 + i * 202, s = starts[i], a = s + travel;
      draw('Attempt ' + (i + 1), x, 350, [mark('M0 0H178V2H0Z', 'rule')], [
        text('0' + (i + 1), 0, 18, 21, 'muted', 'mono'),
      ]);
      draw(
        'Pending ' + (i + 1),
        x,
        350,
        [],
        [text('—', 0, 56, 28, 'rim')],
        i <= n ? { a: lit(0, s - .42) } : {},
      );
      if (i > n) continue;
      draw(
        'Sending ' + (i + 1),
        x,
        350,
        [mark('M0 0H178V3H0Z', 'signal'), mark('M0 48H178V92H0Z', 'base')],
        [text('Sending', 0, 53, 24)],
        { a: lit(s - .24, a - .1) },
      );
      draw(
        'Result ' + (i + 1),
        x,
        350,
        [mark('M0 0H178V3H0Z', i === n ? 'ink' : 'rim'), mark('M0 48H178V92H0Z', 'base')],
        [text(i === n ? 'Delivered' : 'Rejected', 0, 53, 25, i === n ? 'ink' : 'muted')],
        { a: lit(a) },
      );
      if (i !== n) {
        const end = starts[i + 1];
        draw('Delay ' + (i + 1), x, 350, [wire('M0 0H178', 'signal', 3)], [
          text('+' + (i + 1) + ' s', 178, 17, 21, 'active', 'mono', 'end'),
        ], { a: lit(a) });
        draw('Wait ' + (i + 1), x, 350, [mark('M-4 -5H4V5H-4Z', 'ink')], [], {
          x: [[a, 0], [end, 178, 'linear']],
          a: lit(a, end - .06, .06),
        });
      }
    }
    notes.unshift([0, 0, 'Checkout queued a receipt for order SO-10480.']);
  } else {
    duration = 10.8;
    const saved = setting;
    const events = ['Paid', 'Packed', 'Shipped', 'Delivered'];
    draw('Server and browser', 12, 5, [], [
      text('Server', 0, 0, 25),
      text('Browser', 576, 0, 25, 'ink', 'label', 'end'),
    ]);
    draw('Stream rail', 12, 49, [mark('M0 0H576V1H0Z', 'rule')]);
    const y = (i) => 76 + 79 * i;
    const card = (i) => [
      mark('M0 0H208V56H0Z', 'ink'),
      mark(bars(14, 15, 26, [[3, 2, 4, 1], [1, 3, 1, 4], [4, 2, 2, 3], [2, 4, 1, 3]][i]), 'shade'),
      wire('M52 2V54', 'rim', 1.4),
    ];
    const content = (i) => [text(events[i], 66, 14, 22, 'shade')];
    for (let i = 0; i < 4; i++) {
      const top = y(i), n = 42 + i;
      draw('Event ' + n, 22, top, [shade('M-4 4l-6 6v52l6-6Z M1 60l-6 6h201l6-6Z'), ...card(i)], [
        ...content(i),
      ]);
      draw('Browser slot ' + n, 378, top, [
        mark('M0 0H208V56H0Z', 'well', 'rule'),
        wire('M52 2V54', 'rule', 1.5),
      ], [text(String(n), 26, 14, 21, 'rim', 'mono', 'middle')]);
      draw('Offset ' + n, 256, top + 28, [wire('M-14 0H108m-9-9 9 9-9 9', 'rim', 1.8)], []);
      const copy = [mark('M0 0H208V56H0Z', 'panel', 'rim', 1.6), wire('M52 2V54', 'rule', 1.5)];
      const labels = [
        text(String(n), 26, 14, 21, 'ink', 'mono', 'middle'),
        text(events[i], 65, 14, 22, 'ink'),
      ];
      if (i === 0) {
        draw('Already applied', 378, top, copy, labels);
        continue;
      }
      if (i === 1) {
        draw('Update 43', 239, top + 15, [mark('M0 0h60v28H0Z', 'signal')], [
          text('43', 30, 1, 20, 'shade', 'mono', 'middle'),
        ], { a: lit(.37, 1.3), x: [[.46, 0], [1.31, 74]] });
        draw('Received 43', 378, top, copy, labels, { a: lit(1.31) });
        if (saved === 43) continue;
      } else {
        const time = i === 2 ? 2.32 : 3.22;
        draw('Interrupted ' + n, 236, top + 14, [mark('M0 0h55v30H0Z', 'signal')], [
          text(String(n), 28, 2, 20, 'shade', 'mono', 'middle'),
        ], { a: lit(time, time + .48), x: [[time, 0], [time + .53, 38]] });
        draw(
          'Not delivered ' + n,
          282,
          top + 10,
          [mark('M0 0H36V36H0Z', 'base'), wire('M9 9l18 18M9 27L27 9', 'signal', 3)],
          [],
          { a: lit(time + .54, 4.46) },
        );
      }
      const fire = 5.6 + .84 * (i - 1), land = fire + .75;
      draw('Replay ' + n, 239, top + 14, [mark('M0 0h60v30H0Z', 'signal')], [
        text(String(n), 30, 2, 21, 'shade', 'mono', 'middle'),
      ], { a: lit(fire, land - .06), x: [[fire, 0], [land, 74]] });
      if (i !== 1) draw('Applied ' + n, 378, top, copy, labels, { a: lit(land) });
      if (i === 1) {
        draw('Seen before', 378, top, [mark('M0 0H208V56H0Z', 'signal')], [
          text('43', 26, 14, 21, 'shade', 'mono', 'middle'),
          text('Replayed', 65, 14, 22, 'shade'),
        ], { a: lit(land, land + .72) });
      }
      draw('Commit ' + n, 378, top, [mark('M0 0h5v56H0Z', 'signal')], [], { a: lit(land, 8.98) });
    }
    const first = saved === 43 ? 1 : 0;
    draw('Saved position', 592, y(0), [mark('M0 0h5v56H0Z M-5 28l8-8v16Z', 'signal')], [], {
      y: [[0, 0], ...(first ? [[1.36, 0], [1.9, 79]] : []), [8.41, first * 79], [9.07, 237]],
    });
    draw('Status rule', 12, 396, [mark('M0 0H576V1H0Z', 'rule')]);
    for (
      const [s, e, label] of [[0, 1.9, 'Connected'], [2, 4.46, 'Offline'], [4.6, 5.5, 'Resume'], [
        5.64,
        8.56,
        'Replaying',
      ], [8.7, 0, 'Connected']]
    ) {
      draw(label, 12, 416, [], [
        text(label, 0, 0, 24, label === 'Offline' || label === 'Replaying' ? 'active' : 'ink'),
      ], { a: lit(s, e) });
    }
    for (
      const [s, e, n] of [[0, first ? 1.81 : 8.88, 42], ...(first ? [[1.91, 8.88, 43]] : []), [
        9,
        0,
        45,
      ]]
    ) {
      draw('Saved ' + n, 588, 418, [], [text('Saved ' + n, 0, 0, 22, 'muted', 'mono', 'end')], {
        a: lit(s, e),
      });
    }
    draw('Resume request', 310, y(first) + 13, [mark('M0 0h66v30H0Z', 'signal')], [
      text('‹ ' + saved, 33, 1, 19, 'shade', 'mono', 'middle'),
    ], { x: [[4.6, 0], [5.48, -72]], a: lit(4.55, 5.48) });
    stops.push(4.12, 8.2, 9.68);
    notes.push(
      [0, 0, 'The browser has saved update 42.'],
      [
        1.31,
        0,
        first
          ? 'The browser saves 43 before it goes offline.'
          : 'Update 43 arrived, but the browser hasn’t saved it.',
      ],
      [2, 0, 'The server keeps updates 44 and 45 while the browser is offline.'],
      [4.6, 1, 'The browser asks for updates after ' + saved + '.'],
      [
        5.6,
        1,
        first
          ? 'The server skips 43. Replay starts at 44.'
          : 'The browser receives 43 a second time.',
      ],
      [7.28, 1, 'Update 45 brings the order up to date.'],
      [9.07, 2, 'The browser has applied the updates and saved 45.'],
    );
  }
  return { layers, duration, notes, stops };
};
