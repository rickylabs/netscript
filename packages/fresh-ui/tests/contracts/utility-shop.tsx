import { Facts } from '../../registry/components/ui/facts.tsx';
import { Price } from '../../registry/components/ui/price.tsx';
import { ProductCard } from '../../registry/components/ui/product-card.tsx';
import { Quantity } from '../../registry/components/ui/quantity.tsx';
import type { ContractKeyboardFixture, ContractRenderFixture } from './style-provider.ts';

/** The parts of a shop: the same scenarios in every style. */
export const shopFixtures: readonly ContractRenderFixture[] = [
  {
    component: 'product-card',
    scenario: 'picture, price and detail',
    props: ['href', 'name', 'price', 'detail', 'image', 'eager'],
    parts: ['picture', 'image', 'body', 'name', 'price', 'detail'],
    render: () => (
      <ProductCard
        href='/products/halo-pendant-light'
        image='/pictures/halo-pendant-light.svg'
        name='Halo pendant light'
        price={<Price amount={22900} currency='USD' locale='en-US' />}
        detail='30 cm, 45 cm'
        eager
      />
    ),
  },
  {
    component: 'product-card',
    scenario: 'without a picture',
    props: ['href', 'name'],
    parts: ['picture', 'body', 'name'],
    render: () => <ProductCard href='/products/oak-stool' name='Oak stool' />,
  },
  {
    component: 'price',
    scenario: 'lowest amount',
    props: ['amount', 'currency', 'locale', 'from', 'fromLabel'],
    parts: ['prefix', 'amount'],
    render: () => <Price amount={22900} currency='USD' locale='en-US' from fromLabel='From' />,
  },
  {
    component: 'price',
    scenario: 'range',
    props: ['amount', 'to', 'currency', 'locale'],
    parts: ['amount'],
    render: () => <Price amount={1900} to={3900} currency='USD' locale='en-US' />,
  },
  ...(['end', 'start'] as const).map((align) => ({
    component: 'facts',
    scenario: `values at the ${align}`,
    props: ['align', 'divided'],
    parts: ['row', 'label', 'value'],
    attributes: ['data-align', 'data-divided'],
    render: () => (
      <Facts align={align} divided={align === 'end'}>
        <Facts.Row label='Shipping'>Free</Facts.Row>
        <Facts.Row label='Total' strong>$39.00</Facts.Row>
      </Facts>
    ),
  })),
  ...(['sm', 'md', 'lg'] as const).flatMap((size) =>
    (['field', 'submit'] as const).map((mode) => ({
      component: 'quantity',
      scenario: `${mode}/${size}`,
      props: ['label', 'name', 'value', 'min', 'max', 'mode', 'size'],
      parts: ['value'],
      attributes: ['data-mode', 'data-size'],
      render: () => (
        <Quantity label='Oak stool' name='quantity' value={2} max={9} mode={mode} size={size} />
      ),
    }))
  ),
  {
    component: 'quantity',
    scenario: 'disabled',
    props: ['label', 'disabled', 'id', 'decreaseLabel', 'increaseLabel'],
    parts: ['value'],
    attributes: ['data-disabled'],
    render: () => (
      <Quantity
        id='stools'
        label='Oak stool'
        decreaseLabel='Remove one'
        increaseLabel='Add one'
        disabled
      />
    ),
  },
];

export const shopKeyboard: readonly ContractKeyboardFixture[] = [
  {
    component: 'quantity',
    scenario: 'number-field',
    keys: ['Tab', 'ArrowUp', 'ArrowDown', 'Enter', 'Space'],
    expectation: 'The arrow keys change the number and stop at its limits; so do the buttons.',
  },
];
