import { assert, assertEquals, assertMatch, assertStringIncludes } from '@std/assert';
import { render } from 'npm:preact-render-to-string@^6.8.4';
import { Icon } from '../../../../primitives.tsx';
import { AlertDialog } from '../../../../registry/components/ui/alert-dialog.tsx';
import { Badge } from '../../../../registry/components/ui/badge.tsx';
import { Button } from '../../../../registry/components/ui/button.tsx';
import { FieldGroup, FormField } from '../../../../registry/components/ui/form-field.tsx';
import { InlineNotice } from '../../../../registry/components/ui/inline-notice.tsx';
import { Input } from '../../../../registry/components/ui/input.tsx';
import { Item } from '../../../../registry/components/ui/item.tsx';
import { ResponsiveTable } from '../../../../registry/components/ui/responsive-table.tsx';
import { Switch } from '../../../../registry/components/ui/switch.tsx';
import { ToggleGroup } from '../../../../registry/components/ui/toggle-group.tsx';

/** Order of the named parts of one component in the markup. */
const parts = (html: string, scope: string): string[] =>
  [...html.matchAll(/<[a-z][^>]*>/g)].filter((tag) => tag[0].includes(`data-scope="${scope}"`))
    .map((tag) => /data-part="([^"]+)"/.exec(tag[0])?.[1] ?? '');

/** Values that an application passes for nothing, for example from `condition && text`. */
const EMPTY = [undefined, null, false, ''] as const;

const alertDialog = (summary: string | false | null | undefined) => (
  <AlertDialog
    triggerLabel='Refund'
    title='Refund?'
    description='The customer gets an email.'
    actionLabel='Refund'
    summary={summary}
    defaultOpen
  >
    Details
  </AlertDialog>
);

Deno.test('an input without an icon stays one bare native control', () => {
  for (const icon of EMPTY) {
    assertMatch(
      render(<Input name='a' iconStart={icon} iconEnd={icon} />),
      /^<input\b[^>]*data-part="root"[^>]*>$/,
    );
  }
});

Deno.test('an empty slot renders no element, and zero is a value', () => {
  for (const empty of EMPTY) {
    assertEquals(parts(render(<Badge iconStart={empty}>Paid</Badge>), 'badge').length, 3);
    assert(!render(<Item title='Maya' time={empty} />).includes('data-part="time"'));
    const items = [{ value: 'all', label: 'All', count: empty }];
    assert(!render(<ToggleGroup label='Filter' items={items} />).includes('data-part="count"'));
    assert(!render(<InlineNotice actions={empty}>Text</InlineNotice>).includes('"actions"'));
    const group = render(<FieldGroup legend='A' description={empty}>B</FieldGroup>);
    assert(!group.includes('<p') && !group.includes('aria-describedby'));
    const field = <FormField label='A' name='a' error='No' counter={empty}>B</FormField>;
    assert(!render(field).includes('data-part="counter"'));
    assert(!render(alertDialog(empty)).includes('data-part="summary"'));
  }
  assert(!render(<InlineNotice icon={false}>Text</InlineNotice>).includes('data-part="icon"'));
  assertMatch(render(<InlineNotice icon=''>Text</InlineNotice>), /data-part="icon"[^>]*><svg/);
  const field = <FormField label='Note' name='note' counter={0}>Text</FormField>;
  assertMatch(render(field), /data-part="counter"[^>]*>0</);
  assertMatch(render(<Item title='Maya' time={0} />), /data-part="time"[^>]*>0</);
});

Deno.test('new variants, sizes and orientations reach the attributes that themes select', () => {
  for (const emphasis of ['subtle', 'strong', 'outline'] as const) {
    assertStringIncludes(
      render(<Badge emphasis={emphasis}>Paid</Badge>),
      `data-emphasis="${emphasis}"`,
    );
  }
  const button = render(<Button variant='link' size='xs'>Review</Button>);
  assertMatch(button, /data-variant="link"/);
  assertMatch(button, /data-size="xs"/);
  for (const orientation of ['vertical', 'horizontal'] as const) {
    const field = <FormField label='City' name='city' orientation={orientation}>Text</FormField>;
    assertStringIncludes(render(field), `data-orientation="${orientation}"`);
  }
});

Deno.test('a summary stands between the header and the body of an alert dialog', () => {
  const html = render(alertDialog('SO-10480'));
  const order = parts(html, 'alert-dialog');
  assert(order.indexOf('summary') > order.indexOf('header'), order.join(' '));
  assert(order.indexOf('summary') < order.indexOf('footer'), order.join(' '));
});

