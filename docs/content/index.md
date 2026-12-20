---
type: home
title: 'NetScript: a TypeScript framework for full-stack web apps and distributed systems'
status: shipped
task: Build pages, APIs, background jobs and AI agents in one TypeScript project
when: You want to see what NetScript does before you create a project
---

<!-- role: title -->

# A TypeScript framework for full-stack web apps and distributed systems.

<!-- role: lede -->

Pages, APIs, background jobs and AI agents in one project on Deno, Fresh and Preact. Run a service
inside the web app or on its own server. The code that calls it stays the same.

<!-- role: code -->
<!-- file: Terminal | choices: starter and theme -->

```bash
deno run -A jsr:@netscript/cli@{{version}} \
  init my-app
cd my-app
deno task dev
```

<!-- role: meta -->

The web app needs only Deno {{version.deno}}. To run services and jobs beside it, install the Aspire
CLI and the .NET SDK.

<!-- role: section -->
<!-- layout: files -->

## A feature in four files

<!-- role: body -->

An administrator invites someone by email. The service checks the role and stores the invitation. A
worker sends the email.

<!-- role: figure -->
<!-- drawing: answers -->

The service returns the message. The form shows it beside the email field.

<!-- role: subsection -->
<!-- number: 1 -->

### Describe the operation

<!-- role: body -->

The service checks the session, the role and the input before it calls your handler. The OpenAPI
document comes from the same file.

<!-- role: margin-note -->

Shared by the service and the web app

<!-- role: code -->
<!-- file: contracts/versions/v1/members.contract.ts (excerpt) -->

```ts
invite: baseContract
  .route({ method: 'POST', path: '/members/invitations' })
  .meta({ access: { authentication: 'required', authorization: { roles: ['admin'] } } })
  .errors({ ALREADY_MEMBER: { status: 409, data: z.object({ name: z.string() }) } })
  .input(z.object({ email: z.email() }))
  .output(z.object({ id: z.string(), email: z.email() })),
```

<!-- role: subsection -->
<!-- number: 2 -->

### Write the handler

<!-- role: body -->

`errors.ALREADY_MEMBER` exists because the contract declares it. A second request for the same
address returns the stored invitation. To save the row and the job in one transaction, use the
[command outbox](/guides/apis/accept-retries-safely/).

<!-- role: margin-note -->

Runs in the `members` service

<!-- role: code -->
<!-- file: services/members/src/routers/invite.ts (excerpt) -->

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
<!-- number: 3 -->

### Send the email from a worker

<!-- role: body -->

The response does not wait for the email. If the email API fails, the worker tries up to five more
times. The idempotency key marks a repeated request as the same send, so the API delivers one email.

<!-- role: margin-note -->

Runs in the `workers` process

<!-- role: code -->
<!-- file: workers/jobs/send-invitation.ts (excerpt) -->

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
<!-- number: 4 -->

### Build the form

<!-- role: body -->

The server checks the form again and calls the service as the signed-in user. The form also works
when the browser runs no JavaScript.

<!-- role: margin-note -->

Runs in `my-app-web`

<!-- role: code -->
<!-- file: apps/my-app-web/routes/members/invite.tsx (excerpt) -->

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
  .withRoute(routes.members.invite.$route)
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

The [complete project](/learn/members/02/) also has the two tables, the email settings and the file
that creates the client.

<!-- role: subsection -->

### Rename a field

<!-- role: body -->

Change `email` to `address` in the contract. The type check finds three lines in the handler and one
in the form.

<!-- role: result -->
<!-- label: deno task check -->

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

The tool calls the service as the signed-in user, so the role check also applies to the agent. When
the service refuses, the model receives the message.

<!-- role: margin-note -->

Runs in `my-app-web`

