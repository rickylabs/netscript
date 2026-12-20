import { assert, assertEquals, assertMatch } from '@std/assert';
import { render } from 'npm:preact-render-to-string@^6.8.3';
import { Facts } from '../../../../registry/components/ui/facts.tsx';
import { FilterForm } from '../../../../registry/components/ui/filter-form.tsx';
import { IconButton } from '../../../../registry/components/ui/icon-button.tsx';
import { Pagination } from '../../../../registry/components/ui/pagination.tsx';
import { Price, type PriceProps } from '../../../../registry/components/ui/price.tsx';
import { ProductCard } from '../../../../registry/components/ui/product-card.tsx';
import { Quantity, type QuantityProps } from '../../../../registry/components/ui/quantity.tsx';

/** Text of the markup, with one kind of space. */
const text = (html: string): string => html.replace(/<[^>]*>/g, '').replace(/\s/g, ' ');

/** Order of the named parts of one component in the markup. */
const parts = (html: string, scope: string): string[] =>
  [...html.matchAll(/<[a-z][^>]*>/g)].filter((tag) => tag[0].includes(`data-scope="${scope}"`))
    .map((tag) => /data-part="([^"]+)"/.exec(tag[0])?.[1] ?? '');

const buttons = (html: string): string[] =>
  [...html.matchAll(/<button[^>]*>/g)].map(([tag]) => tag);

Deno.test('a price follows the language and the smallest unit of its currency', () => {
  const price = (props: Partial<PriceProps>) =>
    text(render(<Price amount={22900} currency='USD' locale='en-US' {...props} />));
  assertEquals(price({}), '$229.00');
  assertEquals(price({ from: true }), 'From $229.00');
  assertEquals(
    price({ from: true, fromLabel: 'Ab', locale: 'de-DE', currency: 'EUR' }),
    'Ab 229,00 €',
  );
  assertEquals(price({ currency: 'JPY' }), '¥22,900', 'the yen has no smaller unit');
  assertEquals(price({ currency: 'KWD' }), 'KWD 22.900', 'the dinar has three decimals');
  assertEquals(price({ to: 39900 }), '$229.00 – $399.00');
  assertEquals(price({ to: 22900 }), '$229.00', 'a range without a span is one price');
  assertEquals(price({ amount: 0 }), '$0.00');
  assertEquals(price({ to: NaN }), '$229.00', 'an end that is no number does not break the page');
});

Deno.test('a product is one link with its picture, name, price and detail', () => {
  const html = render(
    <ProductCard href='/products/halo' image='/halo.svg' name='Halo' price='$229' detail='45 cm' />,
  );
  assertMatch(html, /^<a [^>]*href="\/products\/halo"/);
  assertEquals(html.match(/<a /g)?.length, 1);
  assertEquals(parts(html, 'product-card'), [
    'root',
    'picture',
    'image',
    'body',
    'name',
    'price',
    'detail',
  ]);
  assertMatch(html, /<img[^>]*alt(="")?[ />][^>]*loading="lazy"/, 'the name follows the picture');
  const plain = render(<ProductCard href='/products/oak' name='Oak stool' image={null} />);
  assertEquals(parts(plain, 'product-card'), ['root', 'picture', 'body', 'name']);
  assertMatch(plain, /data-part="picture" data-empty="true"/);
  assertMatch(
    render(<ProductCard.Picture src='/halo.svg' alt='A round lamp' eager />),
    /^<span[^>]*><img[^>]*alt="A round lamp"[^>]*loading="eager"/,
  );
});

Deno.test('facts are a description list', () => {
  const html = render(
    <Facts align='start' divided={false}>
      <Facts.Row label='Shipping'>Free</Facts.Row>
      <Facts.Row label='Total' strong>$39.00</Facts.Row>
    </Facts>,
  );
  assertMatch(html, /^<dl[^>]*data-align="start" data-divided="false"/);
  assertMatch(html, /<div[^>]*><dt[^>]*>Shipping<\/dt><dd[^>]*>Free<\/dd><\/div>/);
  assertEquals(html.match(/data-strong="true"/g)?.length, 1);
});

Deno.test('a quantity that sends its form carries the next number on each button', () => {
  const html = (props: Partial<QuantityProps>) =>
    render(<Quantity mode='submit' label='Oak stool' name='stools' value={2} max={3} {...props} />);
  const [less, more] = buttons(html({}));
  assertMatch(less, /type="submit"/);
  assertMatch(less, /name="stools" value="1" aria-label="Remove one: Oak stool"/);
  assertMatch(more, /name="stools" value="3" aria-label="Add one: Oak stool"/);
  assert(!html({}).includes('<input'), 'the number is sent by the buttons only');
  assert(/ disabled/.test(buttons(html({ value: 1 }))[0]), 'nothing is sent below the minimum');
  assert(!/ disabled/.test(buttons(html({ value: 1, min: 0 }))[0]), 'zero removes the line');
  assert(/ disabled/.test(buttons(html({ value: 3 }))[1]), 'nothing is sent above the maximum');
  assert(buttons(html({ disabled: true })).every((button) => / disabled/.test(button)));
});

