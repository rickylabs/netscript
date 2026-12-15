import { type AiToolRegistry, createToolRegistry, defineAiTool } from '@netscript/ai/tools';
import { z } from 'zod';

type Session = { customerId: string };
type Order = { orderId: string; customerId: string; status: string };

// The server passes the authenticated session into this request-scoped registry.
// In a database, apply both predicates in the query.
export function toolsFor(session: Session, orders: readonly Order[]): AiToolRegistry {
  const input = z.strictObject({ orderId: z.string().min(1) });
  const lookup = defineAiTool('order-status')
    .describe('Look up the status of your order')
    .parameters({
      type: 'object',
      properties: { orderId: { type: 'string' } },
      required: ['orderId'],
    })
    .input(input)
    .server(({ orderId }) => {
      const order = orders.find((row) =>
        row.orderId === orderId && row.customerId === session.customerId
      );
      return order ? { status: order.status } : null;
    });

  return createToolRegistry([lookup]);
}
