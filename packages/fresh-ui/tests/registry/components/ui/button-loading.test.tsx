import { assert, assertEquals, assertMatch, assertStrictEquals } from '@std/assert';
import { render } from 'npm:preact-render-to-string@^6.8.3';
import { Button } from '../../../../registry/components/ui/button.tsx';
import { IconButton } from '../../../../registry/components/ui/icon-button.tsx';

interface ElementLike {
  type: unknown;
  props: Record<string, unknown>;
}

function rootTag(html: string): string {
  return html.match(/^<(?:button|a)\b[^>]*>/)?.[0] ?? '';
}

function activate(element: unknown): { prevented: boolean } {
  // The package's precompiled JSX lowercases event props on intrinsic elements.
  const { onclick, onClick } = (element as ElementLike).props;
  const handler = (onclick ?? onClick) as (event: Event) => void;
  const event = new Event('click', { cancelable: true });
  handler(event);
  return { prevented: event.defaultPrevented };
}

Deno.test('a busy button stays focusable: aria-disabled and aria-busy, never native disabled', () => {
  const tag = rootTag(render(<Button loading type='submit'>Save</Button>));
  assert(!/\sdisabled(?:[\s=>])/.test(tag), `busy button must not be disabled: ${tag}`);
  assertMatch(tag, /aria-disabled="true"/);
  assertMatch(tag, /aria-busy="true"/);
  assertMatch(tag, /data-state="loading"/);
  // A busy submit button must not submit its form a second time.
  assertMatch(tag, /type="button"/);
});

Deno.test('a busy button ignores activation without calling the caller handler', () => {
  let calls = 0;
  const busy = Button({ loading: true, onClick: () => calls++, children: 'Save' });
  assertStrictEquals(activate(busy).prevented, true);
  assertStrictEquals(calls, 0);

  const idle = Button({ onClick: () => calls++, children: 'Save' });
  assertStrictEquals(activate(idle).prevented, false);
  assertStrictEquals(calls, 1);
});

Deno.test('disabled still disables natively, with or without loading', () => {
  for (const loading of [false, true]) {
    const tag = rootTag(render(<Button disabled loading={loading} type='submit'>Save</Button>));
    assertMatch(tag, /\sdisabled(?:[\s=>])/, tag);
    assertMatch(tag, /type="submit"/);
    assert(!tag.includes('aria-disabled'), tag);
  }
});

Deno.test('an idle button keeps its type and caller ARIA state', () => {
  const tag = rootTag(
    render(<Button type='submit' aria-disabled='true'>Save</Button>),
  );
  assertMatch(tag, /type="submit"/);
  assertMatch(tag, /aria-disabled="true"/);
  assert(!tag.includes('aria-busy'), tag);
});

Deno.test('a busy or disabled link ignores activation and drops its href', () => {
  let calls = 0;
  for (const state of [{ loading: true }, { disabled: true }]) {
    const link = Button({
      type: 'link',
      href: '/next',
      onClick: () => calls++,
      children: 'Next',
      ...state,
    });
    const props = (link as unknown as ElementLike).props;
    assertStrictEquals(props.href, undefined);
    assertStrictEquals(props['aria-disabled'], 'true');
    assertStrictEquals(activate(link).prevented, true);
  }
  assertStrictEquals(calls, 0);
});

Deno.test('the loading spinner replaces the leading icon in the spinner part', () => {
  const html = render(<Button loading icon={<svg data-icon='lead' />}>Save</Button>);
  assert(!html.includes('data-icon="lead"'), 'the icon is swapped out while busy');
  assertMatch(html, /data-part="spinner"[^>]*>\s*<span[^>]*class="ns-spinner"/);
  const iconButton = rootTag(render(<IconButton label='Refresh' icon='↻' loading />));
  assertMatch(iconButton, /aria-busy="true"/);
  assert(!/\sdisabled(?:[\s=>])/.test(iconButton), iconButton);
});

Deno.test('button and spinner CSS size the spinner like the icon it replaces', async () => {
  const buttonCss = await Deno.readTextFile(
    new URL('../../../../registry/components/ui/button.css', import.meta.url),
  );
  const spinnerCss = await Deno.readTextFile(
    new URL('../../../../registry/components/ui/spinner.css', import.meta.url),
  );
  assertMatch(
    buttonCss,
    /\.ns-btn \.ns-spinner \{[^}]*width: var\(--ns-size-icon-md, 16px\);[^}]*height: var\(--ns-size-icon-md, 16px\);/,
  );
  assertMatch(
    buttonCss,
    /\.ns-btn\[data-size='sm'\] \.ns-spinner \{[^}]*width: var\(--ns-size-icon-sm, 16px\);[^}]*height: var\(--ns-size-icon-sm, 16px\);/,
  );
  assertMatch(spinnerCss, /\.ns-spinner \{[^}]*box-sizing: border-box;/);
  const forced = spinnerCss.match(/@media \(forced-colors: active\) \{([\s\S]*?)\n\}/)?.[1] ?? '';
  for (
    const declaration of [
      'forced-color-adjust: none;',
      'border-color: Canvas;',
      'border-top-color: ButtonText;',
      'border-right-color: ButtonText;',
    ]
  ) {
    assert(forced.includes(declaration), `forced-colors spinner must declare ${declaration}`);
  }
  assertEquals(forced.includes('.ns-spinner'), true);
});
