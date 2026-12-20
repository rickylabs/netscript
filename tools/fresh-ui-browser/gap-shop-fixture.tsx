import { useState } from 'preact/hooks';
import { Icon } from '../../packages/fresh-ui/primitives.tsx';
import { Button } from '../../packages/fresh-ui/registry/components/ui/button.tsx';
import { FilterForm } from '../../packages/fresh-ui/registry/components/ui/filter-form.tsx';
import {
  IconButton,
  useDone,
} from '../../packages/fresh-ui/registry/components/ui/icon-button.tsx';
import { Input } from '../../packages/fresh-ui/registry/components/ui/input.tsx';
import { Quantity } from '../../packages/fresh-ui/registry/components/ui/quantity.tsx';

/** What a form sends, as text. */
const sent = (event: SubmitEvent): string => {
  event.preventDefault();
  return new URLSearchParams(
    new FormData(event.currentTarget as HTMLFormElement, event.submitter) as never,
  ).toString();
};

function CopyButton() {
  const [copied, showCopied] = useDone(400);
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

/** Interactive parts of a shop. */
export function ShopParts() {
  const [result, setResult] = useState('');
  return (
    <main>
      <h1>Shop parts</h1>
      <output aria-label='Sent'>{result}</output>
      <form aria-label='Product' onSubmit={(event) => setResult(sent(event))}>
        <Quantity label='Oak stool' name='stools' value={2} max={4} />
        <Button type='submit'>Add to cart</Button>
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
    </main>
  );
}
