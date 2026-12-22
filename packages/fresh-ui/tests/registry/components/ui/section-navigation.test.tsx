import { assertEquals, assertMatch, assertStringIncludes } from '@std/assert';
import { render } from 'npm:preact-render-to-string@^6.8.4';
import type { VNode } from 'preact';
import { useRef } from 'preact/hooks';
import { AnchorNav } from '../../../../registry/components/ui/anchor-nav.tsx';
import { useSectionNavigation } from '../../../../registry/lib/section-navigation.ts';

function UnmountedNavigation(): VNode {
  const root = useRef<HTMLElement | null>(null);
  const state = useSectionNavigation(root, 'a[href]', {
    defaultCurrentId: 'first',
    currentId: 'second',
    observe: true,
  });
  return <span>{state.currentId}:{state.currentLabel}:{String(state.scrolled)}</span>;
}

Deno.test('section navigation accepts an unattached root without claiming a measurement', () => {
  assertEquals(render(<UnmountedNavigation />), '<span>second::false</span>');
});

Deno.test('observed AnchorNav preserves native links and marks only the accepted fragment', () => {
  const html = render(
    <AnchorNav observe currentId='my section'>
      <AnchorNav.Link href='#other'>Other</AnchorNav.Link>
      <AnchorNav.Link href='#my%20section'>Current</AnchorNav.Link>
    </AnchorNav>,
  );
  assertMatch(html, /^<nav\b[^>]* aria-label="Sections"/);
  assertStringIncludes(html, 'data-state="rest"');
  const links = html.match(/<a\b[^>]*>/g) ?? [];
  assertEquals(links.length, 2);
  assertEquals(links[0]?.includes('aria-current'), false);
  assertStringIncludes(links[1] ?? '', 'href="#my%20section"');
  assertStringIncludes(links[1] ?? '', 'aria-current="location"');
});
