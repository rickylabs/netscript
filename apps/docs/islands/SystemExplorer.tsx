import type { VNode } from 'preact';
import { useState } from 'preact/hooks';
import type { Explorer } from '../content/explorer-model.ts';
const clusters = [
  [385, 306, 107],
  [461, 104, 85],
  [708, 230, 138],
  [210, 143, 111],
  [409, 538, 97],
  [157, 374, 116],
  [705, 538, 115],
];
export default function SystemExplorer({ graph: { nodes, edges } }: { graph: Explorer }): VNode {
  const [selected, select] = useState(0);
  const node = nodes[selected];
  return (
    <div class='explorer'>
      <div class='network'>
        <svg viewBox='0 0 880 660' aria-label='Packages mentioned together in the documentation'>
          {clusters.map(([x, y, r]) => (
            <g key={x} class='orbit'>
              <circle cx={x} cy={y} r={r} />
              <circle cx={x} cy={y} r={r * .7} stroke-dasharray='2 6' />
            </g>
          ))}
          {edges.map(([a, b]) => {
            const start = nodes[a], end = nodes[b];
            const bend = (end.x - start.x) * .13;
            return (
              <path
                key={a + '-' + b}
                class={a === selected || b === selected ? 'active' : ''}
                d={`M${start.x} ${start.y}Q${(start.x + end.x) / 2} ${
                  (start.y + end.y) / 2 + bend
                } ${end.x} ${end.y}`}
              />
            );
          })}
          {nodes.map(({ id, x, y, label, reference }, i) => (
            <a
              href={reference}
              key={id}
              aria-label={id}
              aria-current={i === selected ? 'true' : undefined}
              onClick={(e) => {
                if (!e.metaKey && !e.ctrlKey) {
                  e.preventDefault();
                  select(i);
                }
              }}
            >
              <g transform={`translate(${x} ${y})`}>
                <title>{id}</title>
                <circle r={label ? 17 : 13} class='halo' />
                <circle r={i === selected ? 13 : label ? 9 : 6} />
                {i === selected && <circle r='5' class='core' />}
                {label && <text x={label[0]} y={label[1]}>{id.replace(/^plugin-/, '')}</text>}
              </g>
            </a>
          ))}
        </svg>
      </div>
      <section class='preview' aria-live='polite'>
        <div class='ns-eyebrow'>
          Package {String(selected + 1).padStart(2, '0')} / {nodes.length}
        </div>
        <h2>@netscript/{node.id}</h2>
        <p>{node.summary}</p>
        <a href={node.reference}>
          {node.id === 'bench' ? 'Benchmark tables' : 'Package reference'} ↗
        </a>
        {node.guide && <a href={node.guide.href}>{node.guide.title} ↗</a>}
      </section>
    </div>
  );
}
