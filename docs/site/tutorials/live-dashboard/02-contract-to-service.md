---
layout: layouts/base.vto
title: A typed read-model service
templateEngine: [vento, md]
prev: { label: "1 · Scaffold", href: "/tutorials/live-dashboard/01-scaffold/" }
next: { label: "3 · Cache-first query", href: "/tutorials/live-dashboard/03-sdk-cache-first-query/" }
---

# A typed read-model service

In this chapter you shape the data the dashboard reads: an `orders` oRPC contract with a typed `list`
procedure, served by `defineService`, and a seeded database behind it. The contract is the single
source of truth: the same schema types the server handler now and the Fresh client later.

{{ comp.learningPath({ steps: [
  { label: "1 · Scaffold", href: "/tutorials/live-dashboard/01-scaffold/" },
  { label: "2 · Contract to service", href: "/tutorials/live-dashboard/02-contract-to-service/" },
  { label: "3 · Cache-first query", href: "/tutorials/live-dashboard/03-sdk-cache-first-query/" },
  { label: "4 · definePage + island", href: "/tutorials/live-dashboard/04-definePage-QueryIsland/" },
  { label: "5 · Live stream", href: "/tutorials/live-dashboard/05-live-stream/" },
  { label: "6 · Deploy", href: "/tutorials/live-dashboard/06-deploy/" }
] }) }}

## What you will build

An `orders.list` procedure: a `GET` route that takes pagination and a `status` filter and returns a
typed page of orders. The `status` filter selects the queue view, such as `pending` work or `failed`
payments. You read the scaffolded contract and its `.route().input().output()` shape, serve it on
the endpoint Aspire allocates with `defineService`, and seed the database. Every later chapter reads this
read-model.

## Before you begin

You need [chapter 1](/tutorials/live-dashboard/01-scaffold/)'s `my-dashboard/` with `aspire start`
up. In a second terminal, confirm the `orders` service is reachable:

```sh
curl "$SERVICE_URL/health"
```

A healthy JSON response means the scaffolded `orders` service is live at its allocated endpoint.

## Step 1 — Read the orders contract

