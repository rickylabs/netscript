---
type: guide
title: Handle a missing record
status: shipped
task: Return status 404 for a missing record and the error page for a failed service
when: A link can lead to a record that no longer exists
touches:
  - { path: services/members/src/routers/get-member.ts, ownership: yours }
  - { path: apps/my-app-web/lib/find-member.ts, ownership: yours }
  - { path: 'apps/my-app-web/routes/members/[id].tsx', ownership: yours }
commands:
  - netscript generate aspire
symbols:
  - '@netscript/contracts#notFound'
  - '@netscript/sdk/client#createServiceClient'
  - '@netscript/sdk/client#safe'
---

<!-- role: title -->
# Handle a missing record

<!-- role: lede -->
Someone opens a link to a member who no longer exists. Return `null` for that case and respond with 404. A failed service call renders the error page.

<!-- role: meta -->
You need a project with a service and a database. This one has a `members` service and a `Member` table. You add three files.

<!-- role: body -->
A declared error is an error that the contract lists with its code, status and data. Each operation inherits `NOT_FOUND` from `baseContract`. The client knows its type before the call.

<!-- role: step -->
## Throw the declared error

<!-- role: body -->
The contract operation `getById` takes the ID of a member. `notFound` throws `NOT_FOUND` with that ID.

<!-- role: code -->
<!-- file: services/members/src/routers/get-member.ts | focus: lines 10 to 16 | point at: notFound -->
```ts
import { eq } from 'drizzle-orm';
import { appSchema, db } from '@database';
import { notFound } from '@netscript/contracts';
import { v1 } from '@my-app/contracts';

export const getById = v1.members.getById.handler(async ({ input, errors }) => {
  const [member] = await db.spaces.app.execute((d) =>
    d.select().from(appSchema.members).where(eq(appSchema.members.id, input.id)).limit(1)
  );
  if (!member) {
    notFound({
      errors,
      resourceId: input.id,
      message: `Member ${input.id} not found`,
    });
  }
  return member;
});
```

<!-- role: step -->
## Return null to the page

<!-- role: code -->
<!-- file: apps/my-app-web/lib/find-member.ts | focus: lines 13 to 15 | point at: result.isDefined -->
```ts
import { createServiceClient, safe } from '@netscript/sdk/client';
import { MembersContractV1 } from '@my-app/contracts';

const members = createServiceClient({
  contract: MembersContractV1,
  serviceName: 'members',
});

export async function findMember(id: string) {
  const result = await safe(members.getById({ id }));
  if (result.isSuccess) return result.data;

  if (result.isDefined && result.error.code === 'NOT_FOUND') {
    return null;
  }
  throw result.error;
}
```

<!-- role: margin-note -->
Test `isSuccess` before you read `data`. Otherwise TypeScript reports `TS18048: 'result.data' is possibly 'undefined'`.

<!-- role: body -->
The test on `isDefined` matters. The service also returns `NOT_FOUND` when it has no such route, for example during a deployment. That error has `isDefined: false`, and `findMember` throws it.

<!-- role: step -->
## Return status 404

<!-- role: body -->
The handler sets the response status. The page renders the same data in both cases.

<!-- role: code -->
<!-- file: apps/my-app-web/routes/members/[id].tsx | focus: line 7 | point at: status -->
```tsx
import { findMember } from '@app/lib/find-member.ts';
import { define } from '@app/utils.ts';

export const handler = define.handlers({
  GET: async (ctx) => {
    const member = await findMember(ctx.params.id);
    return { data: { member }, status: member ? 200 : 404 };
  },
});

export default define.page<typeof handler>(({ data }) => (
  <main>
    <h1>{data.member?.name ?? 'Member not found'}</h1>
    {data.member && <p>{data.member.email}</p>}
  </main>
));
```

<!-- role: margin-note -->
Set the status as well as the text. Without it the page returns 200, and monitors, caches and search engines record the missing member as a page.

