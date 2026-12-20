import { Ranking } from '@netscript/charts/ranking';
import { Scatter } from '@netscript/charts/scatter';
import { Share } from '@netscript/charts/share';
import type { VNode } from 'preact';
import type { Block } from '../content/page.ts';
import { textOf } from '../content/page.ts';
import { Markdown } from './markdown.tsx';

/** Native disclosures also work with scripts disabled. Scatter supplies its own table. */
export function Benchmark({ block }: { block: Block }): VNode | null {
  const [heading, table] = block.nodes;
  if (heading.type !== 'paragraph' || table?.type !== 'table') return null;
  const kind = block.notes.benchmark;
  const title = textOf(heading.children);
  const [header, ...rows] = table.children;
  const columns = header.children.map((cell) => textOf(cell.children));
  const data = rows.map((row) => {
    const [name, ...values] = row.children.map((cell) => textOf(cell.children));
    const history = values.map(Number);
    if (!history.every(Number.isFinite) || history.length !== columns.length - 1) {
      throw new Error(`Invalid measurement for ${name} in ${title}`);
    }
    return { name, x: history[0], y: history.at(-1)!, history };
  });
  const focus = ({ name }: { name: string }): 1 | 2 | undefined =>
    name === 'NetScript-next' ? 1 : name === 'NetScript-stable' ? 2 : undefined;
  const format = { maximumFractionDigits: 3 };
  if (kind === 'scatter') {
    return (
      <Scatter
        title={title}
        data={data}
        name='name'
        focus={columns[0] === 'Stack' ? focus : undefined}
        x='x'
        y='y'
        xLabel={columns[1]}
        yLabel={columns[2]}
        format={format}
      />
    );
  }
  const range = kind === 'range';
  return (
    <div class='benchmark'>
      {kind === 'share'
        ? (
          <Share
            title={title}
            data={data}
            name='name'
            value='x'
            unit={columns[1]}
            format={format}
            form='bar'
          />
        )
        : (
          <Ranking
            title={title}
            data={data}
            name='name'
            value={range || kind === 'bump' ? 'y' : 'x'}
            history={kind === 'bump' ? (row) => row.history : undefined}
            format={format}
            before={range ? 'x' : undefined}
            labels={kind === 'bump'
              ? ['1 vCPU', '4 vCPU']
              : range
              ? [columns[1], columns[2]]
              : undefined}
            description={kind === 'bump' ? 'Requests/s at 4 vCPU' : range ? undefined : columns[1]}
            form={kind === 'bump' ? 'bump' : range ? 'range' : 'bars'}
            focus={data.some((row) => focus(row)) ? focus : undefined}
          />
        )}
      <details>
        <summary>Values for {title}</summary>
        <Markdown nodes={[table]} />
      </details>
    </div>
  );
}