<!-- role: code -->
<!-- file: apps/my-app-web/lib/invite-agent.ts (excerpt) -->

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
return agent.run({ model, messages, tools: tools.list() });
```

<!-- role: table -->

| Signed in as  | The agent invites   | Result of the tool                                |
| ------------- | ------------------- | ------------------------------------------------- |
| Administrator | `maya@acme.example` | `Maya Rossi is already a member.`                 |
| Administrator | `jonas@example.com` | `{"id":"c5a6ab52-…","email":"jonas@example.com"}` |
| Viewer        | `jonas@example.com` | `Forbidden`                                       |

<!-- role: section -->
<!-- layout: rows -->

## Included in NetScript

<!-- role: body -->

A new project contains the web app. Add the other parts later.

<!-- role: subsection -->
<!-- mark: pages -->

### Web app

<!-- role: body -->

Fresh renders pages on the server. Only the parts that need the browser send code to it. The
components are source files in your project.

<!-- role: meta -->

In every project

<!-- role: subsection -->
<!-- mark: charts -->

### Charts

<!-- role: body -->

The server renders 16 charts and plots in your theme. Use `@netscript/charts/a2ui` for generated
interfaces.

<!-- role: code -->

```bash
deno add jsr:@netscript/charts
```

<!-- role: subsection -->
<!-- mark: contracts -->

### Services

<!-- role: body -->

Typed operations with access rules, an OpenAPI document and a typed client.

<!-- role: code -->

```bash
netscript service add --name members
```

<!-- role: subsection -->
<!-- mark: data -->

### Database

<!-- role: body -->

PostgreSQL, SQL Server, MySQL or SQLite, with migrations and generated types.

<!-- role: code -->

```bash
netscript db add postgres
```

<!-- role: subsection -->
<!-- mark: jobs -->

### Background jobs

<!-- role: body -->

Retries, schedules and a dead letter queue. A task runs an existing Python or .NET program.

<!-- role: code -->

```bash
netscript plugin install worker --name workers
```

<!-- role: subsection -->
<!-- mark: sagas -->

### Workflows

<!-- role: body -->

A saga stores each completed step. If one fails, it runs your code that undoes the earlier steps.

<!-- role: code -->

```bash
netscript plugin install saga --name sagas
```

<!-- role: subsection -->
<!-- mark: triggers -->

### Webhooks and schedules

<!-- role: body -->

Start work from a signed webhook, a cron schedule or a new file.

<!-- role: code -->

```bash
netscript plugin install trigger --name triggers
```

<!-- role: subsection -->
<!-- mark: streams -->

### Live updates

<!-- role: body -->

A browser that loses its connection continues from the last update it received.

<!-- role: code -->

```bash
netscript plugin install stream --name streams
```

<!-- role: subsection -->
<!-- mark: auth -->

### Sign-in

<!-- role: body -->

Better Auth, WorkOS or an OAuth 2 provider. Look up users and groups in Active Directory.

<!-- role: code -->

```bash
netscript plugin install auth --name auth
```

<!-- role: subsection -->
<!-- mark: notify -->

### Notifications

<!-- role: body -->

Messages in the app, by email, push or SMS. Each person sets channels and quiet hours.

<!-- role: code -->

```bash
netscript plugin install notifications --name notifications
```

<!-- role: subsection -->
<!-- mark: agents -->

### AI agents

<!-- role: body -->

Tools with checked arguments, saved chats and a step limit per run.

<!-- role: code -->

```bash
netscript plugin install ai --name ai
```

<!-- role: subsection -->
<!-- mark: telemetry -->

### Traces and deployment

<!-- role: body -->

One trace follows a request through the service and the worker. Deploy to Docker, Kubernetes, Azure,
Cloud Run or Deno Deploy.

<!-- role: code -->

```bash
netscript deploy
```

<!-- role: subsection -->
<!-- mark: mcp -->

### Coding agents

<!-- role: body -->

Installs the docs for your version and 28 MCP tools. They read the docs, the job runs, the logs and
the traces.

<!-- role: code -->

```bash
netscript agent init --with-docs
```

<!-- role: section -->
<!-- layout: themes -->

## Choose a theme

<!-- role: body -->

NetScript has 24 themes. Each one sets the colours, type, corners and density, in light and dark.
The components are source files in your project, so you can also change how they work.

<!-- role: figure -->
<!-- drawing: themes -->

To use your own colour, open the [theme builder](/create/). It checks the contrast in light and
dark.

<!-- role: section -->
<!-- layout: placement -->

## Run a service inside the web app or on its own server

<!-- role: body -->

One build variable decides where the members service runs. The contract, the handler and the form
stay the same.

<!-- role: subsection -->

### Inside the web app

<!-- role: code -->
<!-- file: Terminal -->

```bash
NETSCRIPT_UNIFIED_SERVICES=members deno task build
```

<!-- role: figure -->
<!-- drawing: placement, inside -->

<!-- role: subsection -->

### On its own server

<!-- role: code -->
<!-- file: Terminal -->

```bash
deno task build
```

<!-- role: figure -->
<!-- drawing: placement -->

<!-- role: caption -->

We invited an existing member and a new address, with and without browser JavaScript. Both builds
gave the same results.

<!-- role: section -->
<!-- layout: crash -->

## Recover a job after a crash

<!-- role: body -->

We killed the worker while its request to the email API was open. The queue offered the job again
after 61 seconds. A second worker sent the same idempotency key, and the API sent one email.

<!-- role: figure -->
<!-- drawing: crash -->

Recorded with a local server that follows the idempotency rule of the Resend API. Delivery is at
least once. [Background jobs and crash recovery](/concepts/durability/) lists what your code must
handle.

<!-- role: section -->
<!-- layout: benchmark -->

## NetScript benchmarks

<!-- role: body -->

NetScript-next served 5,934 requests per second with a p99 latency of 38.1 ms in the full
application test at 4 vCPU. NetScript-next is an unreleased prototype.

[Open the benchmarks](/benchmarks/)

<!-- role: figure -->
<!-- drawing: benchmark -->

<!-- role: section -->
<!-- layout: terms -->

## Before you choose NetScript

<!-- role: table -->

| Topic              | What to expect                                                                                                                    |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Stability          | NetScript has not reached 1.0. A release can change an API. A project pins exact versions, so an upgrade happens when you run it. |
| Browser code       | Preact. Keep your current framework if you depend on a large React, Vue or Svelte component library.                              |
| Local tools        | Deno runs the web app. The Aspire CLI and the .NET SDK start all processes together. Database servers run in Docker.              |
| Production         | Background jobs need a worker process that keeps running and a Redis-compatible store.                                            |
| A single small API | Hono or Fresh alone has fewer parts.                                                                                              |
| Licence            | Apache 2.0                                                                                                                        |

<!-- role: body -->

[Compare NetScript](/why/) with Next.js, SvelteKit, NestJS and Hono.

<!-- role: section -->
<!-- layout: links -->

## Start here

<!-- role: subsection -->

### [Create a project](/start/create-a-project/)

<!-- role: body -->

Run the web app and add a members service.

<!-- role: subsection -->

### [Run a starter](/starters/shop/)

<!-- role: body -->

Fulfil an order in the [shop](/starters/shop/), approve a note in the
[assistant](/starters/assistant/) or track a visit in [analytics](/starters/analytics/).

<!-- role: subsection -->

### [Build the invitation](/learn/members/01/)

<!-- role: body -->

Write the four files above, step by step, with sign-in and tests.

<!-- role: subsection -->

### [Commands and packages](/reference/)

<!-- role: body -->

Commands, packages, configuration and error codes.
