// The letter is drawn in the coordinate system of its original front plate.
// Project six extrusions onto an orthographic camera. The middle pair carries
// the light. Only that pair opens into the rim of the next example.
(() => {
  const $ = (selector) => document.querySelector(selector);
  const mark = $('.model');
  const art = $('.model img');
  const figure = $('.sculpture');
  const stage = $('.chapters');
  const canvas = $('.optics');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const motion = $('#motion-control');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const compact = matchMedia('(max-width:800px)');
  const faces = Array.from(document.querySelectorAll('.plate'));
  const lead = $('.lead');
  const normal = lead.textContent;
  const link = $('#explore');
  const clamp = (t) => Math.max(0, Math.min(1, t));
  const mix = (a, b, t) => a + (b - a) * t;
  function ease(t) {
    t = clamp(t);
    return t * t * (3 - 2 * t);
  }
  const range = (a, b, v) => ease((v - a) / (b - a));
  const sin = Math.sin;
  let view = 'local',
    parted = 0,
    depth = 0,
    fan = 0,
    anim,
    elapsed = 0,
    last = 0,
    frame = 0;
  let paused = false, ready = false, dirty = true;
  let layout, previousScroll = -1;
  const staticView = () => paused || reduced.matches;

  // A varying, off-axis pool of light in each internal reflection. Each
  // glass surface gets a broad red spill, a narrow caustic and a warm core.
  function pool(x, y, rx, ry, angle, energy, color = '255,44,4') {
    if (energy <= .002) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(rx, ry);
    const light = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    light.addColorStop(0, 'rgba(' + color + ',1)');
    light.addColorStop(.22, 'rgba(' + color + ',.78)');
    light.addColorStop(.55, 'rgba(' + color + ',.22)');
    light.addColorStop(1, 'rgba(' + color + ',0)');
    ctx.fillStyle = light;
    ctx.globalAlpha *= clamp(energy);
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  function flare(x, y, r, angle, amount) {
    pool(x, y, r * 1.7, r, angle, .39 * amount, '255,20,0');
    pool(x, y, r, .31 * r, angle, .81 * amount, '255,53,4');
    pool(x, y, r * .48, r * .105, angle, amount, '255,129,38');
    pool(x, y, r * .20, r * .051, angle, .88 * amount, '255,226,170');
  }
  function glassLight(t) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const d = .5 + .39 * sin(t * .58 - .81) + .10 * sin(t * .93 + .9);
    const h = .5 + .41 * sin(t * .49 + 1.2) + .07 * sin(t * .92);
    const heat = .83 + .13 * sin(t * .86) + .04 * sin(t * 1.3);
    const x = 426 + 227 * d, y = 163 + 267 * d;
    // Section of the illuminated interlayer behind the front lip.
    ctx.save();
    ctx.clip(
      new Path2D(
        'M166 109L238 90L407 108Q434 108 455 134L700 420V525L393 168Q380 146 356 146Z',
      ),
    );
    pool(x, y, 240, 60, .87, .72 * heat);
    flare(x, y, 149, .87, heat);
    flare(x + 12, y - 21, 76, .87, .72);
    ctx.restore();
    pool(x, y, 193, 116, .87, .32);
    // Reflection moves between the right-hand sheets. The bevel leads
    // the bloom, as it does on the opposite side of the stack.
    const side = 245 + 716 * h;
    pool(1030, side, 266, 46, Math.PI / 2, .71 * heat);
    flare(1053, side - 17, 93, Math.PI / 2, .96);
    flare(1016, side + 21, 76, Math.PI / 2, .69);
    pool(1034, side, 148, 54, -.64, .5);
    flare(925, side + 72, 62, Math.PI / 2, .51);
    const left = 612 + 307 * sin(t * .50 - .83);
    flare(107, left, 98, Math.PI / 2, .79);
    pool(119, left - 16, 70, 36, -.77, .36);
    for (let i = 0; i < 4; i++) {
      const a = sin(t * .49 + i * .36 - .1);
      flare(
        354 + 41 * i,
        905 + a * 85 - 28 * i,
        57,
        Math.PI / 2,
        .64 - i * .09,
      );
    }
    // On the carbon face the reflected light resolves into individual ribs.
    const u = .49 - .38 * sin(t * .58 + .43) + .08 * sin(t * .92);
    const fx = 398 + 305 * u, fy = 548 + 377 * u;
    pool(fx, fy, 175, 60, .89, .43 * heat);
    ctx.save();
    ctx.beginPath();
    for (let i = -20; i <= 20; i++) {
      const iy = Math.round((fy - fx * .098) / 8 + i) * 8;
      ctx.moveTo(fx - 134, iy + (fx - 134) * .098);
      ctx.lineTo(fx + 134, iy + (fx + 134) * .098);
    }
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#ff3b08';
    const ridge = ctx.createRadialGradient(fx, fy, 0, fx, fy, 116);
    ridge.addColorStop(0, '#ff6f24a0');
    ridge.addColorStop(1, '#ff250000');
    ctx.strokeStyle = ridge;
    ctx.stroke();
    ctx.restore();
    flare(fx - 41, fy + 36, 86, .9, .7 * heat);
    flare(735, 507 + 126 * sin(t * .55 - 1), 69, 1.35, .54);
    ctx.restore();
  }

  const rim = [
    [86, 194],
    [309, 210],
    [700, 642],
    [700, 237],
    [940, 255],
    [940, 1171],
    [792, 1158],
    [308, 565],
    [308, 1120],
    [86, 1096],
  ];
  const face = new Path2D(
    'M86 209Q86 193 101 195L295 209Q314 210 326 224L695 645L700 642V253Q700 232 717 234L915 251Q940 252 940 277V1154Q940 1173 918 1172L804 1159Q790 1158 780 1146L310 560V1099Q310 1123 289 1120L102 1098Q86 1096 86 1084Z',
  );
  const world = rim.map((
    [x, y],
  ) => [(x - 514) / .85, (y - 680 - (x - 514) * .087) / .972]);
  function polygon(vertices, radius) {
    const path = new Path2D();
    const a = vertices.at(-1), b = vertices[0];
    path.moveTo((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    for (let i = 0; i < vertices.length; i++) {
      const p = vertices[i], q = vertices[(i + 1) % vertices.length];
      path.arcTo(...p, ...q, radius);
    }
    path.closePath();
    return path;
  }
  function paint(a, b, stops) {
    const gloss = ctx.createLinearGradient(...a, ...b);
    for (const [position, color] of stops) gloss.addColorStop(position, color);
    return gloss;
  }
  const metal = [
    [0, '#352d2c'],
    [.078, '#928880'],
    [.18, '#272525'],
    [.36, '#141111'],
    [.54, '#564e4b'],
    [.58, '#b5a99f'],
    [.67, '#261e1c'],
    [.94, '#100e0e'],
    [1, '#61524e'],
  ];
  const hot = [
    [0, '#ff7744'],
    [.18, '#a72102'],
    [.34, '#4d0801'],
    [.59, '#ff3700'],
    [.78, '#7e0e01'],
    [1, '#ff9040'],
  ];
  const edge = [
    [0, '#f7e6d2'],
    [.084, '#5a5350'],
    [.25, '#f1e7dc'],
    [.48, '#82746d'],
    [.51, '#fffaf3'],
    [.65, '#433d3b'],
    [.91, '#f4e9e7'],
    [1, '#afa5a2'],
  ];
  function assembly(open, split, t, fold) {
    const yaw = .554 + open * .56;
    const pitch = .23 + open * .125;
    const c = Math.cos(yaw), s = sin(yaw), b = Math.cos(pitch), a = sin(pitch);
    const scale = 1 - open * .445;
    const gap1 = split * 520,
      gap2 = open * 548 + Math.max(0, open - split) * 320;
    const length = 6 * 74 + gap1 + gap2;
    const spread = fan * (1 - range(0, .4, fold));
    const rear = 4 * 74 + gap1 + gap2;
    function project(x, y, z) {
      if (z >= rear - 1) {
        const upper = z >= rear + 73;
        const shrink = 1 - .44 * spread;
        x *= shrink;
        y = y * shrink + (upper ? -1 : 1) * spread * 342;
      }
      return [
        627 + scale * (x * c + (z - length / 2) * s),
        660 - 72 * open +
        scale * (y * b + x * s * a - (z - length / 2) * c * a) -
        (z - length / 2) * .18 * open,
      ];
    }
    const onPlane = (z) => world.map(([x, y]) => project(x, y, z));
    function slab(i) {
      const z = i * 74 + (i > 1 ? gap1 : 0) + (i > 3 ? gap2 : 0);
      const front = onPlane(z), back = onPlane(z + 67);
      const copper = i === 2 || i === 3;
      const side = paint(back[0], front[5], copper ? hot : metal);
      const bevel = paint(front[4], front[9], copper ? hot : edge);
      ctx.lineJoin = 'round';
      ctx.fillStyle = side;
      ctx.fill(polygon(back, 13 * scale));
      for (const j of [0, 1, 3, 4, 7]) {
        const p = front[j], q = front[j + 1], r = back[j + 1], u = back[j];
        const wall = polygon([p, q, r, u], 3 * scale);
        ctx.fillStyle = side;
        ctx.fill(wall);
        ctx.save();
        ctx.clip(wall);
        const dx = q[0] - p[0], dy = q[1] - p[1];
        const k = ((u[0] - p[0]) * dy - (u[1] - p[1]) * dx) /
          (dx * dx + dy * dy);
        ctx.fillStyle = paint(p, [p[0] + dy * k, p[1] - dx * k], [
          [0, '#fff9'],
          [.08, '#fff1'],
          [.26, '#0004'],
          [.79, '#0009'],
          [.95, '#fcd2b334'],
          [1, '#fff5'],
        ]);
        ctx.fill(wall);
        ctx.globalCompositeOperation = 'screen';
        const f = .47 + .36 * sin(t * .49 + j + i * .17);
        flare(
          mix(p[0], q[0], f),
          mix(p[1], q[1], f),
          107 * scale,
          Math.atan2(dy, dx),
          copper ? .92 : .43,
        );
        ctx.restore();
      }
      const panel = polygon(front, 14 * scale);
      ctx.fillStyle = paint(front[0], front[5], copper ? hot : metal);
      ctx.fill(panel);
      ctx.save();
      ctx.clip(panel);
      const [lx, ly] = project(0, 0, z);
      const k = scale * (i > 3 ? 1 - .44 * spread : 1);
      const ax = k * c / .85,
        ay = k * (s * a / .85 - b * .087 / .972),
        by = k * b / .972;
      // A baked material on the front of each optical plate. Side walls,
      // highlights and the gaps between plates are projected independently.
      ctx.transform(ax, ay, 0, by, lx - 514 * ax, ly - 514 * ay - 680 * by);
      ctx.clip(face);
      ctx.drawImage(art, 0, 0, 1254, 1254);
      if (copper) {
        ctx.globalCompositeOperation = 'screen';
        ctx.fillStyle = paint([86, 190], [940, 1171], [
          [0, '#d72204'],
          [.18, '#460600'],
          [.47, '#db2400'],
          [.70, '#560600'],
          [1, '#b82203'],
        ]);
        ctx.fill(face);
        flare(550, 730, 377, .85, .63);
      }
      if (i === 0) glassLight(t);
      ctx.restore();
      ctx.strokeStyle = bevel;
      ctx.lineWidth = 3 * scale;
      ctx.stroke(panel);
      if (copper) {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.shadowBlur = 14;
        ctx.shadowColor = '#ff3811';
        ctx.strokeStyle = '#ff723c';
        ctx.lineWidth = 4 * scale;
        ctx.stroke(panel);
        ctx.restore();
      }
      return front;
    }
    // The connecting rays run from the same point on the front and rear
    // extrusions. Occlusion follows from the back-to-front drawing order.
    for (let i = 5; i >= 0; i--) {
      ctx.save();
      ctx.globalAlpha *= 1 - range(.02, .69, fold);
      if (i === 3 || i === 1) {
        const z = i * 74 + (i === 3 ? gap1 : 0) + 67;
        const span = i === 3 ? gap2 : gap1;
        if (span > 8) {
          for (
            const [x, y] of [[-393, -346], [414, 339], [390, -328], [-374, 316]]
          ) {
            const from = project(x, y, z),
              to = project(x, y, z + span + (i === 3 && y < 0 && spread > 0 ? 81 : 7));
            ctx.beginPath();
            ctx.moveTo(...from);
            ctx.lineTo(...to);
            ctx.strokeStyle = '#ff613a7a';
            ctx.lineWidth = 1.8;
            ctx.stroke();
            const offset = (t * .38 + (i === 3 ? .54 : 0) + (x + 420) * .0004) % 1;
            flare(
              mix(from[0], to[0], offset),
              mix(from[1], to[1], offset),
              49,
              -.42,
              .92,
            );
          }
        }
      }
      slab(i);
      ctx.restore();
    }
    return onPlane(2 * 74 + gap1);
  }

  // Unfold the machined outline into a floating rectangular bezel. Match the
  // projected perimeter to the actual contract, tool result and workflow panels.
  function outline(points, w, h, f, shape, alpha, t) {
    ctx.save();
    const x0 = (1254 - w) / 2, y0 = (1254 - h) / 2;
    const frameShape = [
      [0, 0],
      [.32, 0],
      [.5, 0],
      [.68, 0],
      [1, 0],
      [1, 1],
      [.68, 1],
      [.5, 1],
      [.32, 1],
      [0, 1],
    ];
    const contour = points.map(([x, y], i) => [
      mix(x, x0 + frameShape[i][0] * w, f),
      mix(y, y0 + frameShape[i][1] * h, f),
    ]);
    const track = new Path2D();
    if (f >= .998) track.roundRect(x0, y0, w, h, Math.min(32, h / 2));
    const path = f < .998 ? polygon(contour, 9 + 20 * f) : track;
    ctx.globalAlpha *= alpha;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#ff3106';
    ctx.lineWidth = mix(11, 4, f);
    ctx.shadowColor = '#f32c06';
    ctx.shadowBlur = 17;
    ctx.stroke(path);
    ctx.shadowBlur = 0;
    ctx.strokeStyle = paint([0, 0], [1254, 1254], [
      [0, '#ff8961'],
      [.32, '#ff370d'],
      [.53, '#ffddba'],
      [.71, '#ff5d28'],
      [1, '#e2380c'],
    ]);
    ctx.lineWidth = 3.2;
    ctx.stroke(path);
    if (f > .94) {
      const px = 627 + w * (.35 * sin(t * .68 + shape));
      pool(px, y0, 270, 53, 0, .39);
      flare(px, y0, 127, 0, .92);
    }
    ctx.restore();
  }

  function measure() {
    const root = stage.getBoundingClientRect();
    const rect = (node) => {
      const r = node.getBoundingClientRect();
      return {
        x: r.left - root.left + r.width / 2,
        y: r.top - root.top + r.height / 2,
        w: r.width,
        h: r.height,
      };
    };
    const boxes = [rect(mark), ...faces.map(rect)];
    layout = {
      top: root.top + scrollY,
      boxes,
    };
    dirty = false;
  }
  function place(x, y, w) {
    const size = Math.min(
      1400,
      Math.round(w * Math.max(1.65, devicePixelRatio)),
    );
    if (canvas.width !== size) {
      canvas.width = size;
      canvas.height = size;
    }
    canvas.style.width = w + 'px';
    canvas.style.height = w + 'px';
    canvas.style.transform = 'translate3d(' + (x - w / 2) + 'px,' +
      (y - w / 2) + 'px,0)';
    ctx.setTransform(size / 1254, 0, 0, size / 1254, 0, 0);
    ctx.clearRect(0, 0, 1254, 1254);
  }
  function closeup(open, split, t, fold) {
    let contour = rim;
    // The original, registered still is the rest pose, including the
    // pre-rendered specular reflections on the outer edges.
    if (open < .105) {
      ctx.drawImage(art, 0, 0, 1254, 1254);
      glassLight(t);
    }
    if (open > 0) {
      ctx.save();
      ctx.globalAlpha = range(0, .105, open);
      if (open < .105) {
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, 1254, 1254);
      }
      contour = assembly(open, split, t, fold);
      ctx.restore();
    }
    return contour;
  }

  // No wheel interception or pinned pages. All anchors come from the normal
  // document flow. Narrow screens route the light past the copy in the gutter.
  function visibility(element, opacity) {
    const value = String(opacity);
    if (element.style.opacity === value) return;
    element.style.opacity = value;
    element.style.pointerEvents = opacity < .28 ? 'none' : '';
  }

  // On phones the artwork and copy share a column. Follow the right edge
  // between examples, and turn onto each piece of glass at its top corner.
  function narrow(boxes, top, t) {
    const [first, ...panels] = boxes;
    const offset = scrollY - top;
    const d = range(
      first.y - innerHeight * .46,
      first.y - .25 * innerHeight,
      offset,
    );
    if (offset < first.y + first.h * .5) {
      place(first.x, first.y, first.w);
      const travel = view === 'local' && !anim ? d : 0;
      const fold = range(
        first.y - .25 * innerHeight,
        first.y + .06 * first.h,
        offset,
      );
      const contour = closeup(
        mix(parted, 1, travel),
        mix(depth, 1, travel),
        t,
        fold,
      );
      if (fold > 0) {
        ctx.save();
        ctx.translate(fold * 599, 0);
        outline(contour, 10, 1100, fold, 0, range(.02, .46, fold), t);
        ctx.restore();
      }
      return;
    }
    const current = panels.findIndex((p) => offset + innerHeight * .45 < p.y + p.h * .5 + 80);
    if (current < 0) {
      canvas.style.opacity = '0';
      return;
    }
    const p = panels[current];
    const size = Math.max(p.w, p.h) * 1.16, s = 1254 / size;
    const from = p.y - p.h / 2, to = p.y + p.h / 2;
    const y = offset + innerHeight * .45;
    const r = range(from - 136, from + 36, y);
    const out = range(to - 32, to + 80, y);
    const strength = r * (1 - out);
    const x = p.x + p.w / 2;
    const gutter = (stage.clientWidth / 2 - p.w / 2) * .44;
    if (strength < .001) {
      place(x + gutter, y, 160);
      flare(627, 627, 440, Math.PI / 2, .54);
    } else {
      place(p.x, p.y, size);
      outline(rim, p.w * s, p.h * s, 1, current, .18 * strength, t);
      const shift = mix(-p.h / 2 + 18, p.h / 2 - 18, range(from, to, y));
      flare(
        627 + s * (p.w * .5 - .5),
        627 + s * shift,
        105,
        Math.PI / 2,
        .75 * strength,
      );
    }
  }
  function draw() {
    if (dirty) measure();
    const { top, boxes } = layout;
    const [first, editor, tool, workflow] = boxes;
    const center = scrollY - top + Math.min(innerHeight * .49, first.y + top);
    const t = elapsed / 1000;
    const mobile = compact.matches;
    const stop = staticView();
    const start = range(
      first.y + first.h * .13,
      editor.y - editor.h * .30,
      center,
    );
    const between = range(
      editor.y + editor.h * .26,
      tool.y - tool.h * .27,
      center,
    );
    const lastTurn = range(
      tool.y + tool.h * .26,
      workflow.y - workflow.h * .23,
      center,
    );
    const expanding = range(.01, .5, start);
    const fold = range(.38, 1, start);
    const open = mix(parted, 1, expanding);
    const split = mix(depth, 1, expanding);
    const expanded = anim || (!mobile && start > .04 && !stop) ? '' : view;
    const follow = !mobile && !stop;
    visibility($('.console'), follow ? 1 - range(0, .16, start) : 1);
    visibility(
      faces[0].parentElement,
      follow ? range(.58, .87, start) * (1 - range(.07, .4, between)) : 1,
    );
    visibility(
      faces[1].parentElement,
      follow ? range(.58, .90, between) * (1 - range(.05, .4, lastTurn)) : 1,
    );
    visibility(faces[2].parentElement, follow ? range(.44, .80, lastTurn) : 1);
    if (figure.dataset.expanded !== expanded) {
      figure.dataset.expanded = expanded;
    }
    const camera = stop ? 0 : range(.02, .94, start);
    if (mobile && !stop) {
      narrow(boxes, top, t);
      return;
    }
    if (stop || start === 0) {
      place(first.x, first.y, first.w);
      closeup(parted, depth, t, 0);
      return;
    }
    const idx = start < 1 ? 0 : between < 1 ? 1 : 2;
    const progress = [camera, between, lastTurn][idx];
    const p = boxes[idx], q = boxes[idx + 1];
    const bow = sin(Math.PI * progress);
    const x = mix(p.x, q.x, progress);
    const y = mix(p.y, q.y, progress);
    const span = Math.max(first.w, editor.w, tool.w, workflow.w);
    // Freeze backing size during the transition, avoiding canvas reallocations.
    const size = Math.max(span, ...boxes.map((p) => p.h)) * 1.16;
    place(x, y, size);
    const s = 1254 / size;
    if (idx === 0) {
      ctx.save();
      ctx.translate(627, 627);
      ctx.scale(first.w / size, first.w / size);
      ctx.translate(-627, -627);
      const contour = closeup(open, split, t, fold);
      ctx.restore();
      const points = contour.map((
        [cx, cy],
      ) => [
        627 + (cx - 627) * first.w / size,
        627 + (cy - 627) * first.w / size,
      ]);
      const w = editor.w * s, h = editor.h * s;
      if (fold > 0) {
        outline(
          points,
          w,
          h,
          fold,
          idx,
          range(.01, .47, fold) * (1 - .83 * range(.72, 1, fold)),
          t,
        );
      }
    } else if (idx === 1) {
      const w = s * mix(editor.w, tool.w, progress);
      const h = s * mix(editor.h, tool.h, progress);
      outline(
        rim,
        w * (1 - .29 * bow),
        h * (1 - .985 * bow),
        1,
        progress,
        .17 + .75 * bow,
        t,
      );
    } else {
      const f = range(.04, .94, lastTurn);
      outline(
        rim,
        mix(tool.w, workflow.w, f) * s,
        mix(tool.h, workflow.h, f) * s,
        1,
        1,
        .17 + .65 * bow,
        t,
      );
    }
  }

  function tick(ts) {
    frame = 0;
    if (!ready || document.hidden) return;
    if (dirty) measure();
    if (
      layout.top > scrollY + innerHeight ||
      layout.top + stage.offsetHeight < scrollY
    ) {
      last = 0;
      return;
    }
    // The slow reflections need fewer redraws than the camera. Never throttle
    // input, a change of pose or scrolling.
    if (
      !staticView() && !anim && scrollY === previousScroll &&
      last && ts - last < 31
    ) {
      request();
      return;
    }
    previousScroll = scrollY;
    if (last && !staticView()) elapsed += Math.min(60, ts - last);
    last = ts;
    if (anim) {
      const f = staticView() ? 1 : clamp((ts - anim.since) / 1050);
      const v = f < .5 ? 4 * f * f * f : 1 - Math.pow(-2 * f + 2, 3) / 2;
      parted = mix(anim.from, anim.to, v);
      depth = mix(anim.front, anim.back, v);
      fan = mix(anim.fanStart, anim.fanEnd, v);
      if (f === 1) anim = undefined;
    }
    canvas.style.opacity = '1';
    draw();
    stage.classList.add('illuminated');
    if (
      !staticView() &&
      (anim ||
        scrollY < layout.top + layout.boxes.at(-1).y + layout.boxes.at(-1).h)
    ) request();
  }
  function request() {
    if (!frame && ready && !document.hidden) {
      frame = requestAnimationFrame(tick);
    }
  }
  function state() {
    const stop = staticView();
    document.body.classList.toggle('suspended', stop);
    document.dispatchEvent(new Event('motionchange'));
    const label = stop ? 'Resume motion' : 'Pause motion';
    motion.setAttribute('aria-label', label);
    motion.title = label;
    motion.hidden = reduced.matches;
    request();
  }
  function select(next) {
    view = next;
    const events = view === 'events', jobs = view === 'jobs', layers = jobs || events;
    const http = view === 'http';
    for (const button of figure.querySelectorAll('[data-view]')) {
      button.setAttribute('aria-pressed', String(button.dataset.view === view));
    }
    const labels = events ? ['Webhook', 'Saga', 'Stock', 'Receipt'] : ['Orders', 'Queue', 'Worker'];
    figure.querySelectorAll('.annotations span').forEach((el, i) => {
      el.hidden = !labels[i];
      el.textContent = labels[i] || '';
    });
    lead.textContent = events
      ? 'A payment webhook starts a receipt job. The checkout saga tracks the stock reservation until payment arrives or the hold expires.'
      : jobs
      ? 'Return the order immediately. A worker sends the receipt and retries if the mail service is down.'
      : http
      ? 'Move orders into a separate service. The same SDK call now crosses the network over HTTP.'
      : normal;
    $('.call').textContent = events
      ? 'OrderPlaced → PaymentReceived → paid'
      : jobs
      ? 'workers.mail → send-receipt'
      : 'sdk.clients.orders.get({ id, region })';
    link.textContent = events ? 'Follow checkout ↓' : jobs ? 'See the job ↓' : 'See the code ↓';
    link.href = layers ? '#workflow' : '#code';
    link.onclick = () =>
      document.querySelector(
        '[data-file="' + (events ? 'saga.ts' : jobs ? 'job.ts' : http ? 'http.ts' : 'local.ts') +
          '"]',
      ).dispatchEvent(new Event('showfile'));
    anim = {
      since: performance.now(),
      from: parted,
      front: depth,
      fanStart: fan,
      fanEnd: events ? 1 : 0,
      to: layers ? 1 : http ? .78 : 0,
      back: layers ? 1 : 0,
    };
    dirty = true;
    request();
  }
  function start() {
    if (ready || !art.naturalWidth) return;
    ready = true;
    $('.console').hidden = false;
    for (const button of figure.querySelectorAll('[data-view]')) {
      button.onclick = () => select(button.dataset.view);
    }
    motion.onclick = () => {
      paused = !paused;
      state();
    };
    reduced.addEventListener('change', state);
    const resize = new ResizeObserver(() => {
      dirty = true;
      request();
    });
    for (const target of [mark, stage, ...faces]) resize.observe(target);
    globalThis.addEventListener('resize', () => {
      dirty = true;
      request();
    });
    globalThis.addEventListener('scroll', request, { passive: true });
    document.addEventListener('visibilitychange', () => {
      last = 0;
      request();
    });
    state();
  }
  if (art.complete) start();
  else art.addEventListener('load', start, { once: true });
})();
