<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/logo-dark.svg">
    <img src=".github/readme/logo-light.svg" alt="NetScript" width="232">
  </picture>
</h1>

**A TypeScript framework for full-stack web apps and distributed systems.**

Pages, APIs, background jobs and AI agents in one project on Deno, Fresh and Preact. Run a service
inside the web app or on its own server. The code that calls it stays the same.

[![JSR](https://jsr.io/badges/@netscript)](https://jsr.io/@netscript)
[![CI](https://github.com/rickylabs/netscript/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/rickylabs/netscript/actions/workflows/ci.yml)
[![License](https://img.shields.io/github/license/rickylabs/netscript)](LICENSE)

**[Website](https://rickylabs.github.io/netscript/)**&emsp;[Docs](https://rickylabs.github.io/netscript/docs/)&emsp;[Benchmarks](https://rickylabs.github.io/netscript/benchmarks/)&emsp;[Themes](https://rickylabs.github.io/netscript/create/)

<p>
  <a href="https://rickylabs.github.io/netscript/">
  <picture>
    <source media="(prefers-color-scheme: dark) and (min-width: 601px)" srcset=".github/readme/system-dark.svg">
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/system-phone-dark.svg">
    <source media="(max-width: 600px)" srcset=".github/readme/system-phone-light.svg">
    <img src=".github/readme/system-light.svg" alt="The parts of a NetScript app. Browsers reach the web app. The web app and its AI agents call the services. Services, webhooks and the scheduler put jobs into Redis, and a worker runs them and sends email. Sagas and services store their data in PostgreSQL. Streams bring changes back to the web app." width="922">
  </picture>
  </a>
</p>

This system runs on the [website](https://rickylabs.github.io/netscript/). Press any part there to
send a signal through it.

## Quickstart

You need [Deno](https://docs.deno.com/runtime/getting_started/installation/), the
[Aspire CLI](https://aspire.dev) and Docker. Aspire runs PostgreSQL and Garnet, a Redis-compatible
cache, in containers.

<!-- readme-quickstart:start -->

```bash
# Install the netscript command
deno install --global --allow-all --name netscript --minimum-dependency-age=0 jsr:@netscript/cli@<version>

# Create a web app with a service
netscript init my-app --db postgres --service --yes
```

Replace `<version>` with the version on [jsr.io/@netscript/cli](https://jsr.io/@netscript/cli). The
option `--minimum-dependency-age=0` lets Deno install a version from the last 24 hours.

```bash
# Start the databases, service and app
cd my-app/aspire
aspire restore
aspire start
aspire wait main --status healthy --timeout 60
```

`aspire start` prints the address of the dashboard, which shows the port, the logs and the traces of
every process.

```bash
# Create tables and example data
cd ..
netscript db init --name init
netscript db generate
netscript db seed

# Check the service on its port
aspire wait users --status healthy --timeout 60 --apphost aspire/apphost.mts
curl --fail-with-body --show-error --max-time 15 http://localhost:<port>/health
```

<!-- readme-quickstart:end -->

To see the web app, open the address of `my-app-web` in the dashboard. The
[quickstart guide](https://rickylabs.github.io/netscript/quickstart/) continues with the generated
pages and a first feature.

## Architecture

The software you build is not limited to what NetScript ships. A service has four levels, and each
one leaves more of the decisions to you. Move down a level when you need more control: your
contracts and handlers stay as they are.

<p>
  <picture>
    <source media="(prefers-color-scheme: dark) and (min-width: 601px)" srcset=".github/readme/levels-dark.svg">
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/levels-phone-dark.svg">
    <source media="(max-width: 600px)" srcset=".github/readme/levels-phone-light.svg">
    <img src=".github/readme/levels-light.svg" alt="The same service on four levels. Level 3, function: defineService() has all parts in one piece. Level 2, builder: createService() is a chain of the parts. Level 1, factories: your own app connects the parts, with your own sign-in and roles. Level 0, ports: your own sign-in takes the place of the one from NetScript, and all other parts stay." width="922">
  </picture>
</p>

The samples leave out their imports and the values that your app already has.

### Level 3: function

One function with defaults gives the service typed calls, REST routes, an OpenAPI document, an API
reference, health checks, CORS for the origins you name, logs and traces. Authentication is
required, and a public service has to say so. The roles come from the [contract](#contracts).

```ts
await defineService(router, {
  name: 'members',
  auth: {
    authn: { authenticator },
    authz: { authorizer: createContractAuthorizer(contract) },
  },
  db,
});
```

### Level 2: builder

`createService()` adds the same parts one by one. You choose which ones the service has, and
configure each of them.

```ts
await createService(router, { name: 'members' })
  .withRPC()
  .withOpenAPI({ title: 'Members' })
  .withDocs()
  .withHealth()
  .withCors({ origin: 'https://acme.example' })
  .withLogger()
  .withAuthn({ authenticator })
  .withAuthz({
    authorizer: createContractAuthorizer(contract),
  })
  .withDatabase(db)
  .serve();
```

### Level 1: factories

The handlers behind these parts are also functions of their own. Here a plain Hono app takes four of
them, next to your own middleware for the session.

```ts
const rpc = createRPCHandler(router, { serviceName });
const app = new Hono();

app.get('/api/openapi.json', createOpenAPISpec(router, info));
app.get('/api/docs', createScalarDocs({ specUrl }));
app.get('/health', createHealthHandler());
app.use('/api/rpc/*', requireSession);
app.all('/api/rpc/*', async (c) => {
  const call = await rpc.handle(c.req.raw, {
    prefix: '/api/rpc',
    context: { db },
  });
  return call.matched ? call.response : c.notFound();
});

Deno.serve(app.fetch);
```

### Level 0: ports

A port is the interface behind a part. Implement it, and pass it to one of the levels above:
`defineService()` and `createService()` take an instance of this class as their `authenticator`.

```ts
class ApiKeyAuthenticator implements AuthenticatorPort {
  async authenticate(request: AuthnRequest): Promise<AuthnResult> {
    const key = await apiKeys.find(request.header('x-api-key'));
    if (!key) return { ok: false, reason: 'unknown-key' };
    return { ok: true, principal: key.principal };
  }
}
```

Queues, sign-in, email, text messages, push notifications and AI models stand behind ports too, and
NetScript ships the adapters. Move from Deno KV to Redis or from Better Auth to WorkOS, and the code
that sends a message or checks a session stays the same.

The [website](https://rickylabs.github.io/netscript/#levels) shows on every level which line adds
which part.

### Contracts

The contract comes before the code. It declares the route, the access rule, the input, the errors
and the output.

```ts
// contracts/members.ts
invite: baseContract
  .meta(routeMeta({
    method: 'POST',
    path: '/members/invitations',
  }))
  .meta(accessMeta({
    authentication: 'required',
    authorization: { roles: ['admin'] },
  }))
  .input(z.object({ email: z.email() }))
  .errors({
    ALREADY_MEMBER: { status: 409, data: Name },
  })
  .output(Invitation),
```

The service checks the session, the role and the input before it calls your handler. The REST route,
the OpenAPI document and the client come from the same contract. Rename a field, and the compiler
shows every line that still uses the old name.

### Processes

A service runs inside the web app or on its own server. One line of the client decides it:

```ts
// apps/web/lib/clients.ts
export const members = createServiceClient({
  contract,
  serviceName: 'members',
  contributions: [userSession],
  transport: createInProcessTransport({ app }),
});
```

With `createInProcessTransport()`, a call is a function call that never leaves the process. Without
it, the client sends an HTTP request to the service. The access rule, the input check and the typed
errors are the same in both, and so is the code of your pages.

Longer work leaves the request.
[Workers](https://rickylabs.github.io/netscript/background-processing/workers/) take jobs from a
queue and run them in their own process,
[sagas](https://rickylabs.github.io/netscript/durable-workflows/sagas/) keep the state of a workflow
over days, and [streams](https://rickylabs.github.io/netscript/durable-workflows/streams/) bring the
changes back to the browser. OpenTelemetry follows a request through all of these processes in
[one trace](https://rickylabs.github.io/netscript/observability/telemetry/), without tracing code in
your app.

### Pages

A page is one file that you read from top to bottom: its route, its data, its forms and its layout.
Each layer has its own cache time, and a slow layer arrives later in the same response.

```tsx
// apps/web/routes/[workspace]/members.tsx
export const { handler, default: page } = definePage()
  .withRouteContract({
    pathSchema: z.object({ workspace: z.string() }),
    searchSchema: z.object({
      page: z.coerce.number().int().min(1).catch(1),
    }),
  })
  .withStreaming()
  .withLayer('teams', SidePanel, ({ path }) =>
    api.teams.list(path, { staleTime: HOUR, cacheTime: DAY }))
  .withLayer('members', MemberTable, {
    loader: ({ path, search }) =>
      api.members.list({ ...path, ...search }),
    delivery: 'stream',
    fallback: <TableSkeleton />,
  })
  .withForm('invite', InviteForm, {
    schema: z.object({ email: z.email() }),
    mutate: (values, { req }) =>
      members.invite(values, { context: sessionOf(req) }),
  })
  .withLayout((slots) => (
    <main>
      <aside>{slots.teams()}</aside>
      <section>{slots.members()}</section>
      <section>{slots.invite()}</section>
    </main>
  ))
  .build();

export { page as default };
```

Path, search, data and form values keep their types from the first line to the last. The
[website](https://rickylabs.github.io/netscript/#pages) shows such a page next to its code.

## What is included

| Area                                                                                   | What it does                                                                          |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| [Pages](https://rickylabs.github.io/netscript/web-layer/)                              | Server rendering, typed routes, forms, partials and islands                           |
| [Components](https://rickylabs.github.io/netscript/design-system/components/)          | 103 components, copied into your project as source code                               |
| [Charts](https://rickylabs.github.io/netscript/reference/charts/)                      | 17 kinds, rendered on the server as HTML and CSS                                      |
| [Services](https://rickylabs.github.io/netscript/services-sdk/services/)               | Typed calls and REST from one contract, OpenAPI, health checks, CORS and TLS          |
| [SDK](https://rickylabs.github.io/netscript/services-sdk/sdk/)                         | Typed clients, a query cache, service discovery and live collections                  |
| [Database](https://rickylabs.github.io/netscript/data-persistence/database/)           | Drizzle with migrations and seeds for PostgreSQL, MySQL, SQL Server, SQLite and Turso |
| [Queues](https://rickylabs.github.io/netscript/data-persistence/kv-queues-cron/)       | Redis, RabbitMQ, PostgreSQL or Deno KV, and a key-value store on Redis or Deno KV     |
| [Commands](https://rickylabs.github.io/netscript/services-sdk/commands/)               | A write, its receipt, an audit record and an outbox message in one transaction        |
| [Jobs](https://rickylabs.github.io/netscript/background-processing/workers/)           | Leases, retries, progress and a dead letter queue                                     |
| [Tasks](https://rickylabs.github.io/netscript/background-processing/polyglot-tasks/)   | Python, .NET, shell, PowerShell and other programs, in the same trace                 |
| [Sagas](https://rickylabs.github.io/netscript/durable-workflows/sagas/)                | Workflows with stored state, timers and compensation                                  |
| [Streams](https://rickylabs.github.io/netscript/durable-workflows/streams/)            | Live data with replay after a lost connection, and changes from PostgreSQL            |
| [Triggers](https://rickylabs.github.io/netscript/durable-workflows/triggers/)          | Schedules with a time zone, signed webhooks and file changes                          |
| [Notifications](https://rickylabs.github.io/netscript/reference/plugin-notifications/) | Inbox, Web Push, Firebase, email and SMS, with topics and preferences                 |
| [Authentication](https://rickylabs.github.io/netscript/identity-access/auth/)          | Better Auth, WorkOS and 14 presets for OAuth and OpenID Connect                       |
| [Directory](https://rickylabs.github.io/netscript/identity-access/directory/)          | Users and groups from Active Directory and Samba                                      |
| [AI](https://rickylabs.github.io/netscript/ai/)                                        | Agents, tools with approvals, stored chats, generated views and an MCP client         |
| [Plugins](https://rickylabs.github.io/netscript/explanation/plugin-system/)            | A package format for services, tables, jobs, streams and pages                        |
| [Telemetry](https://rickylabs.github.io/netscript/observability/telemetry/)            | OpenTelemetry traces, metrics and logs across services, jobs and tasks                |
| [Desktop](https://rickylabs.github.io/netscript/reference/cli/commands/#packaging)     | The web app as an installed app on macOS, Windows and Linux                           |
| [Deployment](https://rickylabs.github.io/netscript/orchestration-runtime/)             | Ten targets, from one server to a Kubernetes cluster                                  |

## Plugins

Jobs, sagas, triggers, streams, sign-in, notifications and AI are plugins, and yours can do
everything they do. One package brings an API, workers, tables and pages into any NetScript app.

```ts
// plugins/billing/mod.ts
export const billingPlugin = definePlugin('@acme/plugin-billing', '1.0.0')
  .withFrontend({ export: './frontend', framework: 'fresh' })
  .withSdkClients([billingClient])
  .withService({ name: 'billing-api', entrypoint: './services/main.ts' })
  .withBackgroundProcessor({ name: 'invoice-sender', entrypoint: './bin/send.ts' })
  .withStreamTopics([{ name: 'billing.invoices', subject: 'billing.invoices.*' }])
  .withDatabaseSpaces([billingSpace])
  .withRuntimeConfigTopics([{ name: 'billing' }])
  .withDoctor('./doctor.ts')
  .withDependencies({ workers: workersPlugin })
  .build();
```

NetScript writes the wiring from this definition, in every app that installs the plugin. Publish it
on JSR for everybody, or keep it inside your company. One team builds billing, and every app gets it
with one command.

```bash
# Create a plugin in your project
netscript plugin new billing

# Add a published plugin to an app
netscript plugin install @acme/plugin-billing
```

`plugin new` creates two packages: one for your logic, and a thin one that connects it to NetScript.
`plugin install` adds the processes, the tables, the settings and the first files of a plugin to
your app. It takes the plugin from JSR, or from a folder with `--local-path`, and asks you before it
runs code from somebody else. The
[plugin guide](https://rickylabs.github.io/netscript/orchestration-runtime/how-to/author-a-plugin/)
builds a plugin step by step.

## Performance

This API reads and writes PostgreSQL through an ORM, on 4 vCPUs and with 64 connections. The table
has the eight fastest of the twelve stacks:

| Stack            | Requests per second | p99 in ms |
| ---------------- | ------------------: | --------: |
| **NetScript**    |          **15,218** |  **10.4** |
| Gin + GORM       |              13,189 |      15.5 |
| Spring Boot      |              11,976 |      16.6 |
| ASP.NET Core     |              11,393 |      14.0 |
| Express + Prisma |               7,107 |      30.5 |
| NestJS           |               5,220 |      42.3 |
| Rails            |               2,943 |      35.1 |
| Next.js          |               2,716 |      77.2 |

In the API tests, NetScript is compiled with Bun, each stack has 2 GiB of memory on an AMD Ryzen 7
255, and each figure is the fastest run. 75% of the requests read a list or a single record, and 25%
write.

- **Full application**: with authentication, rate limiting, Redis, an outbox and OpenTelemetry,
  NetScript is the fastest TypeScript stack. On 4 vCPUs it answers 5,934 requests per second with a
  p99 of 38 ms. NestJS follows with 2,676 and 78 ms.
- **Pages**: 3,511 pages per second with Bun and 3,045 with Deno, and 391 with Next.js. Each page
  shows 50 rows from PostgreSQL, on 2 vCPUs and with 32 connections. NetScript loads no script files
  for it, and Next.js loads 174 KB with gzip.
- **Cold start**: the API sends its first response after 130 ms on 1 vCPU, the median of 15 starts.

The [benchmarks](https://rickylabs.github.io/netscript/benchmarks/) show the results of all stacks,
the method and the source code. The charts on the
[website](https://rickylabs.github.io/netscript/#benchmarks) compare NetScript with any stack you
pick.

## Starters and themes

<p>
  <picture>
    <source media="(prefers-color-scheme: dark) and (min-width: 601px)" srcset=".github/readme/starters-dark.webp">
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/starters-phone-dark.webp">
    <source media="(max-width: 600px)" srcset=".github/readme/starters-phone-light.webp">
    <img src=".github/readme/starters-light.webp" alt="Screens of the four starters: a furniture shop, a chat that asks for approval before it plans a task, an analytics dashboard with daily visitors, and a finance overview with money in and out" width="880">
  </picture>
</p>

Create a project from a finished app:

```bash
netscript init my-app --from shop
```

| Starter     | What the app has                              |
| ----------- | --------------------------------------------- |
| `shop`      | A store with checkout, orders and an admin    |
| `assistant` | A chat with tools, notes, tasks and approvals |
| `analytics` | Page views, events and funnels                |
| `finance`   | Invoices, approvals, roles and an audit log   |

Every app works with all 24 themes. The
[theme builder](https://rickylabs.github.io/netscript/create/) changes colors, fonts and shapes in a
running app and gives you the command for your project.

## Coding agents

```bash
netscript agent init
```

The command connects Claude Code, VS Code, Zed or OpenCode to your project. The agent gets:

- **MCP server**: 35 tools for the docs, the exported functions, the database, traces, failed jobs
  and the running services.
- **Skills**: instructions for building, operating and reviewing a NetScript app.
- **Command rules**: the agent can add components and check the database. A migration needs your
  approval. A deployment and a database reset are refused.

The [agent guide](https://rickylabs.github.io/netscript/ai/agent-tooling/) describes the setup for
each of them.

## Deployment

`netscript deploy` runs the app on a Linux or Windows server, with Docker, Docker Compose or
Kubernetes, on Deno Deploy, on Google Cloud Run, or on Azure with App Service, Container Apps or
Kubernetes Service. On a server, each process is one binary that systemd or Windows runs as a
service. The web app and the services inside it run on Deno, Node.js or Bun, without a change in
your code.

```bash
netscript deploy compose plan
netscript deploy compose up
```

The [deployment guide](https://rickylabs.github.io/netscript/orchestration-runtime/how-to/deploy/)
covers permissions, databases and CI.

## Desktop

The installed app shows your pages in its own window and calls your services through the same
contract. Menus, the tray, dialogs and notifications come from the operating system.

```bash
netscript ui:add desktop
```

This command copies the tray menu, the dialogs, the window controls and the update prompt into your
web app. The
[desktop guide](https://rickylabs.github.io/netscript/web-layer/how-to/build-a-desktop-frontend/)
shows how to open your pages in a native window. Then one command builds the DMG, MSI, AppImage, DEB
or RPM packages:

```bash
netscript deploy desktop package
```

Updates are signed with Ed25519, and the app verifies them with your public key.

## Package map

NetScript has 46 packages and 7 plugins. Their names start with `@netscript/`.

<details>
<summary>All packages and plugins</summary>

**Web apps**

- [fresh](packages/fresh/README.md): typed routes, page builders, forms and partials
  ([JSR](https://jsr.io/@netscript/fresh))
- [fresh-runtime](packages/fresh-runtime/README.md): the web server, the build and the hydration of
  islands ([JSR](https://jsr.io/@netscript/fresh-runtime))
- [fresh-ui](packages/fresh-ui/README.md): the registry of components and the interactive primitives
  ([JSR](https://jsr.io/@netscript/fresh-ui))
- [fresh-ui-themes](packages/fresh-ui-themes/README.md): the themes and their design rules
  ([JSR](https://jsr.io/@netscript/fresh-ui-themes))
- [charts](packages/charts/README.md): charts as HTML and CSS
  ([JSR](https://jsr.io/@netscript/charts))

**Services and clients**

- [contracts](packages/contracts/README.md): the base contract, access rules and error codes
  ([JSR](https://jsr.io/@netscript/contracts))
- [service](packages/service/README.md): the service runtime, with OpenAPI, health checks and
  shutdown ([JSR](https://jsr.io/@netscript/service))
- [sdk](packages/sdk/README.md): typed clients, the query cache and service discovery
  ([JSR](https://jsr.io/@netscript/sdk))
- [config](packages/config/README.md): the project configuration
  ([JSR](https://jsr.io/@netscript/config))
- [runtime-config](packages/runtime-config/README.md): settings that change while the app runs
  ([JSR](https://jsr.io/@netscript/runtime-config))
- [logger](packages/logger/README.md): structured logs ([JSR](https://jsr.io/@netscript/logger))
- [telemetry](packages/telemetry/README.md): traces across services, queues and subprocesses
  ([JSR](https://jsr.io/@netscript/telemetry))

**Data**

- [database](packages/database/README.md): transactions, connection pools and command records
  ([JSR](https://jsr.io/@netscript/database))
- [database-drizzle](packages/database-drizzle/README.md): schemas, migrations and typed views for
  Drizzle ([JSR](https://jsr.io/@netscript/database-drizzle))
- [database-drizzle-postgres](packages/database-drizzle-postgres/README.md): PostgreSQL with row
  level security ([JSR](https://jsr.io/@netscript/database-drizzle-postgres))
- [database-drizzle-mysql](packages/database-drizzle-mysql/README.md): MySQL
  ([JSR](https://jsr.io/@netscript/database-drizzle-mysql))
- [database-drizzle-mssql](packages/database-drizzle-mssql/README.md): SQL Server
  ([JSR](https://jsr.io/@netscript/database-drizzle-mssql))
- [database-drizzle-sqlite](packages/database-drizzle-sqlite/README.md): SQLite
  ([JSR](https://jsr.io/@netscript/database-drizzle-sqlite))
- [database-drizzle-turso](packages/database-drizzle-turso/README.md): Turso, local or in the cloud
  ([JSR](https://jsr.io/@netscript/database-drizzle-turso))
- [kv](packages/kv/README.md): key-value data on Redis or Deno KV
  ([JSR](https://jsr.io/@netscript/kv))
- [queue](packages/queue/README.md): queues on Redis, RabbitMQ, PostgreSQL or Deno KV
  ([JSR](https://jsr.io/@netscript/queue))
- [cron](packages/cron/README.md): schedules, with a test clock
  ([JSR](https://jsr.io/@netscript/cron))
- [watchers](packages/watchers/README.md): file changes as events
  ([JSR](https://jsr.io/@netscript/watchers))

**Sign-in and directory**

- [auth-better-auth](packages/auth-better-auth/README.md): Better Auth
  ([JSR](https://jsr.io/@netscript/auth-better-auth))
- [auth-workos](packages/auth-workos/README.md): WorkOS AuthKit
  ([JSR](https://jsr.io/@netscript/auth-workos))
- [auth-kv-oauth](packages/auth-kv-oauth/README.md): OAuth and OpenID Connect
  ([JSR](https://jsr.io/@netscript/auth-kv-oauth))
- [directory-ldap](packages/directory-ldap/README.md): Active Directory and Samba
  ([JSR](https://jsr.io/@netscript/directory-ldap))

**Messages**

- [email](packages/email/README.md): SMTP, Resend and Bird ([JSR](https://jsr.io/@netscript/email))
- [sms](packages/sms/README.md): Bird and Twilio ([JSR](https://jsr.io/@netscript/sms))
- [push-webpush](packages/push-webpush/README.md): Web Push
  ([JSR](https://jsr.io/@netscript/push-webpush))
- [push-fcm](packages/push-fcm/README.md): Firebase Cloud Messaging
  ([JSR](https://jsr.io/@netscript/push-fcm))

**AI and tools**

- [ai](packages/ai/README.md): models, agents, tools and the MCP client
  ([JSR](https://jsr.io/@netscript/ai))
- [mcp](packages/mcp/README.md): the MCP server for coding agents
  ([JSR](https://jsr.io/@netscript/mcp))
- [cli](packages/cli/README.md): the `netscript` command ([JSR](https://jsr.io/@netscript/cli))
- [aspire](packages/aspire/README.md): the resource graph for Aspire
  ([JSR](https://jsr.io/@netscript/aspire))

**Plugins**

- [plugin-workers](plugins/workers/README.md): jobs, tasks and schedules
  ([JSR](https://jsr.io/@netscript/plugin-workers))
- [plugin-sagas](plugins/sagas/README.md): workflows with compensation
  ([JSR](https://jsr.io/@netscript/plugin-sagas))
- [plugin-triggers](plugins/triggers/README.md): webhooks, schedules and file changes
  ([JSR](https://jsr.io/@netscript/plugin-triggers))
- [plugin-streams](plugins/streams/README.md): streams with replay
  ([JSR](https://jsr.io/@netscript/plugin-streams))
- [plugin-auth](plugins/auth/README.md): the sign-in service and its sessions
  ([JSR](https://jsr.io/@netscript/plugin-auth))
- [plugin-notifications](plugins/notifications/README.md): the inbox and the delivery channels
  ([JSR](https://jsr.io/@netscript/plugin-notifications))
- [plugin-ai](plugins/ai/README.md): the chat page, its route and its agents
  ([JSR](https://jsr.io/@netscript/plugin-ai))

**Contracts for your own plugins and adapters**

- [plugin](packages/plugin/README.md): the definition of a plugin
  ([JSR](https://jsr.io/@netscript/plugin))
- [plugin-frontend-core](packages/plugin-frontend-core/README.md): pages and panels of a plugin
  ([JSR](https://jsr.io/@netscript/plugin-frontend-core))
- [devtools-core](packages/devtools-core/README.md): panels in the developer tools
  ([JSR](https://jsr.io/@netscript/devtools-core))
- [plugin-workers-core](packages/plugin-workers-core/README.md): jobs, tasks and workflows
  ([JSR](https://jsr.io/@netscript/plugin-workers-core))
- [plugin-sagas-core](packages/plugin-sagas-core/README.md): sagas and their stores
  ([JSR](https://jsr.io/@netscript/plugin-sagas-core))
- [plugin-triggers-core](packages/plugin-triggers-core/README.md): triggers and webhook verifiers
  ([JSR](https://jsr.io/@netscript/plugin-triggers-core))
- [plugin-streams-core](packages/plugin-streams-core/README.md): stream schemas and producers
  ([JSR](https://jsr.io/@netscript/plugin-streams-core))
- [plugin-auth-core](packages/plugin-auth-core/README.md): sign-in backends and sessions
  ([JSR](https://jsr.io/@netscript/plugin-auth-core))
- [plugin-directory-core](packages/plugin-directory-core/README.md): directory adapters
  ([JSR](https://jsr.io/@netscript/plugin-directory-core))
- [plugin-notifications-core](packages/plugin-notifications-core/README.md): notification channels
  ([JSR](https://jsr.io/@netscript/plugin-notifications-core))
- [plugin-ai-core](packages/plugin-ai-core/README.md): the contract of the AI routes
  ([JSR](https://jsr.io/@netscript/plugin-ai-core))

</details>

## Documentation

- [Tutorials](https://rickylabs.github.io/netscript/tutorials/): build an app from the first file
- [How-to guides](https://rickylabs.github.io/netscript/how-to/): solve one task
- [Reference](https://rickylabs.github.io/netscript/reference/): look up an export, an option or a
  command
- [Architecture](https://rickylabs.github.io/netscript/explanation/architecture/): see how the parts
  work together

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) describes issues, pull requests and local checks, and larger
changes start with an [RFC](rfcs/README.md). Ask questions in the
[discussions](https://github.com/rickylabs/netscript/discussions/categories/q-a), and report a
vulnerability in private, as the [security policy](SECURITY.md) describes.

## License

[Apache License 2.0](LICENSE)
