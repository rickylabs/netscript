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

```bash
deno run -A jsr:@netscript/cli init my-app
```

<!-- role: body -->

[Get started](/start/create-a-project/) [Explore the architecture](/architecture/)

<!-- role: section -->
<!-- layout: placement -->

## Service placement

<!-- role: code -->
<!-- file: apps/my-app-web/routes/members/invite.tsx (excerpt) -->

```ts
return client.invite(input, { context });
```

<!-- role: body -->

Inside the web app

```bash
NETSCRIPT_UNIFIED_SERVICES=members deno task build
```

Separate

```bash
deno task build
```

[See what changes](/explore/?path=service-placement&edge=sdk-service)

<!-- role: section -->
<!-- layout: index -->

## Framework documentation

<!-- role: body -->

[All guides](/guides/)

<!-- role: subsection -->

### Getting started

<!-- role: body -->

- [Installation](/start/create-a-project/)
- [Project structure](/start/project-structure/)
- [CLI and code generation](/reference/cli/)
- [Starters](/starters/)

<!-- role: subsection -->

### Architecture & core

<!-- role: body -->

- [Application layers](/architecture/)
- [Contracts and oRPC](/guides/apis/define-a-contract/)
- [Services in process and over HTTP](/architecture/services-and-contracts/)
- [Transactional commands and outbox](/reference/service/commands/)
- [File ownership](/start/project-structure/)
- [Plugins and contribution layers](/architecture/plugins-and-generated-code/)

<!-- role: subsection -->

### Execution & durability

<!-- role: body -->

