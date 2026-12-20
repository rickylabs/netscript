import { NETSCRIPT_ICONS } from '@registry/lib/netscript-icons.ts';
import type { VNode } from 'preact';

/** Reuse the header's icon paths without shipping the entire registry to the island. */
export function ExplorerIcons(): VNode {
  return (
    <svg width='0' height='0' aria-hidden='true' style='position:absolute'>
      <defs>
        {[
          'globe',
          'bot',
          'code',
          'server',
          'file',
          'workflow',
          'queue',
          'search',
          'link',
          'branch',
          'package',
          'plug',
        ].map((name) => (
          <symbol
            key={name}
            id={'ex-' + name}
            viewBox='0 0 24 24'
            fill='none'
            stroke='currentColor'
            stroke-width='1.8'
          >
            {(NETSCRIPT_ICONS.glyphs[name] as readonly string[]).map((d) => <path key={d} d={d} />)}
          </symbol>
        ))}
      </defs>
    </svg>
  );
}
