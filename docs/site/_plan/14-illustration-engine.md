# The illustration engine

The documentation has three illustrations that the reader operates: background jobs, the order
workflow and durable streams. Each one is a small simulation drawn as SVG. This page explains how
the engine behind them works, how to add an illustration, and when the engine should become a
package.

The source is in [`samples/illustrations`](./samples/illustrations/README.md). Open
[`index.html`](./samples/illustrations/index.html) in that folder to use all three.

![The print queue example, 744 px wide, with one document waiting and one printing](./samples/illustrations/example.png)

## Requirements

| Requirement                              | How the engine meets it                                                                       |
| ---------------------------------------- | --------------------------------------------------------------------------------------------- |
| The behavior matches NetScript           | A state machine without a DOM holds the rules. Tests compare it with the limits in the source |
| The reader can press anything at any time | Every position is a spring with a changeable target, so there is no timeline to interrupt     |
| A run can be repeated                    | A run is a seed and a list of actions                                                         |
| Light and dark                           | Shapes have class names, and CSS variables give the colors                                    |
| Keyboard, screen reader, reduced motion  | HTML buttons over the SVG, a live region, and a mode without movement                         |
| No JavaScript                            | The page contains one prerendered SVG for each width                                          |
| 12 KB of compressed script               | No dependencies. Engine and illustration together are 8.6 to 10.9 KB                          |

## Files

| File                     | Content                                                                          | Downloaded    |
| ------------------------ | -------------------------------------------------------------------------------- | ------------- |
| `src/types.ts`           | `Act`, `Fact` and `Model`, the types between a model and the engine              | Types only    |
| `src/<id>.model.ts`      | The rules of one illustration                                                    | Yes           |
| `src/<id>.view.ts`       | The drawing of one illustration, its sentences and its controls                  | Yes           |
| `src/engine.ts`          | `Spring`, `Solid`, `Cast`, `Pen` and `mount`                                     | Yes           |
| `src/shape.ts`           | Geometry: outlines with 45 degree cuts, and the sides of a solid                 | Yes           |
| `src/plan.ts`            | The floor plan that the jobs and the workflow illustration share                 | Yes           |
| `src/<id>.page.ts`       | Steps, texts, goals and inline symbols                                           | No            |
| `src/page.ts`            | Writes the HTML and the positions of the buttons                                 | No            |
| `src/sim.css`            | Colors, states and layout                                                        | Yes           |
| `src/<id>.shots.json`    | The prerendered drawings                                                         | In the HTML   |

A model imports only types. A view imports its model and the engine. The engine imports neither.

## One frame

```mermaid
flowchart LR
  press[Button press] -->|send| state[State]
  clock[requestAnimationFrame] -->|advance| state
  state --> draw[view.draw]
  draw -->|targets| cast[Cast and springs]
  cast --> svg[SVG attributes]
  state -->|new facts| words[Sentences and goals]
```

`tick(dt)` in `mount` does this work for a frame of `dt` milliseconds:

1. Ask the view for the speed of the clock with `rate(state)`.
2. Call `model.advance(state, t)` with the new time. The model returns a new state.
3. Read the facts that were added to `state.log`. Write each sentence to the event log and collect
   it for the live region.
4. Call `view.draw(state, width, warp)`. The view names every object that should be visible and where
   it belongs.
5. Move the springs and write the attributes that changed.
6. Call `view.chart` for the timeline.

The loop stops when the model has nothing scheduled and nothing is moving. A press, a pointer over a
control or a new width starts it again. An idle illustration uses no CPU time.

## The model

A model has three functions, and all three return a new state:

```ts
export interface Model<S> {
  start(seed: number): S;
  /** A reader's action. */
  send(s: S, a: Act): S;
  /** Let the clock run to `t`. */
  advance(s: S, t: number): S;
}
```

- **Time is an argument.** A model never reads a clock. `advance` finds the next thing that is due,
  applies it at its own time, and repeats until it reaches `t`. One step of five seconds ends in the
  same state as many steps of seven milliseconds.