Deno.test('icons in an input, a badge and a notice are hidden from screen readers', () => {
  const input = render(
    <Input name='q' iconStart={<Icon name='search' />} iconEnd={<Icon name='calendar' />} />,
  );
  assertEquals(parts(input, 'input'), ['frame', 'icon-start', 'root', 'icon-end']);
  assertEquals(input.match(/aria-hidden="true"[^>]*data-part="icon-(?:start|end)"/g)?.length, 2);
  const badge = render(<Badge iconStart={<Icon name='check' />}>Paid</Badge>);
  assertEquals(parts(badge, 'badge'), ['root', 'icon', 'dot', 'label']);
  assertEquals(badge.includes('data-prefer-dot'), false);
  assertMatch(render(<Badge preferDot iconStart='!'>Late</Badge>), /data-prefer-dot="true"/);
  assertEquals(render(<Badge dot={false} preferDot>4</Badge>).includes('data-prefer-dot'), false);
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
    <FormField label='Code' name='code' helpText='Optional' error='Expired' counter='8 / 12'>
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
    'counter',
  ]);
  for (const part of ['error', 'counter']) {
    assertMatch(invalid, new RegExp(`id="code-${part}"[^>]*data-part="${part}"`));
  }
  assertMatch(html, /id="note-description"[^>]*data-part="description"/);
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
  assert(!html.includes('aria-describedby'));
  const described = render(<FieldGroup legend='Shipping' description='How it ships'>A</FieldGroup>);
  const id = /aria-describedby="([^"]+)"/.exec(described)?.[1];
  assert(id);
  assertStringIncludes(described, `<p id="${id}"`);
  const both = <FieldGroup legend='A' description='B' aria-describedby='more'>C</FieldGroup>;
  assertMatch(render(both), /aria-describedby="[^" ]+ more"/);
});

Deno.test('a field group says what is wrong with the whole group', () => {
  const html = render(
    <FieldGroup legend='Events' description='What to send' error='Select an event.'>A</FieldGroup>,
  );
  const [description, error] = /aria-describedby="([^" ]+) ([^" ]+)"/.exec(html)?.slice(1) ?? [];
  assertStringIncludes(html, `<p id="${description}"`);
  assertMatch(html, new RegExp(`<p id="${error}"[^>]*>Select an event\\.</p>`));
  assert(!render(<FieldGroup legend='Events' error=''>A</FieldGroup>).includes('error'));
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
  assertMatch(
    render(<InlineNotice onClose={() => {}}>A</InlineNotice>),
    /<button type="button" aria-label="Dismiss"/,
  );
});

Deno.test('counts and times follow their text, so they are read after it', () => {
  const group = render(
    <ToggleGroup label='Filter' items={[{ value: 'all', label: 'All', count: 0 }]} />,
  );
  assertMatch(group, /All<span[^>]*data-part="count"[^>]*>0<\/span>/);
  const item = render(
    <Item title='Maya' time='12m' chevron actions={<button type='button'>Open</button>} />,
  );
  assertEquals(parts(item, 'item'), ['root', 'content', 'title', 'time', 'actions', 'chevron']);
  assertMatch(item, /<span aria-hidden="true"[^>]*data-part="chevron"[^>]*><svg/);
});

Deno.test('the words of a switch stay out of its accessible name', () => {
  const html = render(<Switch textOn='Ein' textOff='Aus'>Priority</Switch>);
  assertMatch(html, /<span aria-hidden="true"[^>]*data-on="Ein"[^>]*data-off="Aus"/);
  assertStringIncludes(html, 'role="switch"');
  assert(!/>(?:Ein|Aus)</.test(html));
  assertMatch(render(<Switch>Priority</Switch>), /data-on="On"[^>]*data-off="Off"/);
});

Deno.test('a count needs no status dot', () => {
  assertEquals(parts(render(<Badge dot={false}>4</Badge>), 'badge'), ['root', 'label']);
  assertEquals(parts(render(<Badge>Paid</Badge>), 'badge'), ['root', 'dot', 'label']);
});

Deno.test('a hidden caption still names the table', () => {
  const table = (captionHidden: boolean) =>
    render(
      <ResponsiveTable
        columns={[{ key: 'name', label: 'Name', cell: (name: string) => name }]}
        rows={['Ada']}
        getRowKey={(name) => name}
        caption='People'
        captionHidden={captionHidden}
      />,
    );
  assertMatch(table(true), /<caption[^>]*data-hidden="true"[^>]*>People<\/caption>/);
  assert(!table(false).includes('data-hidden'));
});

Deno.test('a table highlights only the rows the app selects', () => {
  const table = (isRowSelected?: (name: string, index: number) => boolean) =>
    render(
      <ResponsiveTable
        columns={[{
          key: 'name',
          label: 'Name',
          cell: (name: string) => (
            <label>
              <input type='checkbox' checked />
              {name}
            </label>
          ),
        }]}
        rows={['Ada', 'Lin']}
        getRowKey={(name) => name}
        isRowSelected={isRowSelected}
      />,
    );
  assert(!table().includes('data-state'));
  const html = table((name, index) => name === 'Lin' && index === 1);
  assertEquals(html.match(/data-state="selected"/g)?.length, 1);
  assertMatch(html, /Ada[\s\S]*<tr[^>]*data-state="selected"[^>]*>[\s\S]*Lin/);
});

Deno.test('a table keeps its columns only when it is told to', () => {
  const table = (layout?: 'auto' | 'row' | 'stacked') =>
    render(
      <ResponsiveTable
        columns={[{ key: 'name', label: 'Name', cell: (name: string) => name }]}
        rows={['Ada']}
        getRowKey={(name) => name}
        layout={layout}
      />,
    );
  assertStringIncludes(table('row'), 'data-layout="row"');
  for (const html of [table(), table('auto'), table('stacked')]) assert(!html.includes('layout'));
});

Deno.test('every button of an alert dialog has a size', () => {
  const buttons = render(alertDialog('Total')).match(/<button\b[^>]*>/g) ?? [];
  assertEquals(buttons.length, 3);
  for (const button of buttons) assertStringIncludes(button, 'data-size="md"');
});
