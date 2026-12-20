---
type: reference
title: Service client
status: shipped
task: Look up the options, results and errors of the typed service client
when: You call a service and need an option, a default or the meaning of an error
symbols:
  - '@netscript/sdk/client#createServiceClient'
  - '@netscript/sdk/client#safe'
  - '@netscript/sdk/client#isDefinedError'
  - '@netscript/sdk/client#getErrorHttpStatus'
  - '@netscript/sdk/in-process#createInProcessTransport'
---

<!-- role: title -->
# Service client

<!-- role: lede -->
`createServiceClient` returns a typed client for one service. Each operation in the contract becomes a method. Calls use HTTP by default, or reach a service in the same process without a network request.

<!-- role: code -->
<!-- file: apps/my-app-web/lib/members.ts | focus: lines 4 to 7 | point at: createServiceClient -->
```ts
import { createServiceClient } from '@netscript/sdk/client';
import { MembersContractV1 } from '@my-app/contracts';

export const members = createServiceClient({
  contract: MembersContractV1,
  serviceName: 'members',
});

export const member = await members.getById({
  id: '0602751b-b53d-4b4a-b621-9b5ac5bf5199',
});
```

<!-- role: meta -->
Package `@netscript/sdk`, entry point `@netscript/sdk/client`. It runs on the server and in the browser.

<!-- role: section -->
## createServiceClient

<!-- role: code -->
<!-- file: Signature | focus: line 2 | point at: TContract -->
```ts
function createServiceClient<
  TContract extends ContractLike,
  TContributions extends readonly object[] = readonly [],
>(
  options: CreateServiceClientOptions<TContract, TContributions>,
): ServiceClient<
  TContract,
  ServiceClientContext & SdkClientContributionContext<TContributions>
>;
```

<!-- role: table -->
| Option | Default | Effect |
| --- | --- | --- |
| `contract` | Required | Supplies the methods, their input, result and error types. |
| `serviceName` | Required | Selects the address and names the service in traces. |
| `routerName` | `serviceName` | Router to call, when it differs from the service name. Set `'workers'` for `workers-api`. |
| `protocol` | `'http'` | `'http'` or `'https'`. |
| `apiPath` | `'/api/rpc'` | Path prefix of the RPC endpoint. |
| `apiVersion` | `'v1'` | Contract version in the path. |
| `resolveServiceUrl` | Environment variables | Function that returns the address. HTTP only. |
| `transport` | `{ kind: 'http' }` | In-process transport from `@netscript/sdk/in-process`. |
| `transportPolicy` | From the contract | Function that overrides the HTTP method of a call. |
| `contributions` | None | Adds headers such as a bearer token or a locale to each call. |
| `propagateTraceContext` | `true` | Sends the W3C `traceparent` header. |

<!-- role: margin-note -->
`port` and `timeout` remain in the type for older code. The client ignores both.

<!-- role: subsection -->
### Service address

<!-- role: body -->
On the server the client reads `services__members__http__0` for each request. Aspire sets that variable for services listed in `ServiceReferences`. In the browser it reads the matching `import.meta.env` value. Pass `resolveServiceUrl` when neither exists:

<!-- role: code -->
<!-- file: apps/my-app-web/lib/members.ts | focus: line 7 | point at: resolveServiceUrl -->
```ts
import { createServiceClient } from '@netscript/sdk/client';
import { MembersContractV1 } from '@my-app/contracts';

export const members = createServiceClient({
  contract: MembersContractV1,
  serviceName: 'members',
  resolveServiceUrl: () => 'https://members.example.com',
});
```

<!-- role: recovery -->
**Message:** `Service URL not found for "members" (http). Expected environment variable: services__members__http__0`
**Cause:** Aspire did not pass the address to this process. The error appears on the first call.
**Fix:** Run `netscript service ref add billing members`, with your calling service in place of `billing`. Then restart Aspire.

<!-- role: subsection -->
### In-process transport

<!-- role: body -->
Use the in-process transport when the web app hosts the service. When you move the service to another host, configure HTTP and keep the client call.

<!-- role: code -->
<!-- file: apps/my-app-web/lib/members.ts | focus: lines 14 to 16 | point at: createInProcessTransport -->
```ts
import { createServiceClient } from '@netscript/sdk/client';
import {
  captureInProcessRootSnapshot,
  createInProcessTransport,
} from '@netscript/sdk/in-process';
import { MembersContractV1 } from '@my-app/contracts';
import { serviceBuilder } from '../../../services/members/src/main.ts';

captureInProcessRootSnapshot();

export const members = createServiceClient({
  contract: MembersContractV1,
  serviceName: 'members',
  transport: createInProcessTransport({
    app: (await serviceBuilder.start()).app,
  }),
});
```

<!-- role: margin-note -->
Sign-in, validation and tracing still run. Import this entry point in server code only. It depends on `node:async_hooks`, a server module.

<!-- role: section -->
## Call options

<!-- role: body -->
Each method takes the input and an optional second argument.

<!-- role: code -->
<!-- file: apps/my-app-web/lib/member-page.ts | focus: lines 4 to 8 | point at: AbortSignal.timeout -->
```ts
import { members } from './members.ts';

export const loadMember = (id: string) => members.getById({ id }, {
  context: {
    signal: AbortSignal.timeout(2_000),
    retry: 2,
    retryDelay: 200,
  },
});
```

