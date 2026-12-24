---
layout: layouts/base.vto
title: Durable workflows
description: Sagas, event triggers, and durable streams for work that must survive restarts.
templateEngine: [vento, md]
---

# Durable workflows

This section covers work that must outlive a request and a process. A
[saga](/durable-workflows/sagas/) carries multi-step state across crashes, a
[trigger](/durable-workflows/triggers/) turns inbound events into durable work, and a
[stream](/durable-workflows/streams/) publishes current state to live consumers. Each one is a
typed definition in your workspace, so you can read what a workflow does from its definition.

The failure these runtimes address is concrete. A checkout charges a card, the process dies before
fulfillment confirms, and on restart nobody knows whether to refund. A retry loop cannot answer that,
because the state between the two steps lived only in memory. The
[storefront checkout saga](/tutorials/storefront/04-checkout-saga/) tutorial is built around that
scenario.

The plugin samples contain the steps of one chain. A webhook on the triggers service enqueues a
[workers](/background-processing/workers/) job. The `create-user-settings` job publishes a
`UserSettingsCreated` message, and a saga consumes it and records completion in the durable store you
chose. Each runtime exposes an HTTP surface, so you can confirm that a message crossed each step. The
[worked example](/explanation/durability-model/#worked-example-user-onboarding) connects them.

## Choose a runtime

| Your problem | Use |
| --- | --- |
| State between steps must survive a crash, with compensation when a step fails | [Durable sagas](/durable-workflows/sagas/) |
| The outside world starts the work: webhooks, dropped files, cron | [Event triggers](/durable-workflows/triggers/) |
| Consumers need the latest state without polling | [Durable streams](/durable-workflows/streams/) |

{{ comp.cardsGrid({ columns: 4, cards: [
  { eyebrow: "Learn", title: "Storefront tutorial", body: "The checkout saga chapter models a multi-step flow with compensation.", href: "/tutorials/storefront/04-checkout-saga/" },
  { eyebrow: "Do", title: "Recipes", body: "Validated ingestion queues, durable streams, stream retention, and revocable stream proxies.", href: "/durable-workflows/how-to/" },
  { eyebrow: "Look up", title: "`@netscript/plugin-sagas` reference", body: "API reference. Related units: `triggers`, `streams`.", href: resolveXref("ref:sagas").href },
  { eyebrow: "Understand", title: "Durability model", body: "Why state must outlive the process, and how effects differ from a retry loop.", href: resolveXref("explain:durability-model").href }
] }) }}

## Next steps

Start with [Durable sagas](/durable-workflows/sagas/) to model your first crash-safe, multi-step
process.
