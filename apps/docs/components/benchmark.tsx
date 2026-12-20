import type { VNode } from 'preact';
import { receipts } from '../content/benchmarks.ts';
import { headingId, type Page, textOf } from '../content/page.ts';
import Dashboard from '../islands/Dashboard.tsx';
import { Markdown } from './markdown.tsx';

/** The headings and method come from the manual, including its stable fragment identifiers. */
export function Benchmark({ page }: { page: Page }): VNode {
  const blocks = page.blocks;
  const sections = blocks.flatMap(({ role, nodes }, i) =>
    role === 'section' && nodes[0].type === 'heading'
      ? [{ title: textOf(nodes), id: headingId(nodes[0]), note: textOf(blocks[i + 1].nodes) }]
      : []
  );
  const method = blocks.findIndex((b) => b.role === 'section' && textOf(b.nodes) === 'Method');
  return (
    <article data-benchmarks=''>
      <div class='intro'>
        <Markdown nodes={blocks[0].nodes} />
        <Markdown nodes={blocks[1].nodes} />
      </div>
      <Dashboard data={receipts} sections={sections.slice(0, -1)} />
      <section class='method'>
        <div class='intro'>
          <Markdown nodes={blocks[method].nodes} />
          <Markdown nodes={blocks[method + 1].nodes} />
        </div>
        <div class='facts'>
          {blocks.slice(method + 2).map((b) => <Markdown key={b.line} nodes={b.nodes} />)}
        </div>
      </section>
    </article>
  );
}
