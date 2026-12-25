---
layout: layouts/base.vto
title: Data & persistence
description: Drizzle ORM v1 databases, five SQL engines, extensions, views, Realtime CDC, KV, queues, and cron.
templateEngine: [vento, md]
---

# Data & persistence

NetScript separates durable SQL records from ephemeral execution state. Application and plugin tables
live in [Drizzle ORM v1 spaces](/data-persistence/database/) behind seven narrow database ports,
while caches, sessions, queues, and schedules live in
[KV, queues & cron](/data-persistence/kv-queues-cron/).

Application workspaces require no client codegen: edit a TypeScript Drizzle schema, run `netscript db generate` to emit SQL migrations, and
derive public contract schemas from `@database/dto`.

{{ comp.cardsGrid({ columns: 3, cards: [
  { eyebrow: "Concept", title: "Database & Drizzle", body: "Drizzle spaces, seven narrow ports, three-principal PostgreSQL RLS, and testing kits.", href: "/data-persistence/database/" },
  { eyebrow: "Concept", title: "KV, queues & cron", body: "Provider-agnostic state, queues and schedules with local fallbacks.", href: "/data-persistence/kv-queues-cron/" },
  { eyebrow: "Guide", title: "MSSQL and database engines", body: "SQL Server, MySQL 8, SQLite, Turso modes, and capability boundaries.", href: "/data-persistence/mssql-and-engines/" },
  { eyebrow: "Guide", title: "Extensions and views", body: "pgvector, PostGIS, citext, custom SQLWrapper helpers, and cross-dialect views.", href: "/data-persistence/extensions-and-views/" },
  { eyebrow: "Guide", title: "Drizzle Realtime and SDK caching", body: "Logical WAL CDC, ack-gated fan-out, Garnet LSN invalidation, and stream proxies.", href: "/data-persistence/realtime-and-caching/" },
  { eyebrow: "How-to", title: "Migrate the database", body: "Plan, generate, apply, verify, seed, and inspect migrations across engines.", href: "/data-persistence/how-to/database-migration/" },
  { eyebrow: "How-to", title: "Use a second database", body: "Register a second SQL target or connect an external datasource by hand.", href: "/data-persistence/how-to/use-a-second-database/" },
  { eyebrow: "How-to", title: "Use KV, queues, and cron", body: "Enqueue and consume, read and write KV, and schedule a job.", href: "/data-persistence/how-to/queue-kv-cron/" },
  { eyebrow: "Reference", title: "`@netscript/database`", body: "Narrow ports, typed DbError codes, and PostgreSQL command stores.", href: resolveXref("ref:database").href }
] }) }}
