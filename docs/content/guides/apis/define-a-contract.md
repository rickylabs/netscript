---
type: guide
title: Define a contract operation
status: shipped
task: Add an operation to a contract, write its handler and call it from the web app
when: A page or another service needs a call that the contract does not have
touches:
  - { path: contracts/versions/v1/members.contract.ts, ownership: yours }
  - { path: services/members/src/routers/invite.ts, ownership: yours }
  - { path: services/members/src/routers/v1.ts, ownership: yours }
  - { path: apps/my-app-web/lib/invite-member.ts, ownership: yours }
commands:
  - netscript service add-handler
  - netscript contract inspect
symbols:
  - '@netscript/sdk/client#createServiceClient'
  - '@netscript/sdk/client#safe'
---

<!-- role: title -->
# Define a contract operation

<!-- role: lede -->
An administrator invites someone by email. Add that operation to the members contract, write its handler and call it from the web app.

<!-- role: meta -->
You need a project with a service and a database. This one has a `members` service and the tables `Member` and `Invitation`. You change two files and add two.

<!-- role: body -->
A contract operation is the typed description of one HTTP call: path, input, result, declared errors and access rule. The service implements it. Each caller imports it and gets its types from the same object.

<!-- role: step -->
## Add the operation to the contract

<!-- role: body -->
Import `routeMeta` and `accessMeta` from `@netscript/contracts`. Add `invite` to `MembersContractV1`.

<!-- role: code -->
<!-- file: contracts/versions/v1/members.contract.ts | focus: lines 4 to 9 | point at: ALREADY_MEMBER -->
```ts
invite: baseContract
  .meta(routeMeta({ method: 'POST', path: '/members/invitations' }))
  .meta(accessMeta({ authentication: 'none' }))
  .errors({
    ALREADY_MEMBER: {
      status: 409,
      data: z.object({ name: z.string() }),
    },
  })
  .input(z.object({ email: z.email() }))
  .output(z.object({ id: z.string(), email: z.email() })),
```

<!-- role: margin-note -->
`baseContract` already declares six errors, including `NOT_FOUND` (404), `FORBIDDEN` (403) and `RATE_LIMITED` (429). Add the ones that belong to your business rule.

<!-- role: body -->
`'none'` makes the operation public, so the check below runs without a session. Require a session and a role before you deploy:

<!-- role: code -->
<!-- file: contracts/versions/v1/members.contract.ts | focus: line 3 | point at: admin -->
```ts
.meta(accessMeta({
  authentication: 'required',
  authorization: { roles: ['admin'] },
}))
```

<!-- role: margin-note -->
With the auth plugin installed, the service returns 403 for an operation without `access`, even to a signed-in user. It rejects `'optional'` at startup.

<!-- role: step -->
## Write the handler

<!-- role: body -->
Put the handler in its own file and add `invite` to the object in `routers/v1.ts`. `input` and `errors` get their types from the contract.

<!-- role: code -->
<!-- file: services/members/src/routers/invite.ts | focus: lines 10 to 15 | point at: errors.ALREADY_MEMBER -->
```ts
import { eq } from 'drizzle-orm';
import { appSchema, db } from '@database';
import { v1 } from '@my-app/contracts';

export const invite = v1.members.invite.handler(async ({ input, errors }) => {
  const [member] = await db.spaces.app.execute((tx) =>
    tx.select().from(appSchema.members).where(eq(appSchema.members.email, input.email)).limit(1)
  );
  if (member) {
    throw errors.ALREADY_MEMBER({
      message: `${member.name} is already a member.`,
      data: { name: member.name },
    });
  }
  return await db.spaces.app.execute(async (tx) => {
    await tx
      .insert(appSchema.invitations)
      .values({ email: input.email })
      .onConflictDoNothing({ target: appSchema.invitations.email });
    const [row] = await tx
      .select()
      .from(appSchema.invitations)
      .where(eq(appSchema.invitations.email, input.email))
      .limit(1);
    return row!;
  });
});
```

<!-- role: margin-note -->
`netscript service add-handler members invite` writes a stub in `routers/v1.ts`. Until you replace it, the call returns 500 with `Not implemented: invite`.

