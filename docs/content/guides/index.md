---
type: overview
title: Guide index
status: shipped
task: Find an engineering task and its path through the system
when: You want code and a way to verify the result
---

<!-- role: title -->

# Guide index

<!-- role: lede -->

Choose a task to see the code, the process that runs it and the check that proves it worked.

<!-- role: section -->

<!-- mark: cli | packages: cli aspire -->

## Getting started

<!-- role: body -->

[Create a project and run the first service](/start/create-a-project/)

[Explore the AppHost](/explore/?view=system&scenario=aspire&scale=map&node=aspire)

<!-- role: section -->

<!-- mark: services | packages: service contracts sdk -->

## Services and commands

<!-- role: body -->

[Define a contract operation](/guides/apis/define-a-contract/)
[Handle a missing record](/guides/apis/handle-a-missing-record/)
[Commit an outbound webhook with a command](/guides/jobs/sagas-streams-and-triggers/#deliver-an-outbound-webhook)

[Explore service placement](/explore/?view=system&scenario=service-placement&scale=path&path=service-placement&node=service)

<!-- role: section -->

<!-- mark: plugins | packages: plugin -->

## Plugins

<!-- role: body -->

[Author and validate a plugin](/guides/plugins/author-a-plugin/)

[Explore plugin contributions](/explore/?view=system&scenario=plugin-contributions&scale=path&path=plugin-contributions&node=plugin)

<!-- role: section -->

<!-- mark: jobs | packages: plugin-workers plugin-workers-core queue python deno dotnet shell powershell cmd executable -->

## Workers and polyglot tasks

<!-- role: body -->

[Run a background job](/guides/jobs/run-a-job/)
[Run a polyglot task](/guides/jobs/run-a-polyglot-task/)

[Explore the worker](/explore/?view=system&scenario=polyglot-task&scale=path&path=polyglot-task&node=plugin-workers-core)

<!-- role: section -->

<!-- mark: sagas | packages: plugin-sagas-core plugin-streams-core plugin-triggers-core queue kv cron watchers sdk -->

## Sagas and streams

<!-- role: body -->

[Coordinate workflows, streams and triggers](/guides/jobs/sagas-streams-and-triggers/)

[Explore streams](/explore/?view=system&scenario=plugin-streams&scale=map&node=plugin-streams)

<!-- role: section -->

<!-- mark: agents | packages: ai fresh/ai charts/a2ui mcp -->

## AI and generative UI

<!-- role: body -->

[Build a durable AI chat](/guides/ai/build-a-durable-chat/)

[Explore the chat session](/explore/?view=system&scenario=durable-ai-chat&scale=path&path=durable-ai-chat&node=ai)

<!-- role: section -->

<!-- mark: auth | packages: plugin-auth-core auth-workos auth-better-auth auth-kv-oauth directory-ldap plugin-directory-core plugin-notifications-core email sms push-fcm push-webpush -->

## Identity and notifications

<!-- role: body -->

[Configure authentication and directory access](/guides/auth/configure-auth-and-directory/)
[Send multi-channel notifications](/guides/notifications/send-notifications/)

[Explore directory checks](/explore/?view=system&scenario=auth-directory&scale=path&path=auth-directory&node=directory-ldap)

<!-- role: section -->

<!-- mark: desktop | packages: fresh fresh-ui charts desktop -->

## Web, desktop, UI and charts

<!-- role: body -->

[Change the theme](/guides/ui/change-the-theme/)
[Prepare charts for the web](/guides/operations/deploy-and-operate/#prepare-web-and-desktop-assets)
[Ship a signed desktop update](/guides/operations/deploy-and-operate/#ship-a-signed-desktop-update)

[Explore Fresh](/explore/?view=system&scenario=fresh&scale=map&node=fresh)

<!-- role: section -->

<!-- mark: deploy | packages: telemetry config runtime-config service cli -->

## Operations and deployment

<!-- role: body -->

[Operate, compile and deploy](/guides/operations/deploy-and-operate/)

[Explore telemetry](/explore/?view=system&scenario=telemetry&scale=map&node=telemetry)

<!-- role: next -->

- [Run a polyglot task](/guides/jobs/run-a-polyglot-task/)
