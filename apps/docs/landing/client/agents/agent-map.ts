/** The parts of an agent. The signal goes from the one that you had to the one that you pick. */
import { AGENT_PARTS, type AgentPart } from '../../data/agents.ts';
import { press } from '../controls.ts';
import { calm } from '../motion.ts';
import { paintPieces, writeCommand } from '../paint.ts';
import { type Body, bridge, curve, disc, reach } from '../shapes.ts';

/** Half of the width of an arm. */
const ARM = 3.6;
/** An arm to something outside ends in front of it, as a call does. */
const GAP = 5;
/** The largest angle between an arm and the edge of its root. */
const ROOT = .66;
const SPEED = 620;
const SIGNAL_R = 5.6;
const TURN = Math.PI * 2;
/** The strand around the signal while it goes along an arm. */
const SWELL = 'M-27 0C-14 -3.4 -11 -9 0 -9C11 -9 14 -3.4 27 0C14 3.4 11 9 0 9C-11 9 -14 3.4 -27 0Z';

/** A piece of the way of the signal. `at` gets the share of it, and gives the direction too. */
interface Leg {
  readonly length: number;
  readonly onArm: boolean;
  at(share: number): readonly [x: number, y: number, angle: number];
}

const [AGENT, ...OTHERS] = AGENT_PARTS;
const partOf = (id: string): AgentPart => AGENT_PARTS.find((part) => part.id === id)!;
const bendOf = ({ outside, bend = 0 }: AgentPart): number => outside ? 0 : bend;

