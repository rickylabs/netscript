import { assert, assertEquals, assertMatch, assertStrictEquals } from '@std/assert';
import { render } from 'npm:preact-render-to-string@^6.8.4';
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
  // It stays the form's default button; its canceled click blocks implicit and repeat submission.
  assertMatch(tag, /type="submit"/);
});

Deno.test('a busy submit button cancels the click that implicit submission fires at it', () => {
  let calls = 0;
  const busy = Button({ type: 'submit', loading: true, onClick: () => calls++, children: 'Save' });
  assertStrictEquals((busy as unknown as ElementLike).props.type, 'submit');
  assertStrictEquals(activate(busy).prevented, true);
  assertStrictEquals(calls, 0);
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
  assertMatch(html, /data-part="spinner"[^>]*>\s*<span[^>]*class="ns-spinner ns-btn__spinner"/);
  const iconButton = rootTag(render(<IconButton label='Refresh' icon='↻' loading />));
  assertMatch(iconButton, /aria-busy="true"/);
  assert(!/\sdisabled(?:[\s=>])/.test(iconButton), iconButton);
});

Deno.test('button and spinner CSS give a default Icon and the spinner one icon slot', async () => {
  const buttonCss = await Deno.readTextFile(
    new URL('../../../../registry/components/ui/button.css', import.meta.url),
  );
  const spinnerCss = await Deno.readTextFile(
    new URL('../../../../registry/components/ui/spinner.css', import.meta.url),
  );
  for (
    const [selector, token, fallback] of [
      ['\\.ns-btn', 'md', 16],
      ["\\.ns-btn\\[data-size='sm'\\]", 'sm', 14],
      ["\\.ns-btn\\[data-size='lg'\\]", 'lg', 20],
    ] as const
  ) {
    assertMatch(
      buttonCss,
      new RegExp(
        `\\n${selector} \\{\\s*--ns-btn-icon: var\\(--ns-size-icon-${token}, ${fallback}px\\);`,
      ),
    );
  }
  assertMatch(
    buttonCss,
    /svg\[data-scope='icon'\]\[width='1em'\],\n\.ns-btn \.ns-btn__spinner \{[^}]*width: var\(--ns-btn-icon\);[^}]*height: var\(--ns-btn-icon\);/,
  );
  // Busy buttons keep pointer input so a repeat click cannot drop focus to <body>.
  assertMatch(
    buttonCss,
    /\.ns-btn:disabled,\n\.ns-btn\[aria-disabled='true'\]:not\(\[data-state='loading'\]\) \{\s*pointer-events: none;/,
  );
  assertEquals(buttonCss.match(/pointer-events: none/g)?.length, 1);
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

Deno.test('a lowercase handler spread cannot bypass the loading guard or run beside onClick', () => {
  const calls: string[] = [];
  const spread = { onclick: () => calls.push('native') };
  for (const variant of [{ type: 'button' as const }, { type: 'link' as const, href: '/next' }]) {
    const props = { ...variant, ...spread, children: 'Save' };
    assertStrictEquals(activate(Button({ ...props, loading: true })).prevented, true);
    assertStrictEquals(activate(Button(props)).prevented, false);
    const both = Button({ ...props, onClick: () => calls.push('primary') });
    assertStrictEquals(activate(both).prevented, false);
  }
  assertEquals(calls, ['native', 'primary', 'native', 'primary']);
});