- **Randomness is in the state.** The seed and the position of the generator are fields, so the same
  seed and the same actions give the same run.
- **The limits are constants.** `RULES` in `jobs.model.ts` holds three retries, a visibility timeout
  of 60 seconds, a renewal every 20 seconds and five deliveries. The README of the samples names the
  source file for each of them.
- **The log only grows.** A `Fact` has a time, a kind and the number of the object. The timeline, the
  goals, the counters and the sentences are all derived from the log.

`due(s)` returns the next event and its time. In the jobs model the candidates are the end of the
current step, the renewal of the lease, a lease that expires, and a job that a free worker can take.
The earliest one wins.

## The view

`draw` describes one moment. It does not know what it drew before:

```ts
cast.put(queueG, 'q' + q.n, {
  x, y,          // where the face rests
  p: SLIP,       // outline
  n: q.n,        // number on the face
  c: 'held',     // state, a class name in sim.css
  d: .5,         // thickness, 4 px when it lies in the queue
  from: [82, 52] // where it appears if it is new
});
```

`Cast` keeps one `Solid` for each ID. What happens between two frames follows from the IDs:

| Between two frames                    | Result                                                    |
| ------------------------------------- | --------------------------------------------------------- |
| The ID is new                         | A solid appears at `from` and moves to `x`, `y`           |
| The ID has another position           | The solid moves there from its current position and speed  |
| The ID has another class or thickness | Colors change at once, the thickness follows a spring     |
| The ID is missing                     | The solid leaves as its last `exit` says                  |

An ID therefore stands for an object and not for a place. In the jobs illustration the third job that
a worker takes is `w3` on the worker and `w3` in the completed pile, so it moves from one to the
other. The message in the queue is a different object, `q42`, because the queue keeps it until the
worker acknowledges it.

`exit` has four values:

| Value     | What the reader sees                                                                        |
| --------- | ------------------------------------------------------------------------------------------- |
| not set   | It fades                                                                                    |
| `'none'`  | It is gone in the next frame, because another object takes its place                        |
| `'drop'`  | It moves 46 px down and fades                                                               |
| `'cut'`   | It is cut from corner to corner, the halves move 10 px apart, and both are gone after 450 ms |

## Motion

There are no durations and no easing curves. Each solid has five springs: `x`, `y`, the height above
its resting place, the thickness, and the opacity. A spring has a target that can change in any
frame.

```ts
this.m += (this.to - this.m) * Math.min(1, this.lag * h);
this.s += ((this.m - this.v) * this.w * this.w - 2 * this.zeta * this.w * this.s) * h;
this.v += this.s * h;
```

The first line smooths the target. The other two pull the value toward the smoothed target. Without
the first line a solid would start at full acceleration, which looks like a jerk. The spring is
calculated in steps of at most 4 ms, so a display with 60 Hz and one with 120 Hz show the same
movement.

| Movement                                      | `w`, `zeta`, `lag` | Time until it is within 1 px |
| --------------------------------------------- | ------------------ | ---------------------------- |
| Position, 61 px, one place in the queue       | 25, 1, 17          | 365 ms                       |
| Position, 400 px                              | 25, 1, 17          | 481 ms                       |
| Opacity, from 0 to 1                          | 30, 1, 60          | 208 ms until it is at rest   |
| Thickness of a button, from 6 px to 0         | 34, 0.5, 60        | 176 ms to within 0.2 px      |

Seven times the distance takes a third more time. Only the thickness uses `zeta` below 1 and swings
past its target.

Two movements are calculated from the position, so no illustration has to describe them:

- **Lift.** A solid rises by 0.3 px for every pixel that is left beyond the first 5, up to 13 px. It
  comes down before it arrives.
- **Landing.** When a solid touches down, its thickness gets a speed of minus 60 px per second. A
  body of 4 px gives way to 3.1 px and is back after 230 ms.

## Solids

