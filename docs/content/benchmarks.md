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
Each stack runs the same order API on PostgreSQL. The full application adds authentication, validation, rate limiting, a Redis cache, an outbox and OpenTelemetry. Unless a chart says otherwise, the test uses the full application with 1 vCPU and 64 connections.

<!-- role: section -->
## Throughput and resource use

<!-- role: body -->
When a stack has multiple runs, the charts show the fastest run. Open a value table to read the measurements. Comparison legends shorten NetScript-stable and NetScript-next to ns-stable and ns-next.

[charts 1-5]

<!-- role: section -->
## Database routes and full application

<!-- role: body -->
The database test runs the order routes alone. Rank 1 means the highest throughput or the lowest latency, memory use or CPU time.

[charts 6-7]

<!-- role: section -->
## Latency under load

<!-- role: body -->
At p99, 99% of requests finish within the time shown. The rate test measures latency from the scheduled send time and increases the request rate independently of responses.

[charts 8-11]

<!-- role: section -->
## Cold starts and warm-up

<!-- role: body -->
The warm-up test counts requests in 15-second intervals. The cold start test measures time from container start to the first response and sorts each series from fastest to slowest.

[charts 12-13]

<!-- role: section -->
## Memory and CPU

[charts 14-17]

<!-- role: section -->
## Operations and cache

[charts 18-19]

<!-- role: section -->
## Scaling

<!-- role: body -->
The 4 vCPU test uses both hardware threads of two physical cores. The charts include stacks measured at all three CPU budgets.

[charts 20-21]

<!-- role: section -->
## Server rendering and runtimes

<!-- role: body -->
The server renders a page with 50 posts, a filter and server-sent events at 1 vCPU with 16 connections. The browser measures time to interactive on a cold load.

[charts 22-26]

<!-- role: section -->
## Features by framework

<!-- role: body -->
The December 2026 survey counts a feature as built in when the framework team maintains it. A package comes from a third party. Custom code belongs to the application.

<!-- role: table -->
[features]

<!-- role: section -->
## Method

<!-- role: body -->
[versions]

<!-- role: body -->
The NetScript team ran the applications, data services and load generator on separate CPU sets on an AMD Ryzen 7 255 with 8 cores and 16 threads. Each application had 2 GiB of memory. The database test required 13 checks and the full application required 25 before timing began.

The load generator sent 40% list, 35% get, 10% create, 10% update and 5% delete requests. The [benchmark repository](https://github.com/rickylabs/laravel-framework-benchmarking-2026/tree/main/results/2026-12-netscript-010-spike) contains the applications, load generator and results.
