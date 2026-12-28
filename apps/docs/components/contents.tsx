import { Icon } from '@netscript/fresh-ui/primitives';
import type { VNode } from 'preact';
import type { ManifestLane, ManifestNode } from '../../../tools/docs-site/manifest/contract.ts';

const SCOPE = '@netscript/';

/** The packages stand together under one name, which each of them would repeat. */
function groupPackages(nodes: ManifestNode[]): ManifestNode[] {
  const packages = nodes.filter(({ label }) => label.startsWith(SCOPE));
  if (!packages.length) return nodes;
  return [
    ...nodes.filter((node) => !packages.includes(node)),
    { label: 'Packages', order: 0, children: packages },
  ];
}

function holds(node: ManifestNode, path: string): boolean {
  return node.href === path || node.children.some((child) => holds(child, path));
}

/** The pages of a section of the documentation. The branch of the current page is open. */
export function Contents(
  { lane, path, url }: { lane: ManifestLane; path: string; url: (to: string) => string },
): VNode {
  const link = ({ label, href }: ManifestNode, name = label) => (
    <a
      href={url(href!)}
      aria-current={href === path ? 'page' : undefined}
      aria-label={label.startsWith(SCOPE) ? label : undefined}
    >
      {name.replace(SCOPE, '').replaceAll(' — ', ', ')}
    </a>
  );
  const list = (nodes: ManifestNode[], className?: string) => (
    <ul class={className}>
      {nodes.map((node) => (
        <li key={node.href ?? node.label}>
          {node.children.length
            ? (
              <details open={holds(node, path)}>
                <summary>
                  {node.label.replace(SCOPE, '')}
                  <Icon name='chevron-right' size={18} />
                </summary>
                {list(
                  node.href
                    ? [{ ...node, label: 'Overview', children: [] }, ...node.children]
                    : node.children,
                  'docs-strand',
                )}
              </details>
            )
            : link(node)}
        </li>
      ))}
    </ul>
  );
  const nodes = groupPackages(lane.children);
  // A current page at the top level has no strand of its own, so the whole list hangs on one.
  const isTop = nodes.some((node) => !node.children.length && node.href === path);
  return list(nodes, isTop ? 'docs-tree docs-strand' : 'docs-tree');
}