A solid is a face, a left side, a bottom side and a shadow. The geometry is the one of the logo: 45
degree cuts, two visible sides, and a gap of 1.5 px between the face and its sides.

`shape(w, h, a, b, c, d)` returns an outline with cuts at the top right, bottom right, bottom left
and top left. `sides(outline, t)` finds the edges that look down or to the left and extrudes each by
`t` px along the diagonal. The payment is an octagon and the timer a flag, and neither needs drawing
code of its own.

`x` and `y` are the position of the face when the solid rests. Height moves the face up and to the
right by the same number of pixels. The shadow moves down and to the left and appears during the
first 5 px of lift.

`fill` covers a share of the face with an inverted copy. The copy grows from the bottom left corner,
and its edge runs at 45 degrees. A running job shows its progress this way. Its number stays readable
because the copy contains the number in the opposite color.

## Paint order

SVG paints elements in document order. The view calls `put` from back to front, and `Cast` moves an
element only when its position in the document is wrong.

A solid that is more than 2.5 px above its resting place belongs to `cast.fly`, a layer above
everything that rests. It returns to its own layer when it lands. A solid with `low: true` stays in
its layer, for example the email that has to pass behind the worker.

## Flat marks

`Pen` draws the floor, the labels and the timeline. Between `begin()` and `end()` the view calls
`path`, `poly`, `text`, `well` and `pit` in the same order each frame. The pen reuses the elements of
the previous frame, changes the attributes that differ, and removes what is left over.

`pit` draws a recess with its top and right walls visible, the opposite of the two sides of a solid.

## The clock

| `rate(state)` | Meaning                                                                             |
| ------------- | ----------------------------------------------------------------------------------- |
| `1`           | Real time                                                                           |
| `16`          | Fast forward, for example while a lease of 60 seconds runs out                       |
| `0`           | Nothing is scheduled. The loop stops after the last movement                        |

The engine changes the speed over several frames and passes it to the view as `warp`. Above 1.5 the
view writes "Fast forward" on the floor. The jobs view returns to real time 1.3 seconds before the
message goes back to the queue, so the reader sees the lease expire and the second of grace.

The speed control has three settings: 1, ½ and ¼. It slows the model and the springs equally. A
frame counts for at most 50 ms, so a tab that was in the background continues where it stopped.

## The page

`page.ts` writes the HTML at build time. The SVG is hidden from assistive technology, and HTML
elements carry the meaning:

- **Controls** are buttons. A button that belongs to a solid lies over it, has at least 44 px on each
  side and an `aria-label` that names the action and the object.
- **Facts** are sentences. The live region receives them together after 600 ms, so ten quick presses
  do not interrupt the screen reader ten times. The event log keeps the whole run.
- **Symbols** in a sentence use the outline and the class of the object on the stage. A pointer over
  a symbol lifts the objects of that kind.
- **Goals** are predicates on the state. The reader can meet them in any order.

With `prefers-reduced-motion` every spring jumps to its target. The model, the sentences and the
timeline do not change, and one frame of 1.6 seconds gives the same drawing as 100 frames of 16 ms.

`tools/stills.mjs` runs each model to a fixed moment and stores the drawing at 744 px and 358 px. The
page contains both. The script hides them when it starts.

A view receives the width of the stage in pixels and draws for it. Nothing is scaled, so text has the
same size on a phone. Below 600 px the queue turns a corner and the worker moves to the second row.

## Add an illustration

The print queue in the picture above has 132 lines in four files.

1. Write the rules in `src/print.model.ts`. This is the part that decides something:

   ```ts
   /** The printer takes the oldest document. */
   const take = (s: Print): Print => {
     if (s.busy || !s.line.length) return s;
     const [n, ...line] = s.line;
     return note({ ...s, line, busy: { n, endAt: s.t + PRINT } }, 'taken', n);
   };
   export function advance(s: Print, t: number): Print {
     while (s.busy && s.busy.endAt <= t) s = finish({ ...s, t: s.busy.endAt });
     return t > s.t ? { ...s, t } : s;
   }
   ```

