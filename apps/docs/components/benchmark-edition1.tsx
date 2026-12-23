import type { VNode } from 'preact';
import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import edition1 from '../content/benchmark-edition1.json' with { type: 'json' };
import { fmt } from '../content/benchmark-model.ts';

function range(min: number, max: number, digits = 0): string {
  return `${fmt(min, digits)} to ${fmt(max, digits)}`;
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
            Fifty paid orders rendered as HTML from a live database at 2 vCPU with 32 connections
            and eight 20-second blocks after warm-up.
          </p>
        </div>
        <section class='panel' aria-label={F1.title}>
          <div class='top'>
            <div>
              <strong>{F1.title}</strong>
              <small>
                Median and min to max across 8 blocks. External script bytes are gzipped.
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
                      <th scope='row'>{row.label}</th>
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
        </section>
      </section>

      <section id='streaming-ssr-f2' aria-labelledby='streaming-ssr-f2-heading'>
        <div class='intro'>
          <h2 id='streaming-ssr-f2-heading'>Streaming page shell</h2>
          <p>
            Time to the first HTML shell chunk while four upstream regions resolve in parallel at 0,
            50, 200 and 800 ms with one fault-isolated fallback region.
          </p>
        </div>
        <section class='panel' aria-label={F2.title}>
          <div class='top'>
            <div>
              <strong>{F2.title}</strong>
              <small>
                Median of 8 blocks of 10 sequential probes (80 probes per stack) at 2 vCPU. Lower is
                faster.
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
                      <th scope='row'>{row.label}</th>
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
        </section>
      </section>

      <section id='desktop-linux' aria-labelledby='desktop-linux-heading'>
        <div class='intro'>
          <h2 id='desktop-linux-heading'>Desktop hosts on Linux</h2>
          <p>
            Same embedded workspace application across GPUIX, System WebView and Chromium in one
            continuous container session on 2 pinned vCPUs.
          </p>
        </div>
        <section class='panel' aria-label={desktopLinux.title}>
          <div class='top'>
            <div>
              <strong>{desktopLinux.title}</strong>
              <small>
                8 launches for memory, cold start and idle CPU; 5 runs at 20 events/s for active CPU
                with software rasterization.
              </small>
            </div>
          </div>
          <div class='scroll' tabIndex={0} role='region' aria-label={desktopLinux.title}>
            <table aria-label={desktopLinux.title}>
              <thead>
                <tr>
                  <th scope='col'>Host</th>
                  <th scope='col'>Runtime</th>
                  <th scope='col'>Processes</th>
                  <th scope='col'>PSS (MB)</th>
                  <th scope='col'>PSS range</th>
                  <th scope='col'>RSS sum (MB)</th>
                  <th scope='col'>Cold start (ms)</th>
                  <th scope='col'>Idle CPU (%)</th>
                  <th scope='col'>Active CPU (%)</th>
                </tr>
              </thead>
              <tbody>
                {desktopLinux.rows.map((row) => (
                  <tr key={row.id}>
                    <th scope='row'>{row.label}</th>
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
        </section>
      </section>

      <section id='edition-1-method' aria-labelledby='edition-1-method-heading'>
        <div class='intro'>
          <h2 id='edition-1-method-heading'>Web and desktop method</h2>
          <p>
            Every web and desktop figure above comes from the same confirmed run bundle and pinned
            container set.
          </p>
        </div>
        <p>
          Hardware: {edition1.host.cpu}. {edition1.host.pinning} Database: {edition1.host.database}.
          {' '}
          {F1.driverNote} {F1.jsNote}
        </p>
        <p>
          Desktop environment: {edition1.host.desktopEnvironment} {desktopLinux.memoryNote}{' '}
          {desktopLinux.cpuNote} Commit: <code>{edition1.netscriptCommit}</code>.{' '}
          <a href={jsonHref}>Raw confirmed JSON</a>
        </p>
      </section>
    </div>
  );
}
