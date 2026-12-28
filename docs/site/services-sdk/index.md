---
layout: layouts/base.vto
title: Services & SDK
description: Contract-first oRPC services and the typed SDK that calls them.
templateEngine: [vento, md]
---

# Services & SDK

NetScript services and their typed SDK import the same versioned contract object. The server
handler, typed client, OpenAPI document and query layer derive from that contract, so a renamed
field or changed response shape fails type checking on both ends before deployment.

## Guides

- [Services & contracts](/services-sdk/services/): define a contract, implement it, and serve it
  with `defineService` or the fluent builder, including health, shutdown, TLS and service auth.
- [Typed SDK & client](/services-sdk/sdk/): call a service through a typed client, cache-first
  query factories and TanStack Query helpers.
- [Transactional commands](/services-sdk/commands/): commit mutations, replay receipts, audit and outbox intents together.
- [Command outbox relay](/services-sdk/command-relay/): publish committed intents with checked acceptance.
- [Command operations](/services-sdk/command-operations/), [security](/services-sdk/command-security/) and
  [compatibility](/services-sdk/command-compatibility/): reconcile failures and evolve durable records safely.
- [Service layout](/services-sdk/service-layout/): the folder vocabulary inside a service, when to
  split modules, and how to migrate an existing service.
- [Recipes](/services-sdk/how-to/): add a service, discover services, expose OpenAPI and Scalar,
  call internal procedures, protect routes with fixed or rolling GCRA quotas, call services in
  process, configure the procedure pipeline, and handle SDK errors.

See [Contracts](/explanation/contracts/) for the type flow.

## Learn, do, look up

{{ comp.cardsGrid({ columns: 4, cards: [
{ eyebrow: "Learn", title: "Storefront tutorial", body: "Define contracts and services, then consume them through the typed SDK.", href: resolveXref("tut:storefront").href },
{ eyebrow: "Do", title: "Recipes", body: "Task-oriented recipes for this area, one problem each.", href: "/services-sdk/how-to/" },
{ eyebrow: "Look up", title: "`@netscript/service` reference", body: "API reference. Related units: `sdk`, `contracts`.", href: resolveXref("ref:service").href },
{ eyebrow: "Understand", title: "Contracts & type flow", body: "The design rationale behind this pillar.", href: resolveXref("explain:contracts").href },
] }) }}
