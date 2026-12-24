import type { VNode } from 'preact';
import { HUB_PATH } from '../content/hub-model.ts';
import { Mark } from './logo.tsx';

const REPOSITORY = 'https://github.com/rickylabs/netscript';

/** The groups of the footer of the landing page. */
const GROUPS = [
  ['Documentation', [
    ['Get started', '/quickstart/'],
    ['Guides', '/how-to/'],
    ['Architecture', '/explanation/architecture/'],
    ['Reference', '/reference/'],
  ]],
  ['Interface', [
    ['Theme builder', '/create/'],
    ['Components', '/design-system/components/'],
    ['Charts', '/reference/charts/'],
    ['Tutorials', '/tutorials/'],
  ]],
  ['Project', [
    ['GitHub', REPOSITORY],
    ['Packages on JSR', 'https://jsr.io/@netscript'],
    ['Benchmarks', '/benchmarks/'],
    ['Apache 2.0 license', `${REPOSITORY}/blob/main/LICENSE`],
  ]],
] as const;

export function Footer({ url }: { url: (to: string) => string }): VNode {
  return (
    <footer class='docs-foot' data-pagefind-ignore=''>
      <Mark class='docs-foot__mark' />
      {GROUPS.map(([title, links]) => (
        <nav key={title} aria-label={title}>
          <b>
            {title === 'Documentation' ? <a href={url(HUB_PATH)}>{title}</a> : title}
          </b>
          {links.map(([name, to]) => (
            <a key={name} href={to.startsWith('/') ? url(to) : to}>{name}</a>
          ))}
        </nav>
      ))}
    </footer>
  );
}
