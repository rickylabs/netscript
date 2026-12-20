---
type: utility
title: NetScript benchmarks
status: preview
task: Compare throughput, latency and resource use for the same order API on PostgreSQL
when: You need to choose a stack or a CPU budget
---

<!-- role: title -->

# NetScript benchmarks

<!-- role: lede -->

Each stack runs the same order API on PostgreSQL. The full application adds authentication,
validation, rate limiting, Redis, an outbox and OpenTelemetry. NetScript-next is a prototype.

[traffic]

<!-- role: section -->

## Head to head

<!-- role: body -->

Select a stack in any chart to compare it across the page.

[head]

<!-- role: section -->

## Latency

<!-- role: body -->

The strong part of each bar covers the fastest half of the requests. The tall mark is p99.

[latency]

<!-- role: section -->

## Start and warm-up

<!-- role: body -->

The restart test measures throughput in 15-second intervals on 2 vCPU.

[start]

<!-- role: section -->

## Memory and CPU

<!-- role: body -->

Compare requests per second against memory, CPU time, latency or image size.

[cost]

<!-- role: section -->

## Operations and cache

<!-- role: body -->

Reads make up 75% of the load. In the full application a write runs a transaction and adds an event
to the outbox.

[operations]

<!-- role: section -->

## Scaling

<!-- role: body -->

1 and 2 vCPU use one and two physical cores. 4 vCPU adds the second hardware thread of both.

[scaling]

<!-- role: section -->

## Server-side rendering

<!-- role: body -->

The server renders one page with 50 posts, a filter and server-sent events.

[web]

<!-- role: section -->

## Runtimes

<!-- role: body -->

The same Fresh app runs on Bun, Node.js and Deno without code changes.

[runtimes]

<!-- role: section -->

## Built-in features

<!-- role: body -->

The framework team maintains built-in features. A third party supplies a package. The application
implements custom code.

[features]

<!-- role: section -->

## Method

<!-- role: body -->

The NetScript team wrote this suite. The applications, load generator and result files are in
[rickylabs/laravel-framework-benchmarking-2026](https://github.com/rickylabs/laravel-framework-benchmarking-2026/tree/main/results/2026-12-netscript-010-spike).

<!-- role: body -->

**Hardware** The AMD Ryzen 7 255 has 8 cores and 16 threads. The application, data services and load
generator run on separate CPU sets.

**Limits** Each application has 2 GiB of memory. The default comparison uses the full application
with 2 vCPU.

**Checks** A stack must pass 13 checks for the database workload or 25 for the full application
before timing starts.

**Runs** The first chart shows the fastest run. Faint squares mark the difference from the slowest
run where repeated measurements are available.

**Load** The 64 connections send 40% list, 35% get, 10% create, 10% update and 5% delete requests.
The open-loop test counts latency from the scheduled send time.

<!-- role: body -->

[versions]
