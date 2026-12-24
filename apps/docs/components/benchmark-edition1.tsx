import type { VNode } from 'preact';
import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import edition1 from '../content/benchmark-edition1.json' with { type: 'json' };
import { fmt } from '../content/benchmark-model.ts';

function range(min: number, max: number, digits = 0): string {
  return `${fmt(min, digits)}\u00a0to\u00a0${fmt(max, digits)}`;
}

function webSeriesLabel(stack: string, label: string): string {
  return stack === 'netscript' ? label.replace(/^NetScript\b/, 'NetScript-next') : label;
}

function desktopSeriesLabel(id: string, label: string): string {
  if (id === 'gpuix-009-deno') return 'GPUIX NetScript-stable (Deno compiled)';
  if (id.startsWith('gpuix-next-')) {
    return label.replace(/^(GPUIX(?:-first)?)\b/, '$1 NetScript-next');
  }
  return label;
}

export function EditionOneBenchmarks({ baseUrl }: { baseUrl: string }): VNode {
  const { F1, F2, desktopLinux } = edition1.tracks;
  const jsonHref = resolveDocsUrl(baseUrl, '/benchmarks/edition-1.json');

  return (
    <div class='edition1'>
      <section id='web-ssr-f1' aria-labelledby='web-ssr-f1-heading'>
        <div class='intro'>
          <h2 id='web-ssr-f1-heading'>Web pages from PostgreSQL</h2>
          <p>
            Fifty paid orders rendered as HTML from a live database on 2 SMT sibling threads (1
            physical core) with 32 connections and eight 20-second blocks after warm-up.
          </p>
        </div>
        <div class='panel'>
          <div class='top'>
            <div>
              <strong>{F1.title}</strong>
              <small>
                Median and min to max across 8 blocks on 2 SMT sibling threads. NetScript-next
                queries through Drizzle ORM; rival containers use raw SQL drivers. External script
                bytes are gzipped.
              </small>
            </div>
          </div>
          <div class='scroll' tabIndex={0} role='region' aria-label={F1.title}>
            <table aria-label={F1.title}>
              <thead>
                <tr>
                  <th scope='col'>Stack</th>
                  <th scope='col'>Runtime</th>
                  <th scope='col'>Database layer</th>
                  <th scope='col'>Pages/s (median)</th>
                  <th scope='col'>Range (min to max)</th>
                  <th scope='col'>p99 (ms)</th>
                  <th scope='col'>External JS (KB)</th>
                </tr>
              </thead>
              <tbody>
                {F1.rows.map((row) => {
                  const rps = row.metrics['f.page_rps'];
                  const p99 = row.metrics['f.page_ms'];
                  const js = row.metrics['f.js_kb'];
                  return (
                    <tr key={`${row.stack}-${row.runtime}`}>
                      <th scope='row'>{webSeriesLabel(row.stack, row.label)}</th>
                      <td>{row.runtime}</td>
                      <td>{row.driver}</td>
                      <td>{fmt(rps.median, 1)}</td>
                      <td>{range(rps.min, rps.max, 1)}</td>
                      <td>{fmt(p99.median, 2)}</td>
                      <td>{fmt(js.median, js.median === 0 ? 0 : 2)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section id='streaming-ssr-f2' aria-labelledby='streaming-ssr-f2-heading'>
        <div class='intro'>
          <h2 id='streaming-ssr-f2-heading'>Streaming page shell</h2>
          <p>
            Time to the first HTML shell chunk while four healthy upstream regions resolve in
            parallel at 0, 50, 200 and 800 ms on 2 SMT sibling threads (1 physical core).
            Fault-isolated fallback on the 200 ms region passed in a separate conformance check.
          </p>
        </div>
        <div class='panel'>
          <div class='top'>
            <div>
              <strong>{F2.title}</strong>
              <small>
                Median of 8 blocks of 10 sequential probes (80 probes per stack). Lower is faster.
                {' '}
                {F2.metricNote}
              </small>
            </div>
          </div>
          <div class='scroll' tabIndex={0} role='region' aria-label={F2.title}>
            <table aria-label={F2.title}>
              <thead>
                <tr>
                  <th scope='col'>Stack</th>
                  <th scope='col'>Runtime</th>
                  <th scope='col'>Shell time (ms)</th>
                  <th scope='col'>Range (min to max)</th>
                  <th scope='col'>Region overhead (ms)</th>
                  <th scope='col'>Probes</th>
                </tr>
              </thead>
              <tbody>
                {F2.rows.map((row) => {
                  const shell = row.metrics['f.shell_ms'];
                  const reg = row.metrics['f.regions_ms'];
                  return (
                    <tr key={`${row.stack}-${row.runtime}`}>
                      <th scope='row'>{webSeriesLabel(row.stack, row.label)}</th>
                      <td>{row.runtime}</td>
                      <td>{fmt(shell.median, 2)}</td>
                      <td>{range(shell.min, shell.max, 2)}</td>
                      <td>{fmt(reg.median, 2)}</td>
                      <td>{row.totalProbes}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section id='desktop-linux' aria-labelledby='desktop-linux-heading'>
        <div class='intro'>
          <h2 id='desktop-linux-heading'>Desktop hosts on Linux</h2>
          <p>
            Embedded workspace application across GPUIX, System WebView and Chromium in one
            continuous container session on 2 SMT sibling threads (1 physical core). The GPUIX-first
            row uses native list virtualization and caps live stream commits at 250 ms; every other
            row commits each incoming event.
          </p>
        </div>
        <div class='panel'>
          <div class='top'>
            <div>
              <strong>{desktopLinux.title}</strong>
              <small>
                8 launches for memory, cold start and idle CPU; 5 runs at 20 events/s for active CPU
                with software rasterization. CPU is measured in % of 1 core. GPUIX-first caps live
                stream commits at 250 ms; other rows commit every event.
              </small>
            </div>
          </div>
          <div class='scroll' tabIndex={0} role='region' aria-label={desktopLinux.title}>
            <table aria-label={desktopLinux.title}>
              <thead>
                <tr>
                  <th scope='col'>Host</th>
                  <th scope='col'>Mode</th>
                  <th scope='col'>Runtime</th>
                  <th scope='col'>Processes</th>
                  <th scope='col'>PSS (MB)</th>
                  <th scope='col'>PSS range</th>
                  <th scope='col'>RSS sum (MB)</th>
                  <th scope='col'>Cold start (ms)</th>
                  <th scope='col'>Idle CPU (% of 1 core)</th>
                  <th scope='col'>Active CPU (% of 1 core)</th>
                </tr>
              </thead>
              <tbody>
                {desktopLinux.rows.map((row) => (
                  <tr key={row.id}>
                    <th scope='row'>{desktopSeriesLabel(row.id, row.label)}</th>
                    <td>{row.host}</td>
                    <td>{row.runtime}</td>
                    <td>{row.processCount}</td>
                    <td>{fmt(row.memoryPssMb.median, 0)}</td>
                    <td>{range(row.memoryPssMb.min, row.memoryPssMb.max, 0)}</td>
                    <td>{fmt(row.memoryRssMb.median, 0)}</td>
                    <td>{fmt(row.coldStartMs.median, 0)}</td>
                    <td>{fmt(row.idleCpuPct.median, 1)}</td>
                    <td>{fmt(row.activeCpuPct.median, 1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section id='edition-1-method' aria-labelledby='edition-1-method-heading'>
        <div class='intro'>
          <h2 id='edition-1-method-heading'>Web and desktop method</h2>
          <p>
            The three tables in this section (Web pages from PostgreSQL, Streaming page shell and
            Desktop hosts on Linux) come from one confirmed run bundle and pinned container set. The
            interactive dashboard earlier on this page comes from a separate run with a different
            workload and two physical cores, so its numbers are not directly comparable to these
            three tables.
          </p>
        </div>
        <p>
          Hardware: {edition1.host.cpu}. {edition1.host.pinning} Database: {edition1.host.database}.
          {' '}
          {F1.driverNote} {F1.jsNote}
        </p>
        <p>
          Desktop environment: {edition1.host.desktopEnvironment} {desktopLinux.memoryNote}{' '}
          {desktopLinux.cpuNote} NetScript-next rows were measured at commit{' '}
          <code>{edition1.netscriptCommit}</code>; the baseline GPUIX row measures NetScript-stable.
          {' '}
          <a href={jsonHref}>Raw confirmed JSON</a>
        </p>
      </section>
    </div>
  );
}