Deno.test('a quantity field is a plain number field until the component runs', () => {
  const html = render(<Quantity label='Oak stool' value={2} max={9} />);
  assertEquals(buttons(html), [], 'a button that does nothing is not shown');
  assertMatch(html, /^<div[^>]*role="group" aria-label="Oak stool"/);
  assertMatch(
    html,
    /<input[^>]* name="quantity" value="2" min="1" max="9" required/,
  );
  assertMatch(html, /<input[^>]* aria-label="Oak stool"/);
  assert(
    !/<input[^>]*aria-label/.test(render(<Quantity id='stools' label='Oak stool' />)),
    'a label outside names the field by its id',
  );
});

Deno.test('filters without a layout keep their markup', () => {
  const html = render(
    <FilterForm method='get' title='Orders' count={2} search='Search'>
      <FilterForm.Body>Status</FilterForm.Body>
    </FilterForm>,
  );
  assertMatch(
    html,
    /^<form method="get" class="ns-card" data-part="root" data-scope="filter-form">/,
  );
  assertEquals(parts(html, 'filter-form'), ['root', 'body']);
});

Deno.test('filters with a layout keep the search and the filters in use outside the sheet', () => {
  const html = render(
    <FilterForm
      id='orders'
      layout='stacked'
      search='Search'
      count={2}
      active={
        <FilterForm.Active clearHref='/orders'>
          <FilterForm.Chip label='Paid' href='/orders?sort=date' />
          <FilterForm.Chip label='Open' onRemove={() => {}} />
        </FilterForm.Active>
      }
    >
      <FilterForm.Body>Status</FilterForm.Body>
      <FilterForm.Actions>Apply</FilterForm.Actions>
    </FilterForm>,
  );
  assertEquals(parts(html, 'filter-form'), [
    'root',
    'title',
    'search',
    'panel',
    'header',
    'body',
    'actions',
    'active',
    'chip',
    'chip',
  ]);
  assertMatch(html, /<form aria-labelledby="orders-panel-title"/);
  assertMatch(html, /<button[^>]*popovertarget="orders-panel"[\s\S]*?>2</);
  assertMatch(html, /<div id="orders-panel"[^>]*popover="auto" role="group"/);
  assertMatch(html, /popovertargetaction="hide"[^>]*aria-label="Close filters"/);
  assertMatch(html, /<a [^>]*aria-label="Remove filter: Paid"[^>]*href="\/orders\?sort=date"/);
  assertMatch(html, /<button [^>]*aria-label="Remove filter: Open"[^>]*type="button"/);
  assertMatch(html, /<a href="\/orders"[^>]*>Clear all<\/a>/);
  assert(
    !/popovertarget[\s\S]*?ns-badge/.test(
      render(<FilterForm layout='inline'>Status</FilterForm>),
    ),
    'no number without filters in use',
  );
});

Deno.test('a finished action shows a check and speaks outside the button', () => {
  const html = (done?: boolean) =>
    render(<IconButton label='Copy' icon='★' size='xs' done={done} doneLabel='Copied' />);
  assert(!html().includes('role="status"'));
  assertMatch(html(false), /★[\s\S]*<\/button><span class="sr-only" role="status"[^>]*><\/span>$/);
  assertMatch(html(true), /data-done="true"[\s\S]*<svg[\s\S]*<\/button><span[^>]*>Copied<\/span>$/);
  assert(!html(true).includes('★'));
  assertMatch(html(true), /aria-label="Copy" title="Copied"/, 'the button keeps its name');
  const working = render(<IconButton label='Copy' icon='★' loading done doneLabel='Copied' />);
  assert(!/Copied|data-done/.test(working), 'an action that still runs has not finished');
});

Deno.test('a page link names its text, so a phone can show the arrow only', () => {
  const html = (type: 'previous' | 'next' | 'page', children?: string) =>
    render(<Pagination.Link type={type} href='#2'>{children}</Pagination.Link>);
  assertMatch(html('next'), /data-part="label">Next<\/span><span class="ns-pagination__icon"/);
  assertMatch(html('previous', 'Older'), /<\/svg><\/span><span[^>]*data-part="label">Older</);
  assertMatch(html('page', '2'), />2<\/a>$/);
});
