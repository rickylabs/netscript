import type { VNode } from 'preact';
import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import { receipts, RUN_RECEIPTS, sections } from '../content/benchmarks.ts';
import Dashboard from '../islands/Dashboard.tsx';
import { EditionOneBenchmarks, WorkloadMethod } from './benchmark-edition1.tsx';
export function Benchmark({ baseUrl }: { baseUrl: string }): VNode {
  return (
    <article
      data-charts={resolveDocsUrl(baseUrl, '/docs-ui/charts.css')}
      data-benchmarks=''
      data-pagefind-body=''
      data-pagefind-filter='lane:Concepts'
    >
      <h1>Benchmarks</h1>
      <p class='docs-lead'>
        The same order API on {receipts.database} with 64 connections, in NetScript and{' '}
        {Object.keys(receipts.cells['batteries.2']).length - 1} other stacks. More{' '}
        <a href='#workloads'>workloads</a>{' '}
        measure pages, desktop windows, the cache, services and workers.
      </p>
      <Dashboard data={receipts} sections={sections} />
      <EditionOneBenchmarks />
      <section id='method' aria-labelledby='method-heading'>
        <div class='intro'>
          <h2 id='method-heading'>Measurement conditions</h2>
        </div>
        <div class='grid method'>
          <div>
            <h3>Order API</h3>
            <p>
              AMD Ryzen 7 255. The application, the database and the load generator have CPU cores
              of their own. An application gets 1, 2 or 4 vCPU and 2 GiB of memory.
            </p>
            <p>
              The full application adds authentication, validation, rate limiting, Redis, an outbox
              and OpenTelemetry. Every stack passes the same 13 database or 25 full application
              checks before the measurement.
            </p>
            <p>
              The load is 40% list, 35% get, 10% create, 10% update and 5% delete. Each point shows
              the fastest run. Cold starts and the Fresh runtimes ran separately on 1 vCPU.
            </p>
            <p>
              <a href={RUN_RECEIPTS}>Run receipts</a>
            </p>
          </div>
          <WorkloadMethod baseUrl={baseUrl} />
        </div>
      </section>
    </article>
  );
}