2. Test the rules in `print_test.ts` before you draw anything. Test the order of events, and test that
   the size of the clock steps does not change the result.

3. Draw the state in `src/print.view.ts`. One document keeps one ID, so it moves from the queue to
   the printer and to the tray:

   ```ts
   const doc = (n: number, x: number, look: Partial<Look>) =>
     cast.put(cards, 'd' + n, { x, y, p: SLIP, n, c: 'wait', from: [20, 30], ...look });

   if (s.busy) {
     const left = (s.busy.endAt - s.t) / PRINT;
     doc(s.busy.n, printer + 10, { c: 'run', fill: 1 - left });
   }
   s.line.forEach((n, i) => doc(n, printer - 70 - i * 61, {}));
   ```

4. Write the steps, the goals and the symbols in `src/print.page.ts`, and connect the model to the
   view in `src/print.main.ts`:

   ```ts
   mount(document.getElementById('print')!, { start, send, advance }, printView);
   ```

5. Build and test it:

   ```sh
   node tools/build.mjs print        # writes print.embed.html
   deno test -A --no-lock print_test.ts
   ```

The script of this example is 5.0 KB with the engine.

Before an illustration goes into a page, check these points:

- [ ] Every constant in the model has a source file in the README, or is listed as a simplification.
- [ ] The drawing can be understood without the text beside it.
- [ ] Each state differs by more than its color: outline, height, symbol or text.
- [ ] Every label fits at 358 px, in both themes, with the longest value.
- [ ] `tools/check.mjs` passes for the new ID.

## Tests

| Test                 | What it checks                                                                                                        |
| -------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `<id>_test.ts`       | The rules, with 300 random runs for each model: no order, item or payment is lost                                      |
| `view_test.ts`       | The drawings on a small fake DOM: what is visible, in which order things move, and that the loop stops                 |
| `tools/check.mjs`    | In Chromium at 744, 358 and 320 px: frame time, fixed page height, size of the targets, keyboard, live region, reduced motion, no JavaScript |
| `tools/hands.mjs`    | Mouse, touch, dragging the clock and the theme switch                                                                  |

Each figure has a `sim` object for tests and pictures. `sim.run(1600)` moves the illustration forward
by 1.6 seconds without waiting, and `sim.act({ k: 'order' })` presses a button.

## Cost

The busiest moment has 35 moving solids. In all three illustrations the script takes at most 0.5 ms
per frame at the median and 1.5 ms at p99. On a processor slowed down four times it takes at most
1.7 ms and 5.0 ms. The README of the samples has the full measurements and the comparison with
Motion, Rive and canvas.

The time grows with the number of solids. 160 moving solids take 3.1 ms per frame, 600 take 6.8 ms.
An illustration with more than about 200 objects should group them, as the long queue does with its
`+10` plate.

## Limits

- Firefox, Safari and real phones are not tested. The checks ran in headless Chromium.
- No screen reader was used. The checks read the live region and the names of the controls.
- `sides` draws each edge on its own. An outline with a notch on its left or lower side would show
  sides that should be hidden.
- There is no collision. Two solids at the same position overlap, and the view has to place them.
- The constants in the models are copies. A changed default in a package does not fail a test yet.
- Each of the three embeds contains its own copy of the engine. One script for all three is 19.8 KB,
  compared with 29.5 KB for three embeds.

## Making it a package

The engine stays in the documentation until these conditions are met:

1. A second consumer needs it, for example the dashboard or the slides.
2. `Look` and `View` have stayed the same through two more illustrations.
3. The checks pass in Firefox and Safari.
4. The constants of a model are imported or compared with the package that defines them.

A package would contain `engine.ts`, `shape.ts` and `types.ts`. `plan.ts` belongs to two of the
illustrations. `page.ts` would be replaced by Preact components that render the same HTML on the
server, with `mount` called when the figure comes near the viewport. The models stay next to the
pages that use them.
