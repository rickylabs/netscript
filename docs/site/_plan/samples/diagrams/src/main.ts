// deno task draw writes a page with each example, or each file you name, at three widths, in both themes.
import { fit, parse, type Step, toSteps, toSvg } from './mod.ts';

const LIGHT = 'ink:#17181b;muted:#50545b;canvas:#f9f9f8;plate:#ffffff;well:#f1f1ef;line:#dcddd9;' +
  'edge:#b4b8b9;control:#85898f;wallT:#d3d5d2;wallR:#e0e1de;qL:#7c8188;qB:#b1b5b8;' +
  'sL:#c2380c;sB:#f58a66';
const DARK = 'ink:#f4f4f2;muted:#bfc3ca;canvas:#0f1113;plate:#1a1d21;well:#0a0b0d;line:#2a2f34;' +
  'edge:#4a5158;control:#737a84;wallT:#000000;wallR:#000000;qL:#6b727b;qB:#464c54;' +
  'sL:#ff8c63;sB:#a8401f';

const item = (step: Step): string => {
  const lines = [
    ...step.detail,
    ...step.next.map((n) => `${n.label ? `${n.label} ` : ''}→ ${n.to}`),
  ];
  const className = `${step.shape}${step.strong ? ' strong' : ''}`;
  return `<li class="${className}"><b>${step.title}</b>${
    lines.map((line) => `<p>${line}</p>`).join('')
  }</li>`;
};

const examples = new URL('../examples/', import.meta.url);
const files = [...Deno.readDirSync(examples)].map((entry) =>
  new URL(entry.name, examples).pathname
);
const bodies: string[] = [];
for (const file of Deno.args.length > 0 ? Deno.args : files.sort()) {
  const diagram = parse(await Deno.readTextFile(file));
  const name = file.split('/').pop()!;
  bodies.push(`<h2>${name}</h2>`);
  for (const width of [1128, 744, 358]) {
    const drawing = await fit(diagram, width);
    const list = `<ol class="steps">${toSteps(diagram).map(item).join('')}</ol>`;
    bodies.push(
      drawing
        ? `<div>${toSvg(drawing, name)}</div>`
        : width === 358
        ? list
        : `<p>No drawing fits ${width} px.</p>`,
    );
  }
}

const theme = (tokens: string) => tokens.split(';').map((pair) => `--${pair}`).join(';');
const css = await Deno.readTextFile(new URL('./page.css', import.meta.url));
await Deno.writeTextFile(
  new URL('../diagrams.html', import.meta.url),
  `<!doctype html><meta charset="utf-8"><title>Diagrams</title><style>${css}</style>${
    [LIGHT, DARK].map((t) => `<section style="${theme(t)}">${bodies.join('')}</section>`).join('')
  }`,
);
