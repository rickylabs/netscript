<!-- role: eyebrow -->
Search

<!-- role: title -->
# Search the documentation

<!-- role: lede -->
Search for a task, a symbol or a command, or paste an error message.

<!-- role: meta -->
Input placeholder: `Search or paste an error`. Scope label: `{{version}}`. Filters: `All`, `Guides`, `Concepts`, `Reference`, `CLI`, `Errors`.

<!-- role: figure -->
<!-- draw: each result has two lines. Line one: page and section, with the type label before it. Line two: the answer, long enough to fix the error from the result list. For a pasted error, match the fixed words of the message and ignore names, paths and ports. The search dialog in four states. 1) empty: the input and four recent pages; 2) a word, "job runs twice": results grouped by type, with the matching words marked; 3) a pasted error that wraps over two lines: one result at the top with the label "Error", the fixed part of the message marked and the variable part, such as "members", in normal weight; 4) no result. -->
The search dialog: empty, a phrase, a pasted error, no result.

<!-- role: caption -->
Paste the whole message. Your names, paths and ports can differ from the documented text.

<!-- role: section -->
## Results

<!-- role: subsection -->
### Query 1

<!-- role: code -->
<!-- file: Search input | point at: the marked words -->
```text
install
```

<!-- role: eyebrow -->
Quickstart

<!-- role: next -->
[Run the order starter](quickstart.md#create-the-project)

<!-- role: body -->
Run `deno run -A jsr:@netscript/cli@{{version}} init my-app --from showcase --yes`. You need Deno {{version.deno}}, the Aspire CLI and the .NET SDK.

<!-- role: subsection -->
### Query 2

<!-- role: code -->
<!-- file: Search input | point at: the marked words -->
```text
job runs twice
```

<!-- role: eyebrow -->
Concept

<!-- role: next -->
[Delivery guarantees](concept-what-survives-a-restart.md#delivery-guarantees)

<!-- role: body -->
Jobs run at least once. If a worker dies, the job starts again about 61 seconds later. Send an idempotency key to the mail server or payment provider.

<!-- role: subsection -->
### Query 3

<!-- role: code -->
<!-- file: Search input | point at: the marked words -->
```text
return null if not found
```

<!-- role: eyebrow -->
Guide

<!-- role: next -->
[Handle a missing record](guide-handle-missing-record.md)

<!-- role: body -->
Wrap the call in `safe()`. Return `null` if `result.isDefined` is true and the code is `NOT_FOUND`. Render the page with status 404.

<!-- role: subsection -->
### Query 4

<!-- role: code -->
<!-- file: Search input | point at: the marked words -->
```text
client timeout
```

<!-- role: eyebrow -->
Reference

<!-- role: next -->
[Service client: call options](reference-service-client.md#call-options)

<!-- role: body -->
Calls have no time limit by default. Pass `{ context: { signal: AbortSignal.timeout(2_000) } }` as the second argument. It covers retries too.

<!-- role: subsection -->
### Query 5

<!-- role: code -->
<!-- file: Search input | point at: the marked words -->
```text
fixed port for a service
```

<!-- role: eyebrow -->
CLI

<!-- role: next -->
[netscript service add](cli-service-add.md#options)

<!-- role: body -->
Use `--port 4100` with `service add`. For a registered service, run `netscript service set members --port 4200` and restart Aspire.

<!-- role: subsection -->
### Query 6

<!-- role: code -->
<!-- file: Search input | point at: the marked words -->
```text
nestjs vs netscript performance
```

<!-- role: eyebrow -->
Benchmarks

<!-- role: next -->
[Requests per second](/compare/#requests-per-second)

<!-- role: body -->
Full application, 4 vCPU: NetScript-next 5,934 requests per second, NestJS 2,676, NetScript-stable 1,960. NetScript-next is a prototype and not in a release.

<!-- role: subsection -->
### Query 7

<!-- role: code -->
<!-- file: Search input | point at: the marked words -->
```text
error: Could not find version of '@netscript/cli' that matches specified version constraint '{{version}}'
```

<!-- role: eyebrow -->
Error

<!-- role: next -->
[Deno waits 24 hours before it installs a new release](quickstart.md#create-the-project)

<!-- role: body -->
Add `--minimum-dependency-age=0` after `deno run` to install it now.

<!-- role: subsection -->
### Query 8

<!-- role: code -->
<!-- file: Search input | point at: the marked words -->
```text
Error: NETSCRIPT_AUTH_KV_OAUTH_KEY is required for the selected auth backend.
```

<!-- role: eyebrow -->
Error

<!-- role: next -->
[The starter has no key for sign-in](quickstart.md#start-the-app)

<!-- role: body -->
The `auth` process stops. Orders, jobs and traces work without it, because their example operations are public.

<!-- role: subsection -->
### Query 9

<!-- role: code -->
<!-- file: Search input | point at: the marked words -->
```text
Service URL not found for "members" (http). Expected environment variable: services__members__http__0
```

<!-- role: eyebrow -->
Error

<!-- role: next -->
[This process does not have the address of members](reference-service-client.md#service-address)

<!-- role: body -->
Run `netscript service ref add billing members`, with your calling service in place of `billing`. Then restart Aspire. Outside Aspire, pass `resolveServiceUrl`.

<!-- role: subsection -->
### Query 10

<!-- role: code -->
<!-- file: Search input | point at: the marked words -->
```text
{"error":"UNAUTHORIZED","message":"remote_session_bearer_missing"}
```

<!-- role: eyebrow -->
Error

<!-- role: next -->
[The operation needs a session or has no handler](guide-define-contract.md#check-the-response)

<!-- role: body -->
Sign in, or check that the router in `services/members/src/routers/v1.ts` implements the operation. TypeScript does not report a missing handler.

<!-- role: subsection -->
### Query 11

<!-- role: code -->
<!-- file: Search input | point at: the marked words -->
```text
TS2345 [ERROR]: Argument of type '{ id: number; }' is not assignable to parameter of type '{ id: unknown; reason: string; }'.
```

<!-- role: eyebrow -->
Error

<!-- role: next -->
[The contract requires a field that this call omits](guide-define-contract.md#call-it-from-the-web-app)

<!-- role: body -->
The second type lists the required fields. Pass `reason`, or make it optional in the contract.

<!-- role: subsection -->
### Query 12

<!-- role: code -->
<!-- file: Search input | point at: the marked words -->
```text
TypeError: enqueue payload too large (max 65536 bytes)
```

<!-- role: eyebrow -->
Error

<!-- role: next -->
[Deno KV limits a job payload to 65,536 bytes](concept-what-survives-a-restart.md#limits)

<!-- role: body -->
Queue an ID and load the rest in the job.

<!-- role: section -->
## Empty result

<!-- role: body -->
No page in this version contains these words. Search for the error text without paths and numbers, or open the [CLI reference](cli-service-add.md) and the [package reference](reference-service-client.md).

<!-- role: section -->
## Keyboard

<!-- role: table -->
| Key | Action |
| --- | --- |
| `/` | Open search |
| Up and Down | Move between results |
| Enter | Open the result |
| Escape | Close search |
