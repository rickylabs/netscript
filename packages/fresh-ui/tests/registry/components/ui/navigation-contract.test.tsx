import { assert, assertEquals, assertMatch, assertStringIncludes } from '@std/assert';
import { options } from 'preact';
import { render } from 'npm:preact-render-to-string@^6.8.4';
import { Button } from '../../../../registry/components/ui/button.tsx';
import { HoverCard } from '../../../../registry/components/ui/hover-card.tsx';
import { IconButton } from '../../../../registry/components/ui/icon-button.tsx';
import { NavigationMenu } from '../../../../registry/components/ui/navigation-menu.tsx';
import { Pagination } from '../../../../registry/components/ui/pagination.tsx';

type MustBeNever<T extends never> = T;
type InvalidIcon =
  & { label: string; icon: string }
  & (
    | { type: 'link' }
    | { type: 'submit'; href: string }
    | { type: 'button'; clientNav: boolean }
  );
type _InvalidIcon = MustBeNever<Extract<InvalidIcon, Parameters<typeof IconButton>[0]>>;
type InvalidPage = { current: true } | { disabled: false } | { state: 'hover' };
type _MissingHref = MustBeNever<Extract<InvalidPage, Parameters<typeof Pagination.Link>[0]>>;
type _MissingPrevious = MustBeNever<
  Extract<InvalidPage, Parameters<typeof Pagination.Previous>[0]>
>;
type _MissingNext = MustBeNever<Extract<InvalidPage, Parameters<typeof Pagination.Next>[0]>>;

Deno.test('IconButton keeps native form and accessible link attributes separate', () => {
  const submit = render(
    <IconButton type='submit' form='edit' name='intent' value='save' icon='+' label='Save' />,
  );
  assertMatch(submit, /^<button\b[^>]* type="submit"/);
  for (const attr of ['form="edit"', 'name="intent"', 'value="save"', 'aria-label="Save"']) {
    assertStringIncludes(submit, attr);
  }
  const link = render(
    <IconButton type='link' href='/help' target='_blank' rel='help' icon='?' label='Help' />,
  );
  assertMatch(link, /^<a\b[^>]* href="\/help"/);
  for (const attr of ['target="_blank"', 'rel="help"', 'aria-label="Help"']) {
    assertStringIncludes(link, attr);
  }
  assert(!link.includes('type="link"'));
});

Deno.test('pagination preserves enabled clicks and cancels disabled keys with or without href', () => {
  let calls = 0;
  const onClick = () => calls++;
  const current = Pagination.Link({ href: '/two', current: true, tabIndex: 1, onClick });
  const html = render(current);
  assertStringIncludes(html, 'aria-current="page"');
  assertStringIncludes(html, 'href="/two"');
  assertEquals(html.match(/ tabindex="[^"]*"/gi), [' tabindex="1"']);
  function click(props: object): Event {
    const handler: unknown = Reflect.get(props, 'onclick') ?? Reflect.get(props, 'onClick');
    assert(typeof handler === 'function');
    const event = new Event('click', { cancelable: true });
    handler(event);
    return event;
  }
  assertEquals(click(current.props).defaultPrevented, false);
  assertEquals(calls, 1);
  for (
    const link of [
      Pagination.Link({ disabled: true, onClick }),
      Pagination.Link({ disabled: true, tabindex: 1, onClick }),
      Pagination.Link({ state: 'disabled', href: '/secret', tabIndex: 0, onClick }),
      Pagination.Link({ disabled: true, ...{ onclick: onClick } }),
    ]
  ) {
    const markup = render(link);
    assert(!markup.includes('href='));
    assertStringIncludes(markup, 'role="link"');
    assertEquals(markup.match(/ tabindex="[^"]*"/gi), [' tabindex="-1"']);
    assertStringIncludes(markup, 'aria-disabled="true"');
    const event = click(link.props);
    assert(event.defaultPrevented && event.cancelBubble);
    assertEquals(calls, 1);
  }
});

Deno.test('an unavailable destination carries no handler of its own, so a server page can render it', () => {
  const previous = options.vnode;
  const handlers: string[] = [];
  options.vnode = (vnode) => {
    for (const [name, value] of Object.entries(vnode.props ?? {})) {
      if (/^on/i.test(name) && typeof value === 'function') handlers.push(name);
    }
    previous?.(vnode);
  };
  try {
    for (
      const unavailable of [
        () => <Pagination.Link disabled>2</Pagination.Link>,
        () => <Pagination.Previous disabled>Previous</Pagination.Previous>,
        () => <Pagination.Next state='disabled'>Next</Pagination.Next>,
        () => <Button type='link' href='/next' disabled>Next</Button>,
        () => <Button type='link' href='/next' loading>Next</Button>,
      ]
    ) {
      const markup = render(unavailable());
      assert(!markup.includes('href='), markup);
      assertStringIncludes(markup, 'aria-disabled="true"');
    }
  } finally {
    options.vnode = previous;
  }
  assertEquals(handlers, []);
});

Deno.test('site navigation marks a native destination and hover previews keep a named trigger', () => {
  const menu = render(
    <NavigationMenu
      label='Site'
      items={[{ id: 'docs', href: '/docs', label: 'Docs', current: true }]}
    />,
  );
  assertMatch(menu, /^<nav\b[^>]* aria-label="Site"/);
  assertMatch(menu, /<a\b(?=[^>]* href="\/docs")[^>]* aria-current="page"/);
  const card = render(
    <HoverCard triggerLabel='Profile' title='Guest' description='Visitor' open />,
  );
  assertMatch(card, /<button\b[^>]* aria-expanded="true"[^>]*>Profile<\/button>/);
  assertStringIncludes(card, 'role="region"');
  assertStringIncludes(card, 'Visitor');
});