- [Workers and background jobs](/guides/jobs/run-a-job/)
- [Polyglot tasks](/#run-a-python-task) _Deno, Python, .NET, shell, PowerShell, cmd, executables and
  custom adapters_
- [Durable sagas](/reference/plugin-sagas/)
- [Replayable streams and Expo](/reference/plugin-streams/)
- [Triggers, cron and watchers](/reference/plugin-triggers/)
- [Databases, KV and queues](/concepts/durability/)

<!-- role: subsection -->

### AI across the stack

<!-- role: body -->

- [AI engine and model providers](/reference/ai/)
- [Typed tools, roles and skills](/reference/ai/tools/)
- [Resumable chat](/architecture/ai-agents-and-interfaces/)
- [Generative UI](/reference/ai/a2ui/) _A2UI, MCP Apps and charts/a2ui_
- [MCP for coding agents](/reference/mcp/) _28 tools for docs, code and runtime inspection_
- [AI traces and observability](/reference/telemetry/ai/)

<!-- role: subsection -->

### Identity, directory & notifications

<!-- role: body -->

- [Authentication](/architecture/identity-and-notifications/) _WorkOS, Better Auth and KV OAuth_
- [Sessions and role-based access](/reference/plugin-auth-core/)
- [Directory access over LDAP](/reference/directory-ldap/) _Active Directory and Samba AD_
- [Notification channels](/reference/plugin-notifications/) _Email, SMS, FCM, Web Push and inbox_

<!-- role: subsection -->

### Web, desktop & UI

<!-- role: body -->

- [Fresh and server rendering](/architecture/web-and-desktop/)
- [Desktop apps and signed releases](/reference/cli/deploy-desktop-release/)
- [Fresh UI](/reference/fresh-ui/) _117 components and blocks in your project_
- [Themes and design tokens](/guides/ui/change-the-theme/) _24 presets and ns2\_ theme codes_
- [16 server-rendered charts and plots](/reference/charts/)

<!-- role: subsection -->

### Operations & deployment

<!-- role: body -->

- [Aspire AppHost](/start/create-a-project/#start-the-app-and-service-with-aspire)
- [OpenTelemetry traces](/reference/telemetry/)
- [Runtime configuration and overrides](/reference/runtime-config/)
- [Health checks and graceful shutdown](/reference/plugin/health/)
- [Compile an application](/reference/cli/compile/)
- [Containers and deployment](/reference/cli/deploy/)

<!-- role: section -->
<!-- layout: explorer -->

## System explorer

<!-- role: body -->

[Open the system explorer](/explore/)

Select a path to see which parts of the application run each step. Inspect a connection to see what
crosses it.

<!-- role: subsection -->

### Service placement

<!-- role: body -->

[Web page](/explore/?path=service-placement&node=web)
[uses](/explore/?path=service-placement&edge=web-sdk)
[SDK client](/explore/?path=service-placement&node=sdk)
[calls](/explore/?path=service-placement&edge=sdk-service)
[Service](/explore/?path=service-placement&node=service)
[queries](/explore/?path=service-placement&edge=service-database)
[Database](/explore/?path=service-placement&node=database)

Follow a typed request across a process boundary.

[Focused path](/explore/?view=system&scale=path&path=service-placement)
[System map](/explore/?view=system&scale=map&path=service-placement)
[Network graph](/explore/?view=system&scale=network&path=service-placement)

<!-- role: subsection -->

### Polyglot task

<!-- role: body -->

[Trigger](/explore/?path=polyglot-task&node=trigger)
[queues](/explore/?path=polyglot-task&edge=trigger-job) [Job](/explore/?path=polyglot-task&node=job)
[starts](/explore/?path=polyglot-task&edge=job-worker)
[Worker](/explore/?path=polyglot-task&node=worker)
[runs](/explore/?path=polyglot-task&edge=worker-task)
[Python task](/explore/?path=polyglot-task&node=task)

Follow a worker as it starts a Python process.

[Focused path](/explore/?view=system&scale=path&path=polyglot-task)
[System map](/explore/?view=system&scale=map&path=polyglot-task)
[Network graph](/explore/?view=system&scale=network&path=polyglot-task)

<!-- role: subsection -->

### Durable AI chat

<!-- role: body -->

[Chat UI](/explore/?path=durable-ai-chat&node=chat)
[calls](/explore/?path=durable-ai-chat&edge=chat-agent)
[Agent](/explore/?path=durable-ai-chat&node=agent)
[writes](/explore/?path=durable-ai-chat&edge=agent-stream)
[Stream](/explore/?path=durable-ai-chat&node=stream)
[updates](/explore/?path=durable-ai-chat&edge=stream-client)
[Client](/explore/?path=durable-ai-chat&node=client)

Follow chat events from the agent to a client that resumes reading.

[Focused path](/explore/?view=system&scale=path&path=durable-ai-chat)
[System map](/explore/?view=system&scale=map&path=durable-ai-chat)
[Network graph](/explore/?view=system&scale=network&path=durable-ai-chat)

<!-- role: subsection -->

### Plugin contributions

<!-- role: body -->

[Plugin](/explore/?path=plugin-contributions&node=plugin)
[declares](/explore/?path=plugin-contributions&edge=plugin-manifest)
[Manifest](/explore/?path=plugin-contributions&node=manifest)
[feeds](/explore/?path=plugin-contributions&edge=manifest-generator)
[Generator](/explore/?path=plugin-contributions&node=generator)
[writes](/explore/?path=plugin-contributions&edge=generator-registry)
[Registry](/explore/?path=plugin-contributions&node=registry)

See how a contribution reaches the generated registry.

[Focused path](/explore/?view=system&scale=path&path=plugin-contributions)
[System map](/explore/?view=system&scale=map&path=plugin-contributions)
[Network graph](/explore/?view=system&scale=network&path=plugin-contributions)

<!-- role: subsection -->

### Auth & directory

<!-- role: body -->

[Request](/explore/?path=auth-directory&node=request)
[uses](/explore/?path=auth-directory&edge=request-session)
[Session](/explore/?path=auth-directory&node=session)
[identifies](/explore/?path=auth-directory&edge=session-principal)
[Principal](/explore/?path=auth-directory&node=principal)
[checks](/explore/?path=auth-directory&edge=principal-directory)
[Directory](/explore/?path=auth-directory&node=directory)

Trace a membership check for the signed-in user.

[Focused path](/explore/?view=system&scale=path&path=auth-directory)
[System map](/explore/?view=system&scale=map&path=auth-directory)
[Network graph](/explore/?view=system&scale=network&path=auth-directory)

<!-- role: section -->
<!-- layout: examples -->

## Code examples

<!-- role: body -->

[Read the reference](/reference/)

<!-- role: subsection -->
<!-- tab: Service & contract -->

### Create a typed client

<!-- role: code -->
<!-- file: apps/my-app-web/lib/local-client.ts (excerpt) | focus: line 8 -->

```ts
import { createServiceClient } from '@netscript/sdk/client';
import { createInProcessTransport } from '@netscript/sdk/in-process';
import { MembersContractV1 } from '@my-app/contracts';

const client = createServiceClient({
  contract: MembersContractV1,
  serviceName: 'members',
  transport: createInProcessTransport({ app }),
});

const result = await client.invite(input, { context });
```

<!-- role: body -->

The SDK takes the service contract and a transport. Here the transport dispatches a Request to the
app in the current process.

The HTTP transport uses the same contract. The service still checks access and validates the input.

[Services and contracts](/architecture/services-and-contracts/)

<!-- role: subsection -->
<!-- tab: Polyglot task -->

### Run a Python task

<!-- role: code -->
<!-- focus: line 4 -->

```ts
import { defineTask } from '@netscript/plugin-workers-core/builders';

export const score = defineTask('score-batch')
  .runtime('python')
  .entrypoint('./scripts/score.py')
  .args('--threshold', '0.8')
  .timeout(120_000)
  .build();
```

<!-- role: body -->

The worker passes the script and arguments to the Python adapter. The timeout limits the process to
two minutes.

The built-in adapters are deno, python, dotnet, shell, powershell, cmd and executable. You can
register a custom adapter.

[Jobs, workflows and streams](/architecture/jobs-workflows-and-streams/)

<!-- role: subsection -->
<!-- tab: AI tool & durable stream -->

### Record a tool result

<!-- role: code -->
<!-- file: apps/my-app-web/lib/chat-tool.ts (excerpt) | focus: line 6 -->

```ts
const lookup = defineAiTool('lookup')
  .describe('Find a document by ID.')
  .parameters({ type: 'object', properties: { id: { type: 'string' } } })
  .input(z.object({ id: z.string() }))
  .server(async ({ id }) => {
    const document = await findDocument(id);
    const receipt = stream.upsert('document', document);
    const outcome = await receipt.completion;
    if (outcome.status !== 'delivered') throw new Error(outcome.status);
    return document;
  });
```

<!-- role: body -->

The tool validates the document ID before the lookup. The producer sends the result to the service
from plugins/streams. Check the delivery receipt before reporting a successful write.

A client resumes reading from its last offset. Set STREAMS_DATA_DIR to a writable directory to
retain events across service restarts.

[AI agents and interfaces](/architecture/ai-agents-and-interfaces/)

<!-- role: subsection -->
<!-- tab: Plugin manifest -->

### Contribute a service

<!-- role: code -->
<!-- focus: line 5 -->

```ts
import { definePlugin } from '@netscript/plugin';

export function billing(version: string) {
  return definePlugin('@example/billing', version)
    .withDescription('Billing service and invoice processor.')
    .withService({
      name: 'billing-api',
      entrypoint: 'services/api/main.ts',
    })
    .build();
}
```

<!-- role: body -->

The plugin declares the service name and entrypoint in its manifest. The builder validates the
contributions when you call build.

The CLI uses those declarations to generate the workspace registry. Edit the manifest to change what
the plugin contributes.

[Plugins and generated code](/architecture/plugins-and-generated-code/)

<!-- role: section -->
<!-- layout: links -->

## Next steps

<!-- role: body -->

[Quickstart](/start/create-a-project/) [System explorer](/explore/) [Benchmarks](/benchmarks/)
[Theme builder](/create/) [Reference](/reference/)
