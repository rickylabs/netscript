---
type: concept
title: Services and contracts
status: shipped
task: Move a service and commit a change with its delivery request
when: A caller needs the same operation in one process or across a network
symbols:
  - '@netscript/service#ServiceAuthPolicy'
  - '@netscript/sdk/in-process#createInProcessTransport'
  - '@netscript/service/commands#defineCommand'
---

<!-- role: title -->

# Services and contracts

<!-- role: lede -->

Move an operation from the web process to an HTTP service without changing the typed call.

<!-- role: meta -->

[Service placement](/explore/?view=system&scenario=service-placement&scale=path&path=service-placement)

<!-- role: section -->

## The operation

<!-- role: body -->

[Define the contract](/guides/apis/define-a-contract/) in `@netscript/contracts`. It names inputs,
outputs and errors. The service implements the procedure and the SDK checks each call against its
types.

<!-- role: body -->

Use `./crud` for record operations, `./query` for filters and `./transform` for conversions. The
same package exposes `./commands`, `./streams`, `./typebox` and `./mcp` for those contract formats.

<!-- role: figure -->
<!-- drawing: service-placement -->

The caller keeps the same contract.

<!-- role: section -->

## Service authentication

<!-- role: body -->

`@netscript/service` fails closed at startup. A missing or ambiguous `ServiceAuthPolicy` stops the
service. Supply an authenticator and, when required, an authorizer. A public service needs a
nonblank reason.

<!-- role: code -->
<!-- file: services/status/policy.ts -->

```ts
import { assertServiceAuthPolicy } from '@netscript/service';
const policy = {
  public: true,
  reason: 'Public status service',
} as const;
assertServiceAuthPolicy(policy);
```

<!-- role: section -->

## Transport selection

<!-- role: body -->

Set `NETSCRIPT_UNIFIED_SERVICES=members` when running `deno task build` to include the members
service in the web app. On the server, `createInProcessTransport({ app })` dispatches a Web Platform
request to the mounted app. Its middleware still checks authentication and traces the call.

<!-- role: code -->
<!-- file: apps/my-app-web/lib/local-members.ts -->

```ts
import { createServiceClient } from '@netscript/sdk/client';
import { captureInProcessRootSnapshot, createInProcessTransport } from '@netscript/sdk/in-process';
import { MembersContractV1 } from '@my-app/contracts';
import { serviceBuilder } from '../../../services/members/src/main.ts';
captureInProcessRootSnapshot();
const { app } = await serviceBuilder.start();
export const members = createServiceClient({
  contract: MembersContractV1,
  serviceName: 'members',
  transport: createInProcessTransport({ app }),
});
```

<!-- role: body -->

For a separate process, set `transport: { kind: 'http' }` and let Aspire discovery supply the
service URL. Keep the [SDK client](/reference/sdk/client/) call unchanged. Account for connection
failures and timeouts at the network boundary.

<!-- role: section -->

## Transactional commands

<!-- role: body -->

Use `@netscript/service/commands` to commit the change and an outbox record in one database
transaction. If the transaction rolls back, neither write survives. If the process stops after
commit, `./commands/relay` can still publish the pending record.

<!-- role: figure -->
<!-- drawing: failure-windows -->

Retry with the original operation key.

<!-- role: section -->

## Redelivery

<!-- role: body -->

A worker can lose its lease after an external service accepts the request. Send the same idempotency
key on every attempt so the receiver can return the previous result. Exercise both failure windows
with `./commands/testing`.

<!-- role: section -->

## OpenAPI and Scalar

<!-- role: body -->

Generate an OpenAPI document with `createOpenAPISpec`. Mount `createScalarDocs` so callers can
inspect each operation’s schema and HTTP errors.

<!-- role: next -->

- [Plugins and generated code](/architecture/plugins-and-generated-code/)
