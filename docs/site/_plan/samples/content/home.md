<!-- role: eyebrow -->
NetScript documentation

<!-- role: title -->
# A TypeScript framework for full-stack web apps and distributed systems.

<!-- role: lede -->
Pages, APIs, background jobs and AI agents in one project on Deno, Fresh and Preact. Run a service inside the web app or on its own server. The code that calls it stays the same.

<!-- role: code -->
<!-- file: Terminal | focus: line 1 | point at: {{version}} -->
```bash
deno run -A jsr:@netscript/cli@{{version}} init my-app
cd my-app
deno task dev
```

<!-- role: meta -->
The web app needs only Deno {{version.deno}}. To run services and jobs beside it, install the Aspire CLI and the .NET SDK.

<!-- role: section -->
## A feature in four files

<!-- role: body -->
An administrator invites someone by email. The service checks the role and stores the invitation. A worker sends the email.

<!-- role: figure -->
<!-- draw: left, the form in the browser with maya@acme.example and the message "Maya Rossi is already a member." under the field. Right, the same request as the API answers it: 409 with the code ALREADY_MEMBER. Tabs switch between five requests from the run: no session 401, not an administrator 403, not an address 400, already a member 409, sent 200. -->
The handler writes the message. The form shows it next to the field.

<!-- role: subsection -->
### Describe the operation

<!-- role: body -->
The service checks the session, the role and the input before it calls your handler. The OpenAPI document comes from the same file.

<!-- role: margin-note -->
Shared by the service and the web app

<!-- role: code -->
<!-- file: contracts/versions/v1/members.contract.ts (excerpt) | focus: line 3 | point at: roles -->
```ts
invite: baseContract
  .route({ method: 'POST', path: '/members/invitations' })
  .meta({ access: { authentication: 'required', authorization: { roles: ['admin'] } } })
  .errors({ ALREADY_MEMBER: { status: 409, data: z.object({ name: z.string() }) } })
  .input(z.object({ email: z.email() }))
  .output(z.object({ id: z.string(), email: z.email() })),
```

<!-- role: subsection -->
### Write the handler

<!-- role: body -->
`errors.ALREADY_MEMBER` exists because the contract declares it. A second request for the same address returns the stored invitation. To save the row and the job in one transaction, use the [command outbox](/guides/apis/accept-retries-safely/).

<!-- role: margin-note -->
Runs in the `members` service

<!-- role: code -->
<!-- file: services/members/src/routers/invite.ts (excerpt) | focus: line 14 | point at: triggerJob -->
```ts
export const invite = v1.members.invite.handler(async ({ input, errors }) => {
  const member = await db.client.member.findUnique({ where: { email: input.email } });
  if (member) {
    throw errors.ALREADY_MEMBER({
      message: `${member.name} is already a member.`,
      data: { name: member.name },
    });
  }
  const invitation = await db.client.invitation.upsert({
    where: { email: input.email },
    create: { email: input.email },
    update: {},
  });
  await jobs.triggerJob({ id: 'send-invitation', payload: invitation });
  return invitation;
});
```

<!-- role: subsection -->
### Send the email from a worker

<!-- role: body -->
The response does not wait for the email. If the email API fails, the worker tries up to five more times. The idempotency key tells the API that a repeated request is the same email, so it sends one.

<!-- role: margin-note -->
Runs in the `workers` process

<!-- role: code -->
<!-- file: workers/jobs/send-invitation.ts (excerpt) | focus: line 3 | point at: idempotencyKey -->
```ts
const sendInvitation = defineJobHandler(invitation, async ({ payload, signal }) => {
  const result = await email.send({
    idempotencyKey: `invitation-${payload.id}`,
    from: { email: 'team@acme.example' },
    to: [{ email: payload.email }],
    subject: 'Join your team on Acme',
    text: `Accept the invitation: https://acme.example/invitations/${payload.id}`,
  }, { signal });
  if (result.status !== 'provider_accepted') throw new Error(`Email: ${result.status}`);
  return createSuccessResult({ messageId: result.providerMessageId });
});
```

<!-- role: subsection -->
### Build the form

<!-- role: body -->
The server checks the form again and calls the service as the signed-in user. The form also works when the browser runs no JavaScript.

<!-- role: margin-note -->
Runs in `my-app-web`

<!-- role: code -->
<!-- file: apps/my-app-web/routes/members/invite.tsx (excerpt) | focus: line 7 | point at: formErrors -->
```tsx
const schema = z.object({ email: z.email('Enter an email address.') });

