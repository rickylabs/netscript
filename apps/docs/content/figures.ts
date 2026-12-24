import type { List, Nodes, RootContent } from 'mdast';
import { parse, toSteps } from './diagrams/mod.ts';
import { figureHtml } from './diagrams/view/figure.ts';
import { lineOf, type Page } from './page.ts';
import type { PassContext } from './site.ts';
import { page as jobs } from '../client/drawings/jobs.page.ts';
import { page as workflow } from '../client/drawings/workflow.page.ts';
import { page as stream } from '../client/drawings/stream.page.ts';
import { css, html } from '../client/drawings/page.ts';
import jobsShots from '../client/drawings/jobs.shots.json' with { type: 'json' };
import workflowShots from '../client/drawings/workflow.shots.json' with { type: 'json' };
import streamShots from '../client/drawings/stream.shots.json' with { type: 'json' };

const drawings = [[jobs, jobsShots], [workflow, workflowShots], [stream, streamShots]] as const;
export const drawingCss: string = drawings.map(([page]) => css(page)).join('\n');

declare module 'mdast' {
  interface ListData {
    figure?:
      | { diagram: string }
      | { html: string; assets: string; height: number };
  }
}

function list(rows: string[][]): List {
  return {
    type: 'list',
    ordered: true,
    start: 1,
    children: rows.map((row) => ({
      type: 'listItem',
      spread: true,
      children: row.map((value) => ({ type: 'paragraph', children: [{ type: 'text', value }] })),
    })),
  };
}

/** The list is the Markdown copy. Only the HTML renderer reads its drawing. */
export async function prepareFigures(
  pages: readonly Page[],
  context: PassContext,
): Promise<readonly Page[]> {
  const prepared: Page[] = [];
  for (const page of pages) {
    const used = new Set<string>();
    const convert = async (node: Nodes): Promise<Nodes> => {
      if ('children' in node) {
        return { ...node, children: await Promise.all(node.children.map(convert)) } as Nodes;
      }
      if (node.type !== 'code') return node;
      try {
        if (node.lang === 'mermaid') {
          const diagram = parse(node.value);
          const steps = toSteps(diagram);
          if (steps.length === 0) throw new Error('The diagram has no steps.');
          const result = list(
            steps.map(
              ({ group, title, detail, next }) => [
                [group?.text, title.text].filter(Boolean).join(': '),
                ...detail.map((line) => line.text),
                ...next.map(({ label, to }) =>
                  [label.text, '→', to.text].filter(Boolean).join(' ')
                ),
              ],
            ),
          );
          result.data = { figure: { diagram: await figureHtml(diagram) } };
          return result;
        }
        if (node.lang === 'drawing') {
          const id = node.value.trim();
          const pair = drawings.find(([p]) => p.id === id);
          if (!pair || used.has(id)) throw new Error('Use jobs, workflow or stream once per page.');
          used.add(id);
          const [p, shots] = pair;
          const result = list(
            p.steps.map(
              (step) => [
                step.name,
                step.text.replace(/<\/p><p>/g, ' ').replace(/<\/?p>| \{\w+\}/g, ''),
              ],
            ),
          );
          result.data = {
            figure: {
              html: html(p, shots),
              assets: new URL('drawings/', context.baseUrl).pathname,
              height: p.h[0] + p.hc + 440,
            },
          };
          return result;
        }
      } catch (error) {
        context.problems.add(page.file, lineOf(node), String(error));
      }
      return node;
    };
    const blocks = await Promise.all(
      page.blocks.map(async (block) => ({
        ...block,
        nodes: await Promise.all(block.nodes.map(convert)) as RootContent[],
      })),
    );
    prepared.push({ ...page, blocks });
  }
  return prepared;
}
