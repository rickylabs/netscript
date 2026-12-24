/** The facts of the landing page, compared with the packages that they are about. */
import { assert, assertEquals } from '@std/assert';
import type { PluginContributions, PluginManifest } from '@netscript/plugin/config';
import { definePlugin, validatePluginComposition } from '@netscript/plugin/config';
import { aiPlugin } from '@netscript/plugin-ai';
import { authPlugin } from '@netscript/plugin-auth';
import { notificationsPlugin } from '@netscript/plugin-notifications';
import { sagasPlugin } from '@netscript/plugin-sagas';
import { streamsPlugin } from '@netscript/plugin-streams';
import { triggersPlugin } from '@netscript/plugin-triggers';
import { workersPlugin } from '@netscript/plugin-workers';
import { providers } from '../../../../packages/auth-kv-oauth/src/providers.ts';
import charts from '../../../../packages/charts/deno.json' with { type: 'json' };
import data from '../../landing/data/comparison.json' with { type: 'json' };
import { type Comparison, FIRST_ANSWER, levelOf, PARTS } from '../../landing/data/included.ts';
import { checkServiceName, type Layer, OTHER_PLUGIN, PLUGINS } from '../../landing/data/plugins.ts';
import { PROVIDERS, sampleFor, variableOf } from '../../landing/data/sign-in.ts';
import { SPANS, TRACE } from '../../landing/data/trace.ts';

const MANIFESTS: Readonly<Record<string, PluginManifest>> = {
  Jobs: workersPlugin,
  Sagas: sagasPlugin,
  Triggers: triggersPlugin,
  Streams: streamsPlugin,
  Auth: authPlugin,
  Notifications: notificationsPlugin,
  AI: aiPlugin,
};
const YOURS = 'Yours';
/** These plugins start their process without a line for it in the manifest. */
const UNLISTED = ['sagas-runner', 'trigger-processor'];

const namesOf = (list: readonly { readonly name: string }[] = []) => list.map(({ name }) => name);

/** What the manifest says about the layers that it knows by name. */
function partsOf(contributions: PluginContributions): Partial<Record<Layer, readonly string[]>> {
  return {
    SDK: (contributions.sdkClients ?? []).map(({ id }) => id.split(':').at(-1)!),
    API: namesOf(contributions.services),
    Processes: namesOf(contributions.backgroundProcessors),
    Streams: namesOf(contributions.streamTopics),
    Tables: (contributions.databaseSpaces ?? []).map(({ id }) => id),
    Settings: namesOf(contributions.runtimeConfigTopics),
    Checks: [
      ...namesOf(contributions.e2e),
      ...contributions.cli?.doctorChecks ?? [],
      ...contributions.doctor ? ['doctor'] : [],
    ],
  };
}

Deno.test('the parts of each plugin are those of its manifest', () => {
  const ours = PLUGINS.filter(({ label }) => label !== YOURS);
  assertEquals(ours.map(({ label }) => label), Object.keys(MANIFESTS));
  for (const { label, package: name, parts } of ours) {
    const manifest = MANIFESTS[label];
    assertEquals(name, manifest.name);
    assertEquals(Boolean(parts.Pages), Boolean(manifest.contributions.frontend), label);
    for (const [layer, expected] of Object.entries(partsOf(manifest.contributions))) {
      const shown = (parts[layer as Layer] ?? []).filter((part) => !UNLISTED.includes(part));
      assertEquals(shown, expected, `${layer} of ${label}`);
    }
  }
});

Deno.test('the answer about the name of a service is the one of NetScript', () => {
  const service = (plugin: string, name: string) =>
    definePlugin(plugin, '1.0.0').withService({ name, entrypoint: './main.ts' }).build();
  const billing = service('@acme/plugin-billing', 'billing-api');
  for (const name of ['billing-api', 'workers-api', 'invoice-api']) {
    const result = validatePluginComposition([
      streamsPlugin,
      workersPlugin,
      billing,
      service(OTHER_PLUGIN, name),
    ]);
    const { error } = checkServiceName(name);
    assertEquals(
      result.ok ? undefined : result.diagnostics.map(({ message }) => message),
      error && [error],
    );
  }
});

Deno.test('the page names every provider that has a preset, and its code has the right settings', () => {
  assertEquals(PROVIDERS.map(({ preset }) => preset).sort(), Object.keys(providers).sort());
  const sample = `providers.google({
  clientId: getRequiredEnv('GOOGLE_CLIENT_ID'),
  redirectUri: callback,
})`;
  for (const provider of PROVIDERS) {
    const written = sampleFor(provider, sample);
    assert(written.startsWith(`providers.${provider.preset}(`));
    assert(written.includes(`'${variableOf(provider, 'clientId')}'`), written);
    if (provider.setting) assert(written.includes(`${provider.setting}: getRequiredEnv('`));
  }
});

Deno.test('the numbers in the list of parts are those of the packages', () => {
  const brings = (name: string) => PARTS.find((part) => part.name === name)!.brings;
  assert(brings('Authentication').includes(`${PROVIDERS.length} OAuth`));
  const kinds = Object.keys(charts.exports).filter((path) =>
    !['.', './a2ui', './marks', './questions'].includes(path)
  );
  assert(brings('Charts').startsWith(`${kinds.length} kinds`), `${kinds.length} kinds`);
});

Deno.test('the comparison has an answer with a source for every feature and framework', () => {
  const { frameworks, features } = data as Comparison;
  assert(frameworks.includes(FIRST_ANSWER.framework));
  assert(features.some(({ name }) => name === FIRST_ANSWER.feature));
  assertEquals(new Set(features.map(({ name }) => name)).size, features.length);
  for (const { name, question, rivals, level } of features) {
    assert(question.endsWith('?'), name);
    assertEquals(rivals.length, frameworks.length, name);
    assert(['built-in', 'first-party'].includes(level), name);
    for (const [index, rival] of rivals.entries()) {
      const where = `${name} in ${frameworks[index]}`;
      assert(URL.canParse(rival.source) && rival.source.startsWith('https://'), where);
      assert(rival.gives.length > 10, where);
      // Half a mark needs the reason.
      assert(levelOf(rival) !== 'part' || rival.leaves, where);
      assertEquals(rival.level === 'vendor', rival.vendor !== undefined, where);
    }
  }
});

Deno.test('the recorded request fits its axis, and its queries are those of the sample', async () => {
  for (const { from, to, processes } of TRACE) {
    for (const [[, first, length], ...spans] of processes.map(({ id }) => SPANS[id])) {
      assert(first >= from && first + length <= to);
      for (const [name, start, time] of spans) {
        assert(start >= first && start + time <= first + length, name);
      }
    }
  }
  const [[, , response]] = SPANS.web;
  const [[, job]] = SPANS.worker;
  assertEquals(TRACE[1].title, `Job, ${Math.round(job - response)} ms after the response`);

  const sample = await Deno.readTextFile(
    new URL('../../landing/samples/invite.ts', import.meta.url),
  );
  const tables = [...sample.matchAll(/own\.table\('(\w+)'/g)].map(([, table]) => table);
  const queried = SPANS.members.flatMap(([, , , detail]) =>
    detail?.match(/^(?:select .* from|insert into) "app"\."(\w+)"/)?.[1] ?? []
  );
  assertEquals(queried, tables);
});
