---
layout: layouts/base.vto
title: Telemetry conventions
description: The span names, attribute keys, propagation and metrics rules every NetScript package and plugin follows.
---

# Telemetry conventions

The rules every NetScript package and plugin follows when it emits telemetry: span names and kinds,
semantic-convention keys, privacy, propagation and metrics. Each rule has the ID it carries in the
exported `TelemetryConventionChecklist`; the symbols are in the
[`@netscript/telemetry` reference](/reference/telemetry/).

## Semantic-convention opt-in

NetScript instrumentation sets this OpenTelemetry opt-in value:

```dotenv
OTEL_SEMCONV_STABILITY_OPT_IN=messaging,rpc,gen_ai_latest_experimental
```

Use OpenTelemetry semantic-convention attribute keys verbatim when a domain exists. NetScript-owned
attributes use the single proprietary root `netscript.*`.

Messaging spans use the current OpenTelemetry messaging registry for upstream concepts:
`messaging.system`, `messaging.destination.name`, `messaging.operation.name`,
`messaging.operation.type`, `messaging.message.id`, `messaging.message.conversation_id`,
`messaging.message.body.size`, and `messaging.message.envelope.size`. NetScript queue concepts that
do not exist in the upstream registry live under `netscript.messaging.*`, including
`netscript.messaging.destination.kind`, `netscript.messaging.message.delivery_count`,
`netscript.messaging.message.priority`, `netscript.messaging.message.delay_ms`,
`netscript.messaging.destination.dlq`, and `netscript.messaging.requeue`.

The cross-domain correlation floor is `netscript.correlation.id`. Builders that receive a
correlation input emit that key, and messaging builders also map the same value to the upstream
conversation key `messaging.message.conversation_id`.

## Checklist

| ID | Rule |
| --- | --- |
| TC-1 | Span names use `<domain>.<operation>` from the central `SpanNames` map. RPC and GenAI keep their upstream semantic-convention span-name shapes. |
| TC-2 | Every emitted span declares the correct SpanKind: SERVER for ingress, CLIENT for outbound calls, PRODUCER/CONSUMER for messaging, and INTERNAL for local compute. |
| TC-3 | Every span records OK or ERROR status; failures record the exception before `end()`. |
| TC-4 | Lifecycle breadcrumbs use span events such as `started`, `completed`, `failed`, `state.before`, and `state.after`. |
| TC-5 | OpenTelemetry semantic-convention domains use upstream keys verbatim, including `messaging.*`, `rpc.*`, `gen_ai.*`, `db.*`, `http.*`, `server.*`, and `error.type`. |
| TC-6 | NetScript-owned attributes live under one root: `netscript.*`. |
| TC-7 | Each span carries an identity key, `netscript.correlation.id`, outcome/status, and retry/attempt fields when the operation is retriable. |
| TC-8 | Span attributes do not contain prompt text, PII, secrets, tokens, or raw subjects. |
| TC-9 | W3C `traceparent` and `tracestate` are extracted on ingress and injected on egress. |
| TC-10 | Subprocess propagation uses uppercase env keys: `TRACEPARENT`, `TRACESTATE`, and `CORRELATION_ID`. |
| TC-11 | Per-domain metrics live in the shared telemetry layer. |
| TC-12 | Enablement is decoupled from `OTEL_DENO`; disabled telemetry returns no-op tracers at the facade, not call-site branches. |
| TC-13 | Packages consume `@netscript/telemetry/instrumentation` instead of private tracer facades. |
| TC-14 | Fan-in uses span links attached at span creation time with per-message attributes. |

## Attribute builders

Build attributes with the `@netscript/telemetry/attributes` builders instead of hand-typed keys:

- `createJobAttributes`
- `createMessagingAttributes`
- `createSagaAttributes`
- `createTriggerAttributes`
- `createExecutionAttributes`
- `createGenAiAttributes`

For keys that shipped before the `netscript.*` root, the builders also emit the deprecated bare
alias. Read and assert the canonical key.
