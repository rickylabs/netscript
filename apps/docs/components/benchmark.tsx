import type { VNode } from 'preact';
import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import { BENCHMARK_PROVENANCE } from '../../../docs/site/comparisons/_two-series-data.ts';
import { receipts, sections } from '../content/benchmarks.ts';
import Dashboard from '../islands/Dashboard.tsx';
import { EditionOneBenchmarks } from './benchmark-edition1.tsx';
export function Benchmark({ baseUrl }: { baseUrl: string }): VNode {
  return (
    <article
      data-charts={resolveDocsUrl(baseUrl, '/docs-ui/charts.css')}
      data-benchmarks=''
      data-pagefind-body=''
      data-pagefind-filter='lane:Concepts'
    >
      <div class='intro'>
        <h1>NetScript benchmarks</h1>
        <p>
          Compare the same order API on {receipts.database}{' '}
          with 64 connections. NetScript-next is a prototype.{' '}
          <a href={resolveDocsUrl(baseUrl, '/comparisons/benchmarks/#method')}>Method and tables</a>
        </p>
      </div>
      <Dashboard data={receipts} sections={sections} />
      <EditionOneBenchmarks baseUrl={baseUrl} />
      <section id='method'>
        <div class='intro'>
          <h2>Measurement conditions</h2>
          <p>
            The full application adds authentication, validation, rate limiting, Redis, an outbox
            and OpenTelemetry. The dashboard starts at 2 vCPU. The comparison tables also include
            Encore with Prisma at 1 vCPU. Those runs lack the detailed dashboard metrics. Each point
            shows the fastest run in requests per second. Latency uses milliseconds and memory uses
            MiB.
          </p>
        </div>
        <p>
          NetScript-stable ran {receipts.series['netscript-stable'].version}. NetScript-next ran
          {' '}
          {receipts.series['netscript-next'].version}. The cold start and Fresh runtime tests ran
          separately at 1 vCPU. <a href={BENCHMARK_PROVENANCE.repoUrl}>Run receipts</a>
        </p>
      </section>
    </article>
  );
}
