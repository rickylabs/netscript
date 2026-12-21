import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildSnapshot, extractRefSnapshot, requireBuilt } from '../assemble-channels.ts';
import { channelTags, requestDocsVersions } from '../resolve-versions.ts';
import { serveDocs } from '../serve.ts';
import { compare, readPages } from './compare.ts';
import { digest, gitCommit, NEXT, PREVIEW, PROVENANCE, provenance } from './files.ts';
import { controls } from './negative.ts';
import { addFixture, checkFixture } from './maintenance.ts';
import { publish, type Report } from './report.ts';
import { verifyIdentity, verifyLive } from './verify-live.ts';

const negativeOnly = Deno.args.includes('--negative');
const out = resolve('.llm/tmp', negativeOnly ? 'docs-parity-negative' : 'docs-parity');
await Deno.mkdir(out, { recursive: true });
const temp = await Deno.makeTempDir({ prefix: 'docs-parity-' });
const commit = await gitCommit('.');
const report: Report = { outcome: 'FAIL', commit, mounts: [NEXT, PREVIEW] };
try {
  const root = join(temp, 'source');
  await Deno.mkdir(root);
  await extractRefSnapshot('.', commit, root);
  const versions = report.versions = await requestDocsVersions();
  const input = join(temp, 'versions.json');
  await Deno.writeTextFile(input, JSON.stringify(versions));
  const registry = () => Deno.readFile(join(root, 'packages/fresh-ui/registry.json')).then(digest);
  report.registrySha256 = await registry();
  const spec = {
    channel: 'next',
    ref: commit,
    mountPath: NEXT,
    relativeDest: 'next',
    label: channelTags(Object.values(versions)).nextVersion,
  } as const;
  const assembly = join(temp, 'pages');
  const baseline = join(root, 'docs/site/_site');
  const preview = join(root, 'apps/docs/dist');
  const payload = join(temp, 'payload.json');
  Deno.env.set('DOCS_PAYLOAD_REPORT', payload);
  report.assembly = await buildSnapshot(root, spec, assembly, input);
  Deno.env.delete('DOCS_PAYLOAD_REPORT');
  requireBuilt(report.assembly);
  if (
    report.registrySha256 !== await registry() ||
    await Deno.readTextFile(input) !== JSON.stringify(versions)
  ) throw new Error('Build inputs changed');
  const weights = report.payload = JSON.parse(await Deno.readTextFile(payload));
  const comparison = report.comparison = await compare(baseline, preview);
  if (comparison.differences.length) throw new Error('Output comparison failed');
  if (Object.keys(weights.weights).length !== comparison.baseline.articles.length + 2) {
    throw new Error('Missing payload measurements');
  }
  const receipt = report.provenance = await provenance(preview, commit, 'next', PREVIEW);
  verifyIdentity(receipt, JSON.parse(await Deno.readTextFile(join(preview, PROVENANCE))));
  const server = serveDocs(pathToFileURL(assembly + '/'), '/netscript/');
  try {
    const url = 'http://127.0.0.1:' + server.addr.port + PREVIEW;
    report.negative = await controls(root, preview, url, comparison);
    if (report.negative.length !== 5) throw new Error('Incomplete control diagnostics');
    if (!negativeOnly) {
      report.browser = await verifyLive(url, receipt, out);
      await addFixture(root);
      requireBuilt(await buildSnapshot(root, spec, join(temp, 'fixture'), input));
      report.maintenance = [];
      for (const dir of [baseline, preview]) {
        report.maintenance.push(await checkFixture(dir, await readPages(dir)));
      }
    }
  } finally {
    await server.shutdown();
  }
  if (await gitCommit('.') !== commit) throw new Error('HEAD changed during parity run');
  if (!negativeOnly) report.outcome = 'PASS';
} catch (error) {
  report.failure = String(error);
  throw error;
} finally {
  await Deno.remove(temp, { recursive: true });
  if (negativeOnly) {
    const diagnostics = join(out, 'controls.json');
    await Deno.writeTextFile(diagnostics, JSON.stringify(report.negative ?? [], null, 2));
  } else await publish(out, report);
}
if (negativeOnly && JSON.parse(await Deno.readTextFile(join(out, 'controls.json'))).length !== 5) {
  throw new Error('Incomplete control diagnostics');
}