Contracts are the typed seam between your service and every client. They live in `contracts/`,
versioned under `versions/v1/`, and are built from [`@orpc/contract`](/explanation/contracts/) routes
and [Zod](https://zod.dev) schemas. Open `contracts/versions/v1/orders.contract.ts`. The dashboard
needs only the read path, the `list` procedure:

```ts
// contracts/versions/v1/orders.contract.ts (the read path the dashboard uses)
import { routeMeta } from '@netscript/contracts';
import { z } from 'zod';
import { baseContract } from '../../shared.ts';

// The order status the dashboard table colours its badges by.
export const OrderStatusSchema = z.enum([
  'pending', 'processing', 'shipped', 'delivered', 'cancelled', 'returned', 'failed',
]);

// One order row, as the API returns it.
export const OrdersSchemaV1 = z.object({
  id: z.number().int().positive(),
  userId: z.number().int().positive(),
  status: OrderStatusSchema,
  total: z.number().nonnegative(),
  shippingCity: z.string(),
  shippingCountry: z.string(),
  createdAt: z.string().datetime(),
});

export const ordersContract = {
  list: baseContract
    .meta(routeMeta({ method: 'GET' }))
    .input(z.object({
      limit: z.number().int().positive(),
      offset: z.number().int().nonnegative(),
      status: OrderStatusSchema.optional(),
    }))
    .output(z.object({
      items: z.array(OrdersSchemaV1),
      total: z.number().int().nonnegative(),
      limit: z.number().int().positive(),
      offset: z.number().int().nonnegative(),
      hasMore: z.boolean(),
    })),
};
```

Two ideas:

1. **Schemas first.** Zod objects describe the input and the output. They are both runtime
   validation and the TypeScript types used everywhere else.
2. **`baseContract.meta(routeMeta({ method })).input(...).output(...)`** declares *what* the procedure accepts
   and returns; the contract has no handler body. `baseContract` is the scaffold's shared base that
   pre-declares common errors (`NOT_FOUND`, `VALIDATION_ERROR` and others).

{{ comp callout { type: "note", title: "The scaffold derives these schemas from Drizzle spaces" } }}
Your generated contract takes its order schemas from <code>@database/dto</code> (also aliased as
<code>@database/zod</code>), built from your Drizzle tables with <code>crudSchemas</code> so the
contract and the database can't drift. The hand-written <code>OrdersSchemaV1</code> above is the
<em>same shape</em>, spelled out so you can read it. For real persistence, prefer the DTO barrel.
See <a href="/data-persistence/database/">Database &amp; Drizzle</a>.
{{ /comp }}

## Step 2 — Read the handler

A contract describes the shape; a handler supplies the behavior. Open
`services/orders/src/routers/v1.ts`. The `list` handler binds to the contract's `list` route and
queries the database through the injected Drizzle handle:

```ts
// services/orders/src/routers/v1.ts (the list handler, trimmed)
import { eq, sql } from 'drizzle-orm';
import { type AppDb } from '@database';
import { v1 } from '@my-dashboard/contracts';
import { orders as ordersTable } from '../../../../database/postgres/spaces/app/schema.ts';

const router = v1.orders.$context<{ db: AppDb }>();

export const ordersV1 = {
  list: router.list.handler(async ({ input, context }) => {
    const { db } = context;
    const { limit, offset, status } = input;

    const filter = status ? eq(ordersTable.status, status) : undefined;
    const { rows, total } = await db.spaces.app.execute(async (d) => {
      const [{ count }] = await d
        .select({ count: sql<number>`count(*)::int` })
        .from(ordersTable)
        .where(filter);
      const list = await d
        .select()
        .from(ordersTable)
        .where(filter)
        .limit(limit)
        .offset(offset);
      return { rows: list, total: count };
    });

    return {
      items: rows.map(toOrderResponse),
      total,
      limit,
      offset,
      hasMore: offset + limit < total,
    };
  }),
  // getById, create, update, delete, getStats … also bound here.
};
```

What the types guarantee:

- `input` is already parsed and typed as `{ limit: number; offset: number; status?: ... }`. The
  contract validated it, so you don't.
- The returned object must satisfy the contract's `output` schema. Drop `hasMore`, mistype `total`
  or forget `items`, and `deno task check` rejects it.

`$context<{ db: AppDb }>()` declares that the handler needs the connected Drizzle handle, which the
service injects in the next step. `spaces.app.execute` runs on a pooled connection and wraps in a
transaction only when RLS is enabled on that space; use `db.withSpaces([appSpace], ...)` or
`db.transaction(...)` when reads and writes must share one transaction. For larger services, pass
`db` into a repository factory (as `netscript service add` scaffolds) to keep SQL out of handlers.
The router aggregates the handlers and namespaces them by version, so the service can host `v1`,
`v2` and later versions side by side.

## Step 3 — Serve it with defineService

The service entry point is `services/orders/src/main.ts`. One `defineService` call wires CORS,
request logging, OpenAPI, the typed RPC surface and health endpoints, and injects the connected
database handle the handler asked for:

```ts
// services/orders/src/main.ts
import { defineService } from '@netscript/service';
import { router } from './router.ts';
import { db } from '@database';

await defineService(router, {
  auth: { public: true, reason: 'Public example service; add guards before exposing private data' },
  name: 'orders',
  version: '1.0.0',
  port: Number(Deno.env.get('PORT') ?? '0'),
  db,
  openapi: { title: 'Orders API', description: 'Order management service' },
  debug: true,
});
```

Aspire injects `PORT` at runtime. The zero fallback requests a free listener port for a standalone
experiment; the normal tutorial path runs through Aspire and uses its allocated endpoint. The
service exposes these paths under that base URL:

{{ comp.apiTable({
  caption: "orders service endpoints (use its allocated base URL)",
  rows: [
    { name: "/api/rpc/*", type: "POST", desc: "The typed oRPC surface. Your typed client calls procedures (v1.orders.list) under this prefix with end-to-end type safety. This is what the dashboard talks to." },
    { name: "/api/v1/orders/list", type: "GET", desc: "The OpenAPI/REST projection of the same procedure — inspectable through MCP." },
    { name: "/health", type: "GET", desc: "Liveness probe — the plain JSON check you hit above." }
  ]
}) }}

{{ comp callout { type: "note", title: "Two ways to start a service" } }}
The scaffold uses <code>defineService(router, { … })</code>: one call with defaults. NetScript also
offers a fluent <code>createService(router, { … }).withCors().withLogger().withRPC().serve()</code>
builder when you need to control middleware order or add custom wiring. This track uses
<code>defineService</code>. See <a href="/services-sdk/services/">Services &amp; contracts</a>.
{{ /comp }}

## Step 4 — Initialize the database

The `list` handler reads from Postgres, so the database needs its schema and some rows. With
`aspire start` still up, run these from the **workspace root** in a second terminal:

```sh
netscript db init --name init   # initialize the Drizzle migration ledger
netscript db generate           # generate Drizzle SQL migrations from spaces
netscript db migrate            # apply pending migrations
netscript db seed               # seed development data (orders, users, products)
```

These commands talk to the Postgres container Aspire provisioned; without Aspire they fail. The full
sequence is in [Migrate the database](/data-persistence/how-to/database-migration/).

## Verify your progress

Call the contract-derived `list` procedure through the SDK:

```ts
import { ordersContract } from '@my-dashboard/contracts';
import { createServiceClient } from '@netscript/sdk/client';

// Run in an Aspire-launched app or service that references orders.
const orders = createServiceClient({ contract: ordersContract, serviceName: 'orders' });
const result = await orders.list({ limit: 2, offset: 0 });
console.log(result.items, result.total);
```

You see up to two seeded orders and a total, shaped like the contract's `output`:

```json
{
  "items": [
    { "id": 1, "userId": 1, "status": "delivered", "total": 129.5, "shippingCity": "Berlin", "shippingCountry": "DE", "createdAt": "2026-01-01T00:00:00.000Z" }
  ],
  "total": 42,
  "limit": 2,
  "offset": 0,
  "hasMore": true
}
```

Then type-check the contract, handler and router together from the project root:

```sh
deno task check
```

- [ ] `orders.list({ limit: 2, offset: 0 })` returns a typed page of orders.
- [ ] The shape matches the contract's `output` (items / total / limit / offset / hasMore).
- [ ] `deno task check` is clean.

{{ comp callout { type: "tip", title: "Empty items array?" } }}
If <code>items</code> comes back empty, the seed step didn't run or the database is fresh. Re-run
<code>netscript db seed</code> from the workspace root, with <code>aspire start</code> still up, then
retry the typed query.
{{ /comp }}

## What you built

A typed `orders.list` read-model: an oRPC contract (`@orpc/contract` and Zod), a database-backed
handler bound with `.handler(...)`, and a service running at its allocated endpoint through `defineService`,
with its `/api/rpc/*` surface and `/api/v1/orders/*` OpenAPI projection. Next, you read this service
from the Fresh app through a typed SDK client and a cache-first query layer.
