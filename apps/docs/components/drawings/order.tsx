import type { VNode } from 'preact';
import type { Order, OrderState } from '../../content/drawings.ts';
import { ButtonLink } from '../button.tsx';

/** The page of an order before and after its job. */
export function OrderDrawing({ order }: { order: Order }): VNode {
  return (
    <div class='docs-order'>
      <OrderCard order={order} state={order.before} name='Before' />
      <OrderCard order={order} state={order.after} name='After' />
    </div>
  );
}

function OrderCard(
  { order: { order, total, steps }, state, name }: {
    order: Order;
    state: OrderState;
    name: string;
  },
): VNode {
  const { status, fulfilment, done, button } = state;
  const finished = done === steps.length;
  const label = `${name}: order ${order}, ${status}. Total ${total}. Fulfilment: ${fulfilment}. ` +
    `Done: ${steps.slice(0, done).join(', ')}. Button: ${button}.`;
  return (
    <div class='docs-raised' role='img' aria-label={label}>
      <p>
        <strong>{order}</strong>
        <span class='docs-order__status' data-done={finished || undefined}>{status}</span>
      </p>
      <p>
        <span>Total</span>
        {total}
      </p>
      <p>
        <span>Fulfilment</span>
        {fulfilment}
      </p>
      <ul>
        {steps.map((step, index) => <li key={step} data-done={index < done || undefined}>{step}
        </li>)}
      </ul>
      <ButtonLink text={button} primary={!finished} />
    </div>
  );
}
