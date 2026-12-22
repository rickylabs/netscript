import { join } from 'node:path';
import type { ChannelEngine } from '../assemble-channels.ts';
import type { DocsVersions } from '../resolve-versions.ts';
import type { BrowserChecks } from './browser.ts';
import type { Comparison } from './compare.ts';
import type { Provenance } from './files.ts';
import { shard } from './pagefind.ts';

interface Weight {
  scripts: number;
  styles: number;
  fonts: number;
}
interface Payload {
  weights: Record<string, Weight>;
  heaviest: Weight;
  regularLimits: Weight;
  benchmark: Weight;
  benchmarkLimits: Weight;
  data: number;
  dataLimit: number;
  deferredCharts: number;
}
export interface Report {
  outcome: 'PASS' | 'FAIL';
  commit: string;
  mounts: string[];
  versions?: DocsVersions;
  registrySha256?: string;
  assembly?: ChannelEngine;
  provenance?: Provenance;
  comparison?: Comparison;
  payload?: Payload;
  browser?: BrowserChecks;
  maintenance?: string[][];
  negative?: string[];
  failure?: string;
}

export function summary(report: Report): string {
  const { comparison: c, payload: p, browser, maintenance, negative } = report;
  const lines = [
    '# Documentation parity · ' + report.outcome,
    '',
    report.commit + ' · ' + report.mounts.join(' and '),
    '',
    'Channel assembly ' + (report.assembly ?? 'incomplete') + '. Versions `' +
    JSON.stringify(report.versions) + '`.',
  ];
  if (report.provenance) {
    lines.push('', 'Inventory SHA-256 `' + report.provenance.filesSha256 + '`.');
  }
  if (c) {
    lines.push(
      '',
      '| Build | HTML | Articles | Redirects | Components and blocks | Code examples | Agent files | Pagefind URLs | Links | Files |',
      '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
    );
    for (const [name, s] of [['Lume', c.baseline], ['Fresh', c.preview]] as const) {
      lines.push(
        '| ' +
          [
            name,
            s.routes.length,
            s.articles.length,
            s.redirects.length,
            (s.components.length - s.blocks.length) + ' + ' + s.blocks.length,
            s.examples,
            s.agents.length,
            s.search.length,
            s.links.checked,
            s.files.length,
          ].join(' | ') + ' |',
      );
    }
    lines.push(
      '',
      'Deliberate channel switches ' +
        [...new Set([...c.baseline.links.switches, ...c.preview.links.switches])].join(', ') + '.',
      '',
      '## Differences',
      '',
      ...c.differences.length ? c.differences : ['None.'],
      '',
      '## Additions',
      '',
      c.additions.filter((f) => !shard.test(f)).map((f) =>
        '`/' + f.replace(/index\.html$/, '') + '`'
      ).join(', '),
      '',
      'The JSON inventory lists every generated shard and file.',
      '',
      ...c.exclusions.map((s) => '- ' + s),
    );
  }
  if (p) {
    const row = (w: Weight, l: Weight) =>
      [
        w.scripts + ' / ' + l.scripts * 1024,
        w.styles + ' / ' + l.styles * 1024,
        w.fonts + ' / ' + l.fonts * 1024,
      ].join(' | ');
    lines.push(
      '',
      '## Initial payloads in bytes',
      '',
      'Scripts, styles and data use gzip. Fonts use file size. Each cell gives measured bytes and the limit.',
      '',
      '| Page | Scripts | Styles | Fonts | Data |',
      '|---|---:|---:|---:|---:|',
      '| Regular maximum | ' + row(p.heaviest, p.regularLimits) + ' | — |',
      '| Benchmarks | ' + row(p.benchmark, p.benchmarkLimits) + ' | ' + p.data + ' / ' +
        p.dataLimit * 1024 + ' |',
      '',
      'The deferred benchmark chart stylesheet uses ' + p.deferredCharts + ' bytes with gzip.',
    );
  }
  if (browser) {
    const { study, tests } = browser;
    lines.push(
      '',
      '## Chromium',
      '',
      tests.length + ' checks passed at 390 and 1440 px in light and dark schemes. ' +
        study.queries.filter((q) => q.limit === 1).length + '/15 exact symbols ranked first and ' +
        study.queries.filter((q) => q.limit === 3).length +
        '/27 tasks ranked in the first three, including upgrade.',
      '',
      'Deferred search and Pagefind downloads used ' + study.deferred.reduce((sum, r) =>
        sum + r.bytes, 0) +
        ' decoded bytes across ' + study.deferred.length +
        ' requests. The JSON report includes individual URLs and sizes.',
    );
  }
  if (maintenance) {
    lines.push(
      '',
      '## Disposable rebuilds',
      '',
      ...maintenance.map((checks, i) =>
        (i ? 'Fresh' : 'Lume') + ' verified ' + checks.join(', ') + '.'
      ),
    );
  }
  if (negative) lines.push('', '## Negative controls', '', ...negative.map((d) => '- `' + d + '`'));
  if (report.failure) lines.push('', '## Failure', '', report.failure);
  return lines.join('\n') + '\n';
}

export async function publish(dir: string, report: Report): Promise<void> {
  const md = summary(report);
  const json = JSON.stringify(report, null, 2) + '\n';
  for (const [ext, content] of [['md', md], ['json', json]]) {
    const path = join(dir, 'parity-report.' + ext);
    await Deno.writeTextFile(path, content);
    if (await Deno.readTextFile(path) !== content) {
      throw new Error('Missing or invalid report ' + path);
    }
  }
  console.log(md);
}
