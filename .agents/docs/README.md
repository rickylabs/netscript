# NetScript — Agent Docs

Agent-facing documentation for the NetScript repo. These docs explain the system architecture,
conventions, and operating procedures that an AI agent needs to work effectively in this codebase.

> **Complement, don't duplicate.** Public-facing docs live in `docs/` (architecture doctrine,
> standards, public-surface patterns). The agent docs here focus on how to operate the codebase:
> harness workflows, skill routing, package conventions, and gotchas.

---

## Start here

| Doc                                             | Why you'd read this                                         |
| ----------------------------------------------- | ----------------------------------------------------------- |
| [Architecture Overview](#architecture-overview) | High-level design, layering, and how the repo is organized. |
| [Getting Started](#getting-started)             | Build, test, and validation commands.                       |
| [Skill Router](#skill-router)                   | Which skill to load for which task.                         |

---

## Architecture Overview

NetScript is a modular framework for building Deno/TypeScript applications and services with a
doctrine-enforced package structure. It is organized around three concerns:

1. **Framework core** — The harness, 13-chapter doctrine, and archetypes governing package, test,
   CI, and documentation hygiene.
2. **Packages** — 46 publishable packages (`packages/*`, plus internal `packages/bench` and
   `packages/cli/e2e`) providing runtime capabilities (KV, Drizzle databases, queues, auth
   backends, notifications, AI, charts, Fresh 3 runtime/UI, MCP, Aspire, CLI, etc.).
3. **Plugins** — 7 first-party plugins (`plugins/*`: `ai`, `auth`, `notifications`, `sagas`,
   `streams`, `triggers`, `workers`) that compose onto the core SDK and plugin cores (53 publishable
   JSR units total).

### Guiding Principles

- **Doctrine-first** — Packages, plugins, tests, CI workflows, run artifacts, and READMEs follow
  the 13-file architecture doctrine under `docs/architecture/doctrine/`.
- **Archetype-driven** — Each package selects one of seven archetypes (Small Contract, Integration,
  Runtime/Behavior, DSL/Builder, Plugin, CLI/Tooling, Deployment Target Adapter). The archetype
  determines the minimum viable shape and gate set.
- **Composition over inheritance** — Base classes are stub-only contracts; concrete classes
  delegate. Extension axes are named before abstraction.
- **Thin core, fat targets** — The harness and doctrine are the stable core; packages carry their
  own dialect-specific logic.
- **Executable gates over goodwill** — The harness Plan-Gate catches planning errors before code is
  written; executable fitness gates (`arch:check`, `F-21`..`F-25`) enforce invariants in CI.

### Repo Layout

```
packages/
  ai/                     # In-process AI chat, tools, agents, and skills
  aspire/                 # .NET Aspire integration
  auth-*/                 # Auth backends (better-auth, kv-oauth, workos)
  bench/                  # Internal benchmarks (publish: false)
  charts/                 # Accessible SVG charting primitives
  cli/                    # Command-line interface (+ cli/e2e harness)
  config/                 # Typed project configuration schemas and loaders
  contracts/              # Contract primitives, schemas, CRUD/query/transform helpers
  cron/                   # Job scheduling
  database/               # Narrow database ports, errors, connection strings, command stores
  database-drizzle/       # Shared Drizzle ORM v1 space composition and migration policy
  database-drizzle-*/     # Per-dialect Drizzle adapters (postgres, mysql, mssql, sqlite, turso)
  devtools-core/          # DevTools contribution core
  directory-ldap/         # LDAP directory adapter
  email/                  # Email transport adapters
  fresh/                  # Fresh 3 framework integration and unified runtime
  fresh-runtime/          # Fresh 3 build/runtime primitives
  fresh-ui/               # Fresh 3 UI component registry and design tokens
  fresh-ui-themes/        # Shipped Fresh UI theme presets
  kv/                     # Key-value storage (Deno KV, Redis/Garnet)
  logger/                 # Structured logging
  mcp/                    # Model Context Protocol server and tools
  plugin/                 # Plugin runner and authoring SDK
  plugin-*-core/          # Plugin core libraries (ai, auth, directory, frontend, notifications, sagas, streams, triggers, workers)
  push-fcm/               # Firebase Cloud Messaging push adapter
  push-webpush/           # Web Push adapter
  queue/                  # Message queuing (RabbitMQ, Redis, PostgreSQL, Deno KV)
  runtime-config/         # Runtime configuration resolution
  sdk/                    # Service client, query, and stream SDK
  service/                # Service runtime (Hono + oRPC)
  sms/                    # SMS transport adapters
  telemetry/              # OpenTelemetry instrumentation
  watchers/               # File and resource watchers
plugins/
  ai/                     # AI plugin
  auth/                   # Auth plugin
  notifications/          # Notifications plugin
  sagas/                  # Sagas plugin
  streams/                # Streams plugin
  triggers/               # Triggers plugin
  workers/                # Workers plugin
apps/
  docs/                   # Fresh 3 documentation application
docs/
  architecture/           # Public-facing architecture docs and 13-file doctrine
  site/                   # Documentation content source and Lume reference build
.agents/
  skills/                 # 14 repository agent skills
  rules/                  # .mdc rule files
  docs/                   # This directory — agent-facing docs
.llm/
  harness/                # NetScript framework doctrine: archetypes, gates, debt, tooling index
  tools/                  # Repository validation, fitness, deps, release, and maintainer scripts
  runs/                   # Tracked cross-agent run records (owner-controlled archival)
```

---

## Getting Started

### Prerequisites

- [Deno](https://deno.land/) (version pinned in `.github/toolchain.env`)
- Git

### Build and test

```bash
# Scoped format, lint, type check, and tests
deno task fmt:check
deno task lint
deno task check
deno task test

# Doctrine, code quality, and CI/test/run-artifact hygiene gates
deno task quality:gate
deno task check:ci-workflows --pretty
deno task check:test-hygiene --pretty
deno task check:run-artifacts --pretty

# Discover available CLI E2E suites and gates
deno task e2e:cli suites
deno task e2e:cli gates scaffold.runtime

# Run the full CLI E2E smoke before merge
deno task e2e:cli

# Debug the explicit full suite with readable output
deno task e2e:cli run scaffold.runtime --cleanup --format pretty
```

### Working with the harness

```bash
# Start a harnessed run
# (say "use harness" to the agent, or load .agents/skills/netscript-harness/SKILL.md)
```

The multi-agent run lifecycle, profiles, and evaluator protocols live in Harness
(`rickylabs/harness`, pinned by `NETSCRIPT_HARNESS_REF` in `.github/toolchain.env`). Routing lives
in `harness.config.json`; NetScript archetypes, gates, and debt live in `.llm/harness/README.md`.

---

## Skill Router

When a prompt is vague, route it to the narrowest skill:

| Task                                             | Skill                      |
| ------------------------------------------------ | -------------------------- |
| `packages/` or `plugins/` architecture           | `netscript-doctrine`       |
| `use harness`, archetypes, gates, debt           | `netscript-harness`        |
| Repo wrappers, receipts, F-22..F-24, lock checks | `netscript-tools`          |
| Dependencies, `deno outdated/why/audit/doc`      | `netscript-deno-toolchain` |
| Branches, PRs, issues, labels, close-gate        | `netscript-pr`             |
| CLI, scaffold, plugins, E2E suites               | `netscript-cli`            |
| JSR readiness or publish audit                   | `jsr-audit`                |
| Canary/stable release cuts and rollback          | `netscript-release`        |
| Public docs, READMEs, JSDoc, CLI copy            | `netscript-writing`        |
| Editorial second pass on prose                   | `slop-sense`               |
| Fresh 3 / Preact / Tailwind frontend             | `deno-fresh`               |
| `@netscript/fresh-ui` design-system slices       | `fresh-ui-horizontal`      |
| Aspire diagnostics and running AppHost           | `aspire`                   |
| Aspire version pin bumps                         | `aspire-upgrade`           |

See [`.agents/skills/README.md`](../skills/README.md) for the complete index of all 14 skills.

---

## Working with AI Agents

| Doc                                                              | Why you'd read this                                               |
| ---------------------------------------------------------------- | ----------------------------------------------------------------- |
| [NetScript Harness Index](../../.llm/harness/README.md)          | NetScript archetypes, gates, debt, and Harness process pointers.  |
| [Plan-Gate](../../.llm/harness/gates/plan-gate.md)               | NetScript Plan-Gate checklist (PLAN-EVAL).                        |
| [Tooling Index](../../.llm/harness/workflow/tooling.md)          | Mandatory NetScript validation, dependency, and release wrappers. |
| [Routing Summary](../../.llm/harness/workflow/lane-policy.md)    | Generated summary of root `harness.config.json`.                  |
| [Skill Authoring](../skills/DEVELOPING.md)                       | How to write a new skill.                                         |

---

## Reference

| Doc                                                                                  | Why you'd read this                                                                      |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| [Architecture Doctrine](../../docs/architecture/doctrine/)                           | The 13-file specification (`A1`–`A14`, archetypes, `AP-1`..`AP-35`, `F-1`..`F-19`, `F-21`..`F-25`). |
| [Public Surface Doctrine](../../docs/architecture/doctrine/02-public-surface.md)     | How to design exports, `mod.ts`, and READMEs for JSR.                                    |
| [Testing, CI & Hygiene](../../docs/architecture/doctrine/13-testing-ci-and-hygiene.md) | Executable CI/test/run-artifact/README gates (`AP-28`..`AP-35`, `F-22`..`F-25`).         |
| [Agent Rules](../rules/)                                                             | `.mdc` rule files for CLI, architecture, public surface, JSR, platform, and harness.     |
| [Archetype Gate Matrix](../../.llm/harness/gates/archetype-gate-matrix.md)           | Required gates per archetype.                                                            |
| [Architecture Debt](../../.llm/harness/debt/arch-debt.md)                            | Active persistent debt entries with owners and closing gates (completed entries in `arch-debt-archive.md`). |
