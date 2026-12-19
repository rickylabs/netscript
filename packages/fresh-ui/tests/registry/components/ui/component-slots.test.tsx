import { assert, assertEquals, assertMatch, assertStringIncludes } from '@std/assert';
import { render } from 'npm:preact-render-to-string@^6.8.3';
import { Icon } from '../../../../primitives.tsx';
import { Badge } from '../../../../registry/components/ui/badge.tsx';
import { FieldGroup, FormField } from '../../../../registry/components/ui/form-field.tsx';
import { InlineNotice } from '../../../../registry/components/ui/inline-notice.tsx';
import { Input } from '../../../../registry/components/ui/input.tsx';
import { Item } from '../../../../registry/components/ui/item.tsx';
import { Switch } from '../../../../registry/components/ui/switch.tsx';
import { ToggleGroup } from '../../../../registry/components/ui/toggle-group.tsx';

/** Order of the named parts of one component in the markup. */
const parts = (html: string, scope: string): string[] =>
  [...html.matchAll(/<[a-z][^>]*>/g)].filter((tag) => tag[0].includes(`data-scope="${scope}"`))
    .map((tag) => /data-part="([^"]+)"/.exec(tag[0])?.[1] ?? '');

Deno.test('an input without an icon stays one bare native control', () => {
  for (const html of [render(<Input name='a' />), render(<Input name='a' iconStart={false} />)]) {
    assertMatch(html, /^<input\b[^>]*data-part="root"[^>]*>$/);
  }
});

Deno.test('icons in an input, a badge and a notice are hidden from screen readers', () => {
  const input = render(
    <Input name='q' iconStart={<Icon name='search' />} iconEnd={<Icon name='calendar' />} />,
  );
  assertEquals(parts(input, 'input'), ['frame', 'icon-start', 'root', 'icon-end']);
  assertEquals(input.match(/aria-hidden="true"[^>]*data-part="icon-(?:start|end)"/g)?.length, 2);
  const badge = render(<Badge iconStart={<Icon name='check' />}>Paid</Badge>);
  assertEquals(parts(badge, 'badge'), ['root', 'icon', 'dot', 'label']);
  assertMatch(badge, /<span[^>]*data-part="icon"[^>]*aria-hidden="true"/);
  assertEquals(parts(render(<Badge>Paid</Badge>), 'badge'), ['root', 'dot', 'label']);
});

Deno.test('a field keeps label, control, message and counter as direct children in reading order', () => {
  const html = render(
    <FormField label='Note' name='note' helpText='Optional' counter='0 / 500'>
      <Input name='note' />
    </FormField>,
  );
  assertEquals(parts(html, 'field'), ['root', 'label', 'control', 'description', 'counter']);
  const invalid = render(
    <FormField label='Code' name='code' error='Expired' counter={false}>
      <Input name='code' error />
    </FormField>,
  );
  assertEquals(parts(invalid, 'field'), [
    'root',
    'label',
    'control',
    'error-row',
    'error-icon',
    'error',
  ]);
  assertMatch(invalid, /data-part="error-icon"[^>]*><svg/);
});

Deno.test('a field group is a native fieldset that is named by its legend', () => {
  const html = render(
    <FieldGroup legend='Shipping' disabled>
      <FormField label='City' name='city'>
        <Input name='city' />
      </FormField>
    </FieldGroup>,
  );
  assertMatch(html, /^<fieldset\b[^>]* disabled\b[^>]*><legend\b[^>]*>Shipping<\/legend>/);
});

Deno.test('a notice draws its icon and shows actions and a named close button only when asked', () => {
  for (const variant of ['neutral', 'info', 'success', 'warning', 'destructive'] as const) {
    assertMatch(
      render(<InlineNotice variant={variant}>Text</InlineNotice>),
      /data-part="icon"[^>]*><svg/,
    );
  }
  const plain = render(<InlineNotice>Text</InlineNotice>);
  assert(!plain.includes('<button') && !plain.includes('data-part="actions"'));
  const html = render(
    <InlineNotice actions='Review' closeLabel='Hide' onClose={() => {}}>Text</InlineNotice>,
  );
  assertEquals(parts(html, 'inline-notice'), [
    'root',
    'icon',
    'body',
    'description',
    'actions',
    'close',
  ]);
  assertMatch(html, /<button type="button" aria-label="Hide"/);
});

Deno.test('counts and times follow their text, so they are read after it', () => {
  const group = render(
    <ToggleGroup label='Filter' items={[{ value: 'all', label: 'All', count: 0 }]} />,
  );
  assertMatch(group, /All<span[^>]*data-part="count"[^>]*>0<\/span>/);
  const item = render(
    <Item title='Maya' time='12m' actions={<button type='button'>Open</button>} />,
  );
  assertEquals(parts(item, 'item'), ['root', 'content', 'title', 'time', 'actions']);
});

Deno.test('the words of a switch stay out of its accessible name', () => {
  const html = render(<Switch textOn='Ein' textOff='Aus'>Priority</Switch>);
  assertMatch(html, /<span aria-hidden="true"[^>]*data-on="Ein"[^>]*data-off="Aus"/);
  assertStringIncludes(html, 'role="switch"');
  assert(!/>(?:Ein|Aus)</.test(html));
});
