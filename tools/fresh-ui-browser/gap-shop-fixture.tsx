import { useState } from 'preact/hooks';
import { Icon } from '../../packages/fresh-ui/primitives.tsx';
import { Button } from '../../packages/fresh-ui/registry/components/ui/button.tsx';
import { ButtonGroup } from '../../packages/fresh-ui/registry/components/ui/button-group.tsx';
import { Card } from '../../packages/fresh-ui/registry/components/ui/card.tsx';
import { Facts } from '../../packages/fresh-ui/registry/components/ui/facts.tsx';
import { FilterForm } from '../../packages/fresh-ui/registry/components/ui/filter-form.tsx';
import {
  IconButton,
  useDone,
} from '../../packages/fresh-ui/registry/components/ui/icon-button.tsx';
import { Input } from '../../packages/fresh-ui/registry/components/ui/input.tsx';
import { Pagination } from '../../packages/fresh-ui/registry/components/ui/pagination.tsx';
import { Price } from '../../packages/fresh-ui/registry/components/ui/price.tsx';
import { ProductCard } from '../../packages/fresh-ui/registry/components/ui/product-card.tsx';
import { Quantity } from '../../packages/fresh-ui/registry/components/ui/quantity.tsx';
import { ResponsiveTable } from '../../packages/fresh-ui/registry/components/ui/responsive-table.tsx';

/** What a form sends, as text. */
const sent = (event: SubmitEvent): string => {
  event.preventDefault();
  return new URLSearchParams(
    new FormData(event.currentTarget as HTMLFormElement, event.submitter) as never,
  ).toString();
};

function CopyButton() {
  const [copied, showCopied] = useDone(1500);
  return (
    <IconButton
      label='Copy'
      icon={<Icon name='copy' />}
      size='xs'
      done={copied}
      doneLabel='Copied'
      onClick={showCopied}
    />
  );
}

const pages = (label: string) => (
  <Pagination aria-label={label}>
    <Pagination.Actions>
      <Pagination.Link type='previous' disabled />
      <Pagination.Link href='#1' current>1</Pagination.Link>
      <Pagination.Link href='#2'>2</Pagination.Link>
      <Pagination.Link href='#3'>3</Pagination.Link>
      <Pagination.Ellipsis />
      <Pagination.Link href='#455'>455</Pagination.Link>
      <Pagination.Link type='next' href='#2' />
    </Pagination.Actions>
  </Pagination>
);

function ProductList() {
  return (
    <Card>
      <ResponsiveTable
        caption='Products'
        captionHidden
        rows={['Stoneware mug set', 'Brass candlestick']}
        getRowKey={(name) => name}
        columns={[
          { key: 'name', label: 'Product', cell: (name) => name },
          { key: 'stock', label: 'In stock', cell: () => '48' },
        ]}
      />
      <Card.Footer>
        {pages('Pages of products')}
      </Card.Footer>
    </Card>
  );
}

/** Long values in a column of 17rem, the room of a card at 320 px. */
function NarrowParts() {
  const word = 'Donaudampfschifffahrtsgesellschaft';
  return (
    <section aria-label='Narrow parts' style={{ inlineSize: '17rem' }}>
      <ProductCard
        href='#narrow'
        name={word}
        price={<Price amount={22900000} to={99990000} currency='KWD' />}
      />
      <Facts>
        <Facts.Row label={word}>{word}</Facts.Row>
      </Facts>
      <ResponsiveTable
        caption='Long labels'
        rows={[word]}
        getRowKey={(name) => name}
        columns={[{ key: 'name', label: word, cell: (name) => name }]}
      />
      {pages('Pages in a narrow column')}
      <ButtonGroup aria-label='Share' style={{ '--ns-radius-control': '6px' }}>
        <Button type='button' variant='outline'>Open</Button>
        <IconButton variant='outline' label='Copy link' icon={<Icon name='copy' />} done={false} />
      </ButtonGroup>
    </section>
  );
}

/** Interactive parts of a shop. */
export function ShopParts() {
  const [result, setResult] = useState('');
  const [stools, setStools] = useState(2);
  return (
    <main>
      <h1>Shop parts</h1>
      <output aria-label='Sent'>{result}</output>
      <form aria-label='Product' onSubmit={(event) => setResult(sent(event))}>
        <Quantity label='Oak stool' name='stools' value={stools} max={4} />
        <Button type='submit'>Add to cart</Button>
        <Button type='button' variant='outline' onClick={() => setStools(1)}>Start again</Button>
      </form>
      <form aria-label='Cart' onSubmit={(event) => setResult(sent(event))}>
        <Quantity mode='submit' label='Desk lamp' name='lamps' value={1} max={9} />
      </form>
      <FilterForm
        id='orders'
        layout='inline'
        search={<Input type='search' name='search' aria-label='Search orders' />}
        count={1}
        active={
          <FilterForm.Active clearHref='#all'>
            <FilterForm.Chip label='Status: Paid' onRemove={() => setResult('removed')} />
          </FilterForm.Active>
        }
        onSubmit={(event) => setResult(sent(event as unknown as SubmitEvent))}
      >
        <FilterForm.Body>
          <Input name='status' aria-label='Status' defaultValue='paid' />
        </FilterForm.Body>
        <FilterForm.Actions>
          <Button type='submit'>Apply</Button>
        </FilterForm.Actions>
      </FilterForm>
      <section aria-label='Icon buttons' style={{ display: 'flex', gap: '24px', padding: '24px' }}>
        <CopyButton />
        {(['xs', 'sm', 'md', 'lg'] as const).map((size) => (
          <IconButton key={size} size={size} label={`Open ${size}`} icon={<Icon name='plus' />} />
        ))}
      </section>
      <ProductList />
      <NarrowParts />
    </main>
  );
}
