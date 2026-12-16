import { assertEquals, assertMatch, assertStrictEquals, assertStringIncludes } from '@std/assert';
import { render } from 'npm:preact-render-to-string@^6.8.3';
import { MinimalNode } from '../../../_fixtures/minimal-dom.ts';
import { NotificationToast } from '../../../../registry/islands/NotificationToast.tsx';
import type { Select } from '../../../../registry/components/ui/select.tsx';
import { Spinner } from '../../../../registry/components/ui/spinner.tsx';
import { Switch } from '../../../../registry/components/ui/switch.tsx';
import type { Toc } from '../../../../registry/components/ui/toc.tsx';

type MustBeNever<T extends never> = T;
type _SwitchOwnsSemantics = MustBeNever<
  Extract<'role' | 'type', keyof Parameters<typeof Switch>[0]>
>;
type _NativeSelect = MustBeNever<Extract<'role', keyof Parameters<typeof Select>[0]>>;
type _TocDestination = MustBeNever<Extract<{ children: string }, Parameters<typeof Toc.Item>[0]>>;

Deno.test('minimal DOM removes only the current child and tolerates a second removal', () => {
  const parent = new MinimalNode(1);
  const sibling = new MinimalNode(1);
  const text = new MinimalNode(3, 'text');
  parent.appendChild(text);
  parent.appendChild(sibling);
  text.remove();
  text.remove();
  assertStrictEquals(text.parentNode, null);
  assertEquals(parent.childNodes.length, 1);
  assertStrictEquals(parent.childNodes[0], sibling);
  assertStrictEquals(sibling.parentNode, parent);
  parent.appendChild(text);
  assertStrictEquals(text.parentNode, parent);
  assertEquals(text.data, 'text');
});

Deno.test('notification announcements distinguish normal and urgent updates', () => {
  for (const severity of ['info', 'success', 'warning', 'urgent'] as const) {
    const html = render(<NotificationToast title='Update' severity={severity} />);
    assertEquals(html.match(/ role="(?:alert|status)"/g), [
      severity === 'urgent' ? ' role="alert"' : ' role="status"',
    ]);
    assertStringIncludes(html, 'Update');
  }
  assertStringIncludes(render(<Spinner label='Loading' />), 'role="status"');
  assertStringIncludes(render(<Spinner />), 'aria-hidden="true"');
});

Deno.test('native switch forwards form association, name and checked state', () => {
  const html = render(<Switch checked form='settings' name='enabled'>Updates</Switch>);
  const control = html.match(/<input\b[^>]*>/)?.[0] ?? '';
  for (const attr of ['type="checkbox"', 'role="switch"', 'form="settings"', 'name="enabled"']) {
    assertStringIncludes(control, attr);
  }
  assertMatch(control, / checked\b/);
});