<!-- role: step -->
## Call it from the web app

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

<!-- role: margin-note -->
Give each declared error a `data` schema. Without one, the client loses the types of all declared errors of that operation.

<!-- role: recovery -->
**Message:** `TS2345 [ERROR]: Argument of type '{}' is not assignable to parameter of type '{ email: string; }'.`
**Cause:** The contract requires `email` and this caller sends nothing.
**Fix:** Pass the address. If you add a field later, make it optional, so older callers keep working.

<!-- role: step -->
## Check the response

<!-- role: body -->
Copy the address of `members` from the Aspire dashboard. Maya is in the `Member` table.

<!-- role: code -->
<!-- file: Terminal | focus: lines 2 to 3 | point at: maya -->
```bash
MEMBERS=http://localhost:58804   # your port differs
curl -X POST $MEMBERS/api/members/invitations \
  -H 'content-type: application/json' -d '{"email":"maya@acme.example"}'
```

<!-- role: result -->
```json
{"defined":true,"code":"ALREADY_MEMBER","status":409,"message":"Maya Rossi is already a member.","data":{"name":"Maya Rossi"}}
```

<!-- role: recovery -->
**Message:** `{"error":"UNAUTHORIZED","message":"remote_session_bearer_missing"}`
**Cause:** The contract requires a session, or the router has no handler for the operation. TypeScript does not report a missing handler.
**Fix:** Add `invite` to `services/members/src/routers/v1.ts`, or sign in.

<!-- role: section -->
## Checks and responses

<!-- role: figure -->
<!-- draw: one request "POST /api/members/invitations" passing seven gates in a row: Session, Access rule, Body size, Input, Handler, Result, Response. The reader picks one of six requests and the line stops at the gate that rejects it, with the status beside it. The default request stops at "Handler" with 409 ALREADY_MEMBER. -->
The service runs each check in this order. A request stops at the first one that fails.

<!-- role: table -->
| Check | Response on failure | Defined in |
| --- | --- | --- |
| Session | 401 `UNAUTHORIZED` | `access.authentication` |
| Scopes and roles (the caller needs each one) | 403 `authz.missing-role:admin` | `access.authorization` |
| Body size, 1 MiB in a generated service | 413 `PAYLOAD_TOO_LARGE` | `bodyLimit.maxBytes` in `main.ts` |
| Input schema | 400 `BAD_REQUEST` with the failing field | `.input()` |
| Your rule | 409 `ALREADY_MEMBER` | `.errors()` and the handler |
| Unexpected exception | 500 `INTERNAL_SERVER_ERROR` | The handler threw an error the contract does not declare |
| Result schema | 500 `Output validation failed` | `.output()` |

<!-- role: caption -->
A handler that returns the wrong shape fails in the service. The log names the operation and the request ID.

<!-- role: section -->
## Concurrency and retries

<!-- role: body -->
The handler reads `Member` and then writes `Invitation`, in two statements. If the person joins between them, the invitation stays in the table. Check `Member` again when someone accepts an invitation.

<!-- role: body -->
NetScript does not deduplicate calls. A second `invite` runs the handler again. It returns the same row, because `email` is unique and the handler uses `upsert`. When a retry must return the first result of any write, use `defineCommand` from `@netscript/service/commands`. A command commits its idempotency receipt with your write and needs PostgreSQL.

<!-- role: section -->
## Deployment order

<!-- role: body -->
Deploy the service before its callers. A new caller that reaches an old service gets a 404 with `isDefined: false`. After release, add optional fields only. Put a breaking change in a new contract version under `contracts/versions/`.

<!-- role: section -->
## Operation

<!-- role: body -->
The trace names this call `orpc.v1/members/invite`. Its child spans `validate_input`, `handler` and `validate_output` separate schema time from your code. `netscript contract inspect members` lists the operation, and `/api/docs` on the service gives you a form to try it.

<!-- role: next -->
- [Handle a missing record](/guides/apis/handle-a-missing-record/)
- [Run a background job](/guides/jobs/run-a-job/)
- [Service client reference](/reference/sdk/client/)
