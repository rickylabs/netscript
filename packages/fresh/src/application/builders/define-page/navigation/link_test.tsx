import { assertEquals } from '@std/assert';
import { type FreshLinkAttributes, getLinkProps } from './link.tsx';

Deno.test('typed links forward native anchor attributes and preserve explicit client navigation', () => {
  const props = getLinkProps({
    to: { routePattern: '/docs' },
    role: 'doc-noteref',
    target: '_blank',
    rel: 'noreferrer',
    download: 'guide.pdf',
    'f-client-nav': false,
  });
  const element = <a {...props}>Guide</a>;
  assertEquals(element.props.href, '/docs');
  assertEquals(element.props.role, 'doc-noteref');
  assertEquals(element.props.target, '_blank');
  assertEquals(element.props.download, 'guide.pdf');
  assertEquals(props['f-client-nav'], false);
  assertEquals(getLinkProps({ to: { routePattern: '/' } })['f-client-nav'], true);
});

const roles = [
  'link',
  'button',
  'checkbox',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'radio',
  'switch',
  'tab',
  'treeitem',
  'doc-backlink',
  'doc-biblioref',
  'doc-glossref',
  'doc-noteref',
] as const satisfies readonly NonNullable<FreshLinkAttributes['role']>[];

Deno.test('only the native anchor roles are available on typed links', () => {
  type Extra = Exclude<NonNullable<FreshLinkAttributes['role']>, typeof roles[number]>;
  const exhaustive: [Extra] extends [never] ? true : false = true;
  assertEquals(exhaustive, true);
});