<!-- role: table -->
| Field in `context` | Default | Effect |
| --- | --- | --- |
| `signal` | None | Cancels the call and its retries. Without it a call has no timeout. |
| `retry` | `0` | Further attempts after the first. |
| `retryDelay` | 2,000 ms | Wait between attempts. |
| `shouldRetry` | `true` | `false`, or a function `(attempt, error)` that decides. |
| `onRetry` | None | Runs before each retry. |
| `cache` | Runtime default | `RequestCache` mode for `fetch`. |
| `traceHeaders` | Current trace | Explicit `traceparent` and `tracestate`. |

<!-- role: callout -->
**A retry repeats declared errors too.** With `retry: 2`, a handler that returned a declared 409 ran three times in our test. Return `false` from `shouldRetry` for such an error. Use `retry` for reads and for writes that can run twice.

<!-- role: section -->
## safe

<!-- role: code -->
<!-- file: Signature | focus: line 3 | point at: SafeResult -->
```ts
async function safe<TOutput, TError = Error>(
  promise: Promise<TOutput> & { __error?: { type: TError } },
): Promise<SafeResult<TOutput, TError>>;
```

<!-- role: body -->
`safe` resolves to a result object and does not throw. Test `isSuccess` first. `isDefined` is true when the contract declares the error, and it narrows `error.code` and `error.data` to the declared types.

<!-- role: code -->
<!-- file: apps/my-app-web/lib/invite-member.ts | focus: lines 12 to 14 | point at: result.isDefined -->
```ts
import { createServiceClient, safe } from '@netscript/sdk/client';
import { MembersContractV1 } from '@my-app/contracts';

const members = createServiceClient({
  contract: MembersContractV1,
  serviceName: 'members',
});

export async function inviteMember(email: string) {
  const result = await safe(members.invite({ email }));
  if (result.isSuccess) return `Invitation stored for ${result.data.email}`;
  if (result.isDefined && result.error.code === 'ALREADY_MEMBER') {
    return `${result.error.data.name} can already sign in.`;
  }
  throw result.error;
}
```

<!-- role: section -->
## Errors

<!-- role: table -->
| Event | `isDefined` | `error.code` or name | HTTP status |
| --- | --- | --- | --- |
| The handler throws a declared error | `true` | `ALREADY_MEMBER`, `NOT_FOUND` | From the contract |
| The input fails validation | `false` | `BAD_REQUEST`, with the fields in `data.issues` | 400 |
| The service has no such operation | `false` | `NOT_FOUND` | 404 |
| The handler throws another error | `false` | `INTERNAL_SERVER_ERROR` | 500 |
| The service is not reachable | `false` | `TypeError`, `fetch failed` | None |
| The signal times out | `false` | `TimeoutError` | None |

<!-- role: caption -->
Two rows have the code `NOT_FOUND`. `isDefined` separates a missing record from a missing route.

<!-- role: body -->
`isDefinedError(error)` makes the same test in a `catch` block. `getErrorHttpStatus(error)` returns the status, also from a wrapped error: it follows `cause` up to eight levels. It returns `undefined` when no response arrived.

<!-- role: section -->
## Guarantees and limits

<!-- role: table -->
| Property | Behaviour |
| --- | --- |
| Delivery | One attempt. After a timeout the handler may have completed, so read the record before you repeat a write. |
| Concurrent identical reads | One request. The client shares it between `GET` calls with the same input, unless a call has a `signal` or `cache: 'no-store'`. |
| Caching | None. Use `createQueryFactories` from `@netscript/sdk/query` for cached reads. |
| Validation | The service validates. The client does not check the input before it sends it. |
| Long `GET` input | When the URL exceeds 2,083 characters, the client sends `POST`. |
| Redirects | The call fails, so credentials stay with the first host. |

<!-- role: section -->
## Operation

<!-- role: body -->
Each HTTP call creates an `rpc.client` span with `rpc.service` and `server.address`. The service continues the same trace under `orpc.v1/members/getById`. The client adds no process and keeps no connection of its own. It uses the runtime's `fetch`.

<!-- role: section -->
## Exports

<!-- role: table -->
| Name | Kind | Purpose |
| --- | --- | --- |
| `createServiceClient` | Function | Creates a client. |
| `safe` | Function | Returns a result object for a call. |
| `isDefinedError` | Function | Narrows a caught error to the declared ones. |
| `getErrorHttpStatus` | Function | Reads the status from an error. |
| `defineSdkClientContribution` | Function | Adds headers to each call. |
| `createLocaleSdkClientContribution` | Function | Sends the reader's locale. |
| `createInternalCredentialSdkClientContribution` | Function | Identifies your workers and services to each other. |
| `SdkClientContributionError` | Class | Error raised by a contribution. |
| `ServiceClient`, `ServiceClientContext`, `SafeResult`, `ServiceUrlResolver` | Types | Use them in your own signatures. |

<!-- role: next -->
- [Handle a missing record](/guides/apis/handle-a-missing-record/)
- [Define a contract operation](/guides/apis/define-a-contract/)