<!-- role: section -->
## Compare the responses

<!-- role: body -->
Ask for an ID that does not exist, then for one that is not a UUID.

<!-- role: code -->
<!-- file: Terminal | focus: line 2 | point at: 7b0e6c1e -->
```bash
MEMBERS=http://localhost:58804   # your port differs
curl $MEMBERS/api/members/7b0e6c1e-0000-4000-8000-000000000000
curl $MEMBERS/api/members/abc
```

<!-- role: result -->
```json
{"defined":true,"code":"NOT_FOUND","status":404,"message":"Member 7b0e6c1e-0000-4000-8000-000000000000 not found","data":{"resourceType":"resource","resourceId":"7b0e6c1e-0000-4000-8000-000000000000"}}
{"defined":false,"code":"BAD_REQUEST","status":400,"message":"Input validation failed","data":{"issues":[{"message":"Invalid UUID","path":["id"]}]}}
```

<!-- role: figure -->
<!-- draw: one call "findMember(id)" that splits into five outcomes. The reader picks: an existing ID, an unknown ID, an invalid ID, a service without the route, a stopped service. The path lights up and ends at "Member page", "404 page" or "Error page". Beside the path: isSuccess, isDefined, code, status. -->
Five results of `findMember` and the page each one renders.

<!-- role: table -->
| Call | `isSuccess` | `isDefined` | Code and status | Page |
| --- | --- | --- | --- | --- |
| Existing ID | `true` | `false` | 200 | 200, `Maya Rossi` |
| Unknown ID | `false` | `true` | `NOT_FOUND`, 404 | 404, `Member not found` |
| Invalid ID | `false` | `false` | `BAD_REQUEST`, 400 | Error page |
| The service has no `getById` route | `false` | `false` | `NOT_FOUND`, 404 | Error page |
| The service is stopped | `false` | `false` | `fetch failed`, no status | Error page |

<!-- role: caption -->
The unknown ID and the missing route have the same code and status. `isDefined` separates them.

<!-- role: section -->
## Timeouts and retries

<!-- role: body -->
A call has no timeout unless you set one. `getById` changes nothing, so it can run again. Pass both options as the second argument:

<!-- role: code -->
<!-- file: apps/my-app-web/lib/find-member.ts | focus: lines 3 to 5 | point at: retry -->
```ts
const result = await safe(members.getById({ id }, {
  context: {
    signal: AbortSignal.timeout(2_000),
    retry: 2,
    retryDelay: 200,
  },
}));
```

<!-- role: margin-note -->
`retry` also repeats a declared error. With `retry: 2` a missing member costs three requests and 400 ms of waiting.

<!-- role: recovery -->
**Message:** `TypeError: fetch failed`
**Cause:** The `members` process is not reachable.
**Fix:** Check `members` in the Aspire dashboard. With the options above, our call failed after 412 ms.

<!-- role: recovery -->
**Message:** `Service URL not found for "members" (http). Expected environment variable: services__members__http__0`
**Cause:** This process did not get the address of `members` from Aspire.
**Fix:** Add `members` to `ServiceReferences` for the app in `appsettings.json` and run `netscript generate aspire`.

<!-- role: section -->
## Declare a different error

<!-- role: body -->
Use `NOT_FOUND` for an ID that matches nothing. If the record exists and a rule refuses the request, declare an error for that rule in the contract, such as `ALREADY_MEMBER`. If the record belongs to another customer, return `NOT_FOUND`, so the response does not confirm that it exists.

<!-- role: section -->
## Operation

<!-- role: body -->
A declared error appears in the trace under `orpc.v1/members/getById`. Alert on 5xx responses and on `fetch failed`. A 404 for a missing record is a normal response.

<!-- role: next -->
- [Define a contract operation](/guides/apis/define-a-contract/)
- [Service client reference](/reference/sdk/client/)