function InviteForm({ fields: { email }, ...form }: RuntimeFormState<z.input<typeof schema>>) {
  return (
    <form {...form.formProps}>
      <input {...form.csrfInputProps} />
      <FormField name={email.id} label='Email' error={email.error ?? form.formErrors[0]}>
        <Input {...email.controlProps({ type: 'email' })} />
      </FormField>
      <Button type='submit'>Send invitation</Button>
    </form>
  );
}

export const { default: page, handler } = definePage()
  .withForm('invite', InviteForm, {
    schema,
    mutate: async (input, { req }) => {
      const { client, context } = await membersClient(req);
      return client.invite(input, { context });
    },
    redirectTo: () => '/dashboard',
  })
  .build('/members/invite');
```

<!-- role: caption -->
The [complete project](/learn/members/02/) also has the two tables, the email settings and the file that creates the client.

<!-- role: subsection -->
### Rename a field

<!-- role: body -->
Change `email` to `address` in the contract. The type check finds three lines in the handler and one in the form.

<!-- role: result -->
```text
services/members/src/routers/invite.ts:6:76
services/members/src/routers/invite.ts:14:27
services/members/src/routers/invite.ts:15:28
  Property 'email' does not exist on type '{ address: string; }'.
apps/my-app-web/routes/members/invite.tsx:28:28
  Property 'address' is missing in type '{ email: string; }'
  but required in type '{ address: string; }'.
```

<!-- role: subsection -->
### Use it from an AI agent

<!-- role: body -->
The tool calls the service as the signed-in user, so the role check also applies to the agent. When the service refuses, the model receives the message.

<!-- role: margin-note -->
Runs in `my-app-web`

<!-- role: code -->
<!-- file: apps/my-app-web/lib/invite-agent.ts (excerpt) | focus: line 7 | point at: client.invite -->
```ts
const inviteMember = defineAiTool('invite_member')
  .describe('Invite a person to the team by email.')
  .parameters({ type: 'object', properties: { email: { type: 'string' } } })
  .input(z.object({ email: z.email() }))
  .server(async (input) => {
    const { client, context } = await membersClient(request);
    return client.invite(input, { context });
  });
const tools = createToolRegistry([inviteMember]);
const agent = createAgentLoop({ modelProvider, tools, defaultMaxSteps: 4 });

