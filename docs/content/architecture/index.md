---
type: overview
title: Overview
status: shipped
task: Choose where to implement a change and which files to edit
when: You are tracing a service from its contract to the running host
symbols:
  - '@netscript/sdk/client#createServiceClient'
---

<!-- role: title -->

# Overview

<!-- role: lede -->

A contract describes an operation. A package implements it, a plugin registers it and the host
decides where it runs.

<!-- role: meta -->

[System map](/explore/?view=system&scenario=service-placement&scale=map&path=service-placement)

<!-- role: section -->

## Dependency layers

<!-- role: body -->

Use `Request`, `Response` and `URL` at the HTTP boundary. Reach for `@std/*` where the Web Platform
leaves a gap. Keep host configuration out of the contract so a browser can import its types.

<!-- role: figure -->
<!-- drawing: layers -->

Contracts → Packages → Plugins → Host & Runtime. Each layer can depend on the layers to its left.

<!-- role: section -->

## Architecture map

<!-- role: body -->

Follow a change from the file you edit to the process that runs it.

<!-- role: body -->
<!-- layout: index -->

1. [Services and contracts](/architecture/services-and-contracts/) Contract
2. [Plugins and generated code](/architecture/plugins-and-generated-code/) Manifest
3. [Jobs, workflows and streams](/architecture/jobs-workflows-and-streams/) Lease
4. [AI agents and interfaces](/architecture/ai-agents-and-interfaces/) Session
5. [Identity and notifications](/architecture/identity-and-notifications/) Principal
6. [Web and desktop](/architecture/web-and-desktop/) Page
7. [Running an application](/architecture/running-an-application/) Span

<!-- role: section -->

## File ownership

<!-- role: body -->

**Yours** marks code you maintain, including the contract and handler. **Entry added** means the CLI
inserted a registration into a file you own. **Generated** marks files the generator replaces. Edit
the source declaration and regenerate the registry.

<!-- role: figure -->
<!-- drawing: operation -->

Regenerate the registry after edits to the service index.

<!-- role: next -->

- [Services and contracts](/architecture/services-and-contracts/)