export function startAgentMap(figure: HTMLElement): void {
  const field = figure.querySelector<HTMLElement>('.agent-map__field')!;
  const buttons = [...field.querySelectorAll('button')];
  const name = figure.querySelector('.heading')!;
  const text = figure.querySelector('.agent-map__text p')!;
  const code = figure.querySelector('.field code')!;
  const drawing = field.querySelector('svg')!;
  drawing.innerHTML = '<path class="own"/><g></g><g transform="scale(0)">' +
    `<path class="own" d="${SWELL}"/></g><circle class="sig"/>`;
  const [arms, bodies, swell, signal] = drawing.children;

  const places = new Map<string, Body>();
  let current = AGENT;
  let place: readonly [number, number] = [0, 0];
  let frame = 0;

  /** The signal rests in the part that you picked, under its name. */
  function restOf({ id }: AgentPart): readonly [number, number] {
    const { x, y, r } = places.get(id)!;
    return [x, y + r * .6];
  }

  function putSignal([x, y]: readonly [number, number]): void {
    place = [x, y];
    signal.setAttribute('cx', x.toFixed(1));
    signal.setAttribute('cy', y.toFixed(1));
    signal.setAttribute('r', `${SIGNAL_R}`);
  }

  function lay(): void {
    const { clientWidth: width, clientHeight: height } = field;
    if (!width) return;
    const small = width < 560;
    const unit = small ? Math.min(width / 380, height / 396) : Math.min(width / 744, height / 400);
    for (const part of AGENT_PARTS) {
      const [x, y, r] = small ? part.narrow : part.wide;
      places.set(part.id, { x: x * width, y: y * height, r: r * unit });
    }
    drawArms();
    bodies.innerHTML = AGENT_PARTS.map(({ id, outside }) => {
      const body = places.get(id)!;
      return outside
        ? disc({ ...body, r: body.r + GAP }, 'gap') + disc(body, 'infra')
        : disc(body, 'own');
    }).join('');
    for (const button of buttons) {
      const { x, y, r } = places.get(button.value)!;
      Object.assign(button.style, {
        width: `${r * 2}px`,
        height: `${r * 2}px`,
        transform: `translate(${x - r}px,${y - r}px)`,
        fontSize: `${Math.max(14, Math.min(26, r * .4)).toFixed(1)}px`,
      });
    }
    if (!frame) putSignal(restOf(current));
  }

  /** Two arms that stand close to each other share the edge between them. */
  function drawArms(): void {
    const agent = places.get(AGENT.id)!;
    const around = OTHERS.map((part) => {
      const [line, length] = curve(agent, places.get(part.id)!, bendOf(part));
      const [x, y] = line(Math.min(1, agent.r / length));
      return { part, angle: Math.atan2(y - agent.y, x - agent.x) };
    }).sort((a, b) => a.angle - b.angle);
    const rootBetween = (first: number, second: number) => {
      const turn = around[second % around.length].angle - around.at(first)!.angle;
      return Math.min(ROOT, ((turn % TURN) + TURN) % TURN / 2);
    };
    arms.setAttribute(
      'd',
      around.map(({ part }, index) => {
        const body = places.get(part.id)!;
        const phi = [rootBetween(index, index + 1), rootBetween(index - 1, index)] as const;
        return part.outside
          ? reach(agent, { ...body, r: body.r - GAP + 1 }, ARM, phi)
          : bridge(agent, body, ARM, { bend: bendOf(part), phi });
      }).join(''),
    );
  }

  /** The way along the arm between the agent and a part, without the two bodies. */
  function armTo(part: AgentPart, outwards: boolean): Leg {
    const agent = places.get(AGENT.id)!;
    const body = places.get(part.id)!;
    const [line, length] = curve(agent, body, bendOf(part));
    const start = agent.r / length;
    const end = 1 - (body.r + (part.outside ? GAP : 0)) / length;
    const [from, to] = outwards ? [start, end] : [end, start];
    return {
      length: length * (end - start),
      onArm: true,
      at(share) {
        const [x, y, dx, dy] = line(from + (to - from) * share);
        return [x, y, Math.atan2(dy, dx) * 360 / TURN];
      },
    };
  }

  /** The signal goes back to the agent, and from there to the part that you picked. */
  function wayTo(from: AgentPart, to: AgentPart): Leg[] {
    const legs: Leg[] = [];
    let last = place;
    const goTo = ([x, y]: readonly number[]) => {
      const [startX, startY] = last;
      last = [x, y];
      legs.push({
        length: Math.hypot(x - startX, y - startY),
        onArm: false,
        at: (share) => [startX + (x - startX) * share, startY + (y - startY) * share, 0],
      });
    };
    const alongArm = (leg: Leg) => {
      goTo(leg.at(0));
      legs.push(leg);
      const [x, y] = leg.at(1);
      last = [x, y];
    };
    if (from !== AGENT) alongArm(armTo(from, false));
    if (to !== AGENT) alongArm(armTo(to, true));
    goTo(restOf(to));
    return legs;
  }

  function send(from: AgentPart, to: AgentPart): void {
    cancelAnimationFrame(frame);
    const legs = wayTo(from, to);
    let leg = 0;
    let share = 0;
    let last = performance.now();
    const step = (time: number) => {
      let distance = Math.min(.034, (time - last) / 1000) * SPEED;
      last = time;
      while (leg < legs.length && distance >= legs[leg].length * (1 - share)) {
        distance -= legs[leg].length * (1 - share);
        share = 0;
        leg++;
      }
      if (leg === legs.length) {
        frame = 0;
        swell.setAttribute('transform', 'scale(0)');
        return putSignal(restOf(current));
      }
      share += distance / legs[leg].length;
      const [x, y, angle] = legs[leg].at(share);
      putSignal([x, y]);
      const size = 1.25 * Math.min(1, share * 6 + .01, (1 - share) * 6 + .01);
      swell.setAttribute(
        'transform',
        legs[leg].onArm
          ? `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${angle.toFixed(1)}) ` +
            `scale(${size.toFixed(2)})`
          : 'scale(0)',
      );
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }

  function show(part: AgentPart): void {
    const before = current;
    current = part;
    press(buttons, part.id);
    name.textContent = part.name;
    text.textContent = part.text;
    const pieces = buttons.find(({ value }) => value === part.id)!.dataset.code;
    if (pieces) code.replaceChildren(...paintPieces(JSON.parse(pieces)));
    else writeCommand(code, part.code);
    if (before === part) return;
    if (calm.matches) putSignal(restOf(part));
    else send(before, part);
  }

  for (const [index, button] of buttons.entries()) {
    button.addEventListener('click', () => show(partOf(button.value)));
    button.addEventListener('keydown', (event) => {
      const steps: Record<string, number> = {
        ArrowRight: 1,
        ArrowDown: 1,
        ArrowLeft: -1,
        ArrowUp: -1,
      };
      if (!steps[event.key]) return;
      event.preventDefault();
      const next = buttons.at((index + steps[event.key]) % buttons.length)!;
      next.focus({ preventScroll: true });
      show(partOf(next.value));
    });
  }
  new ResizeObserver(lay).observe(field);
  document.fonts.ready.then(lay);
}