for await (const chunk of agent.run({ model, messages, tools: tools.list() })) send(chunk);
```

<!-- role: table -->
| Signed in as | The agent invites | Result of the tool |
| --- | --- | --- |
| Administrator | `maya@acme.example` | `Maya Rossi is already a member.` |
| Administrator | `jonas@example.com` | `{"id":"c5a6ab52-…","email":"jonas@example.com"}` |
| Viewer | `jonas@example.com` | `Forbidden` |

<!-- role: section -->
## Included in NetScript

<!-- role: body -->
A new project contains the web app. Add the other parts later.

<!-- role: subsection -->
### Web app
<!-- role: body -->
Fresh renders pages on the server. Only the parts that need the browser send code to it. The components are source files in your project.

<!-- role: subsection -->
### Services
<!-- role: body -->
Typed operations with access rules, an OpenAPI document and a typed client.
<!-- role: code -->
```bash
netscript service add --name members
```

<!-- role: subsection -->
### Database
<!-- role: body -->
PostgreSQL, SQL Server, MySQL or SQLite, with migrations and generated types.
<!-- role: code -->
```bash
netscript db add postgres
```

<!-- role: subsection -->
### Background jobs
<!-- role: body -->
Retries, schedules and a dead letter queue. A task runs an existing Python or .NET program.
<!-- role: code -->
```bash
netscript plugin install worker --name workers
```

<!-- role: subsection -->
### Workflows
<!-- role: body -->
A saga stores each completed step. If one fails, it runs your code that undoes the earlier steps.
<!-- role: code -->
```bash
netscript plugin install saga --name sagas
```

<!-- role: subsection -->
### Webhooks and schedules
<!-- role: body -->
Start work from a signed webhook, a cron schedule or a new file.
<!-- role: code -->
```bash
netscript plugin install trigger --name triggers
```

<!-- role: subsection -->
### Live updates
<!-- role: body -->
A browser that loses its connection continues from the last update it received.
<!-- role: code -->
```bash
netscript plugin install stream --name streams
```

<!-- role: subsection -->
### Sign-in
<!-- role: body -->
Better Auth, WorkOS or an OAuth 2 provider. Look up users and groups in Active Directory.
<!-- role: code -->
```bash
netscript plugin install auth --name auth
```

<!-- role: subsection -->
### Notifications
<!-- role: body -->
Messages in the app, by email, push or SMS. Each person sets channels and quiet hours.
<!-- role: code -->
```bash
netscript plugin install notifications --name notifications
```

<!-- role: subsection -->
### AI agents
<!-- role: body -->
Tools with checked arguments, saved chats and a limit on the steps of a run.
<!-- role: code -->
```bash
netscript plugin install ai --name ai
```

<!-- role: subsection -->
### Traces and deployment
<!-- role: body -->
One trace follows a request through the service and the worker. Deploy to Docker, Kubernetes, Azure, Cloud Run or Deno Deploy.
<!-- role: code -->
```bash
netscript deploy
```

<!-- role: subsection -->
### Coding agents
<!-- role: body -->
Installs this manual for your version and 26 MCP tools. They read the docs, the job runs, the logs and the traces.
<!-- role: code -->
```bash
netscript agent init --with-docs
```

<!-- role: section -->
## Choose a theme

<!-- role: body -->
NetScript has 24 themes. Each one sets the colours, type, corners and density, in light and dark. The components are source files in your project, so you can also change how they work.

<!-- role: figure -->
<!-- draw: a list of eight themes next to the Members page of the same project. Studio Utility is chosen first. Choosing another theme changes the picture and adds --preset to the command at the top. A switch shows the page in light and dark. The last row opens the theme builder with all 24 themes. -->
The Members page in the chosen theme.

<!-- role: caption -->
To use your own colour, open the [theme builder](/create/). It checks the contrast in light and dark.

<!-- role: section -->
## Run a service inside the web app or on its own server

<!-- role: body -->
One build variable decides where the members service runs. The contract, the handler and the form stay the same.

<!-- role: code -->
<!-- file: Inside the web app | focus: line 1 | point at: NETSCRIPT_UNIFIED_SERVICES -->
```bash
NETSCRIPT_UNIFIED_SERVICES=members deno task build
```

<!-- role: code -->
<!-- file: On its own server | focus: line 1 | point at: build -->
```bash
deno task build
```

<!-- role: figure -->
<!-- draw: two states of one drawing. State 1: the block my-app-web contains the block members, joined by "function call". State 2: my-app-web and members are two blocks, joined by "HTTP". In both, the worker, the queue and the database stay where they are. A switch moves between the states. -->
We invited an existing member and a new address, with and without browser JavaScript. Both builds gave the same results.

<!-- role: section -->
## Recover a job after a crash

<!-- role: body -->
We killed the worker while its request to the email API was open. The queue offered the job again after 61 seconds. A second worker sent the same idempotency key, and the API sent one email.

<!-- role: figure -->
<!-- draw: the crash figure with the times of run/crash.txt. 0 s the form returns. 0.07 s the email API accepts the request. 0.13 s the worker is killed. 61.4 s the second worker claims the job. 61.5 s it finishes. Same key on both requests. -->
Recorded with a local server that follows the idempotency rule of the Resend API.

<!-- role: caption -->
Delivery is at least once. [Background jobs and crash recovery](concept-what-survives-a-restart.md) lists what your code must handle.

<!-- role: section -->
## NetScript benchmarks

<!-- role: body -->
On the full application at 4 vCPU, NetScript-next served 5,934 requests per second with a p99 latency of 38.1 ms. NetScript-next is a prototype and not in a release. [Results, hardware and versions of every framework](/compare/).

<!-- role: section -->
## Before you choose NetScript

<!-- role: table -->
| Topic | What to expect |
| --- | --- |
| Stability | NetScript has not reached 1.0. A release can change an API. A project pins exact versions, so an upgrade happens when you run it. |
| Browser code | Preact. Keep your current framework if you depend on a large React, Vue or Svelte component library. |
| Local tools | Deno runs the web app. The Aspire CLI and the .NET SDK start all processes together. Database servers run in Docker. |
| Production | Background jobs need a worker process that keeps running and a Redis-compatible store. |
| A single small API | Hono or Fresh alone has fewer parts. |
| Licence | Apache 2.0 |

<!-- role: body -->
[Compare NetScript](/why/) with Next.js, SvelteKit, NestJS and Hono.

<!-- role: section -->
## Start here

<!-- role: subsection -->
### Create a project
<!-- role: body -->
Add a service and a database to an empty project.

<!-- role: subsection -->
### Open a complete app
<!-- role: body -->
Create a finished app and read its pages, jobs and workflow.

<!-- role: subsection -->
### Build the invitation
<!-- role: body -->
Write the four files above, step by step, with sign-in and tests.

<!-- role: subsection -->
### Look something up
<!-- role: body -->
Commands, packages, configuration and error codes.
