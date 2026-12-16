// Dated, portable excerpt from the enterprise discovery and subsystem records.
// This workload predates the public PostgreSQL matrix and has its own CPU scope.
export const layout = 'layouts/base.vto';
export const title = 'What happens when a worker dies?';
export const nav_title = 'Recovery under load';
export const url = '/comparisons/enterprise-recovery/';
export const order = 5;
export const edit_source = '/comparisons/enterprise-recovery.page.ts';
export const description =
  'Queue recovery, stream replay, compensation and the HTTP limits of three feed applications on 2 December 2026.';

const deployments = [
  { name: 'NetScript 0.0.10', rates: [100, 275, 400], images: 230.06, idle: 234.52 },
  { name: 'Encore.ts 1.58.10', rates: [125, 275, 450], images: 700.98, idle: 429.58 },
  { name: 'Laravel for Rust 0.1.4', rates: [1025, 1850, 2050], images: 152.09, idle: 34.18 },
];

export function recoveryStudy(): string {
  const rates = deployments.map((app) =>
    '<tr><th scope="row">' + app.name + '</th>' +
    app.rates.map((rate) => '<td>' + rate.toLocaleString('en-US') + '</td>').join('') + '</tr>'
  ).join('');
  const costs = deployments.map((app) =>
    '<tr><th scope="row">' + app.name + '</th><td>' + app.images +
    '</td><td>' + app.idle + '</td></tr>'
  ).join('');
  return `<div class="pg-study">
<p><time datetime="2026-12-02">2 December 2026</time> · Historical discovery, one 60-second probe per rate.</p>
<p>We stopped a worker during a batch of 12 jobs. After restart, all 12 finished. We saw no losses or duplicates.
Three jobs that always failed went to the dead-letter queue.</p>
<h2>What survived a restart?</h2>
<p>All eight queue configurations recovered the 12 jobs, including NetScript with Deno KV, Redis and Garnet.
One restart cannot establish exactly-once delivery.</p>
<p><strong>Live streams.</strong> We sent ten messages to 2,500 subscribers. NetScript, NestJS, Encore.ts and Laravel for Rust
each recorded 25,000 deliveries. We also checked that a disconnected client could replay missed events and
that revoking access stopped delivery. NetScript’s p99 delivery time in the burst was 163.5 ms.</p>
<p><strong>Saga compensation.</strong> We injected 25 failures after reserving quota. All five configurations
released the quota every time. After a mid-workflow crash, NetScript with PostgreSQL recovered in 553 ms
and NestJS with BullMQ in 2,118 ms. In a separate four-second throughput test they completed 216 and 726 workflows/s respectively.</p>
<p>Each of these tests ran once per configuration on one application vCPU. The HTTP test below measured a different workload.</p>

<h2>Where did HTTP latency cross 100 ms?</h2>
<p>We deployed the same feed on PostgreSQL 18 with a backend and two service replicas.
Each implementation passed all 11 checks, including retrying a write without a duplicate and migrating the database during traffic.
Laravel for Rust is a separate project from Laravel for PHP.</p>
<table><caption>Highest passing target in requests per second</caption>
<thead><tr><th scope="col">Application</th><th scope="col">1 vCPU</th><th scope="col">2 vCPU</th><th scope="col">4 vCPU</th></tr></thead>
<tbody>${rates}</tbody></table>
<p>The backend and both replicas shared the listed CPUs. Each next failing target was 25 requests/s higher.</p>
<p>At 275 requests/s on two vCPUs, both TypeScript deployments completed 16,501 requests.
Neither dropped an iteration or returned an unexpected error. Both drained their outboxes. At 300 requests/s both missed the p99 target.</p>
<table><caption>Two vCPUs · HTTP p99 in milliseconds</caption>
<thead><tr><th scope="col">Application</th><th scope="col">275 req/s</th><th scope="col">300 req/s</th></tr></thead>
<tbody><tr><th scope="row">NetScript</th><td>46.19</td><td>103.25</td></tr>
<tr><th scope="row">Encore.ts</th><td>62.42</td><td>109.59</td></tr></tbody></table>
<p>At 275 requests/s, memory peaked at 466.67 MiB for NetScript and 532.35 MiB for Encore.ts.
The Rust application ran at different target rates.</p>

<h2>What ran alongside the application?</h2>
<p>We measured the images and idle footprint separately at one vCPU. The figures include the feed backend,
the application and Redis. The Encore.ts deployment also used Temporal. We excluded the shared database,
proxy, telemetry collector and load generator.</p>
<table><caption>Deployment footprint including sidecars</caption>
<thead><tr><th scope="col">Application</th><th scope="col">Images (MB)</th><th scope="col">Idle peak (MiB)</th></tr></thead>
<tbody>${costs}</tbody></table>
<h2>How a rate passed</h2>
<p>The open-loop HTTP workload targeted 60% feed reads, 15% detail reads, 15% creates and 10% expected rejections.
Caching, quotas, a durable outbox and tracing were enabled. We tested streaming and compensation separately.</p>
<p>HTTP p99 had to stay below 100 ms and unexpected errors below 0.1%.
The generator had to deliver at least 98% of the target and drop at most 0.5% of iterations.
Neither the proxy nor the generator could saturate. k6 had to exit successfully and the outbox had to drain within 15 seconds.</p>
<p>Some builds included uncommitted changes. We did not complete the planned three ten-minute repeats.
These probes describe the deployments on that date. They cannot establish a repeatable performance advantage.</p>
</div>`;
}

export default function page(): string {
  return '<link rel="stylesheet" href="/assets/docs/pg18.css"><h1>' + title + '</h1>' +
    recoveryStudy() + '<p><a href="/comparisons/benchmarks/">Back to benchmarks</a></p>';
}
