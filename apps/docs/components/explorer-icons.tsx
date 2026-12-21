import { NETSCRIPT_ICONS, NETSCRIPT_MARKS } from '@registry/lib/netscript-icons.ts';
import type { VNode } from 'preact';

/** Reuse the header's icon paths without shipping the entire registry to the island. */
export function ExplorerIcons(): VNode {
  return (
    <svg width='0' height='0' aria-hidden='true' style='position:absolute'>
      <defs>
        {Object.entries(NETSCRIPT_MARKS.glyphs).map(([name, glyph]) =>
          glyph && 'paths' in glyph && (
            <symbol
              key={name}
              id={'ex-mark-' + name}
              viewBox={NETSCRIPT_MARKS.viewBox}
              fill='currentColor'
            >
              {glyph.paths.map((d, i) => <path key={d} d={d} fill={glyph.fills?.[i]} />)}
            </symbol>
          )
        )}
        {['file', 'search', 'link', 'plug'].map((name) => (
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
