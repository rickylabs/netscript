import { Icon } from '@netscript/fresh-ui/primitives';
import { Card } from '@registry/components/ui/card.tsx';
import { NETSCRIPT_MARKS, type NetscriptMarkName } from '@registry/lib/netscript-icons.ts';
import type { VNode } from 'preact';
import type { Block } from '../content/page.ts';
import { Markdown } from './markdown.tsx';

export function GuideFilter(): VNode {
  const label = 'Find a guide by task or package';
  return (
    <div class='guide-filter' hidden>
      <input type='search' aria-label={label} placeholder={label} />
      <p role='status' />
    </div>
  );
}

/** A group keeps its task links and its Explorer destination together when filtered. */
export function GuideGroup({ heading, body }: { heading: Block; body: Block }): VNode {
  const { mark, packages } = heading.notes;
  return (
    <section class='guide-group' data-packages={packages}>
      <Icon iconSet={NETSCRIPT_MARKS} name={mark as NetscriptMarkName} size={32} />
      <div>
        <Markdown nodes={heading.nodes} />
        <div class='guide-links'>
          <Markdown nodes={body.nodes} />
        </div>
      </div>
    </section>
  );
}

export function GuidePath({ block }: { block: Block }): VNode {
  return (
    <Card class='guide-path' interactive>
      <span>System path</span>
      <strong>{block.notes['system-path']}</strong>
      <Markdown nodes={block.nodes} />
    </Card>
  );
}
