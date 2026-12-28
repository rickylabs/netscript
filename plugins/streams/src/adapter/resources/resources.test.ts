import { prepareLockedFixture } from '../../../../../.llm/tools/testing/locked-fixture.ts';
import { checkGeneratedFiles } from '../../../../../.llm/tools/testing/check-generated-files.ts';
import { assertEquals, assertRejects, assertStringIncludes } from 'jsr:@std/assert@^1';
import { artifactText, collectInstallArtifacts, substituteTokens } from '@netscript/plugin/adapter';
import { AstExtractor, RegistryEmitter } from '@netscript/plugin/sdk';
import { streamsAdapterPlugin } from '../plugin.ts';
import {
  DEFAULT_STREAM_INPUT,
  streamConsumerScaffolder,
  streamProducerScaffolder,
  streamScaffolder,
  streamSchemaScaffolder,
} from './mod.ts';
import { writeStreamArtifacts } from '../../cli/adapters/artifact-writer.ts';
import { discoverStreamTopics } from '../../cli/adapters/topic-walker.ts';
import { streamDefinitionStub } from './stream/stream.stub.ts';

const FORBIDDEN_PREFIXES = [
  'plugins/',
  'services/',
  'contracts/',
  'src/runtime/',
  'src/aspire/',
  'bin/',
  'scaffold.plugin.json',
  'deno.json',
] as const;

Deno.test('streams install starter stream is byte-identical to add stream default emission', () => {
  const installStream = collectInstallArtifacts(streamsAdapterPlugin).find((artifact) =>
    artifact.path === 'streams/notifications-stream.ts'
  );
  const addStream = streamScaffolder.emit(DEFAULT_STREAM_INPUT)[0];

  assertEquals(installStream?.path, addStream.path);
  assertEquals(installStream ? artifactText(installStream) : undefined, artifactText(addStream));
});

Deno.test('streams add stream emits the same shape at the user-named path', () => {
  const artifacts = streamScaffolder.emit({
    id: 'invoice-events',
    eventType: 'invoice.events',
    streamPath: '/v1/streams/invoices/events',
    producerId: 'invoice-events-producer',
  });

  assertEquals(artifacts.map((artifact) => artifact.path), [
    'streams/invoice-events-stream.ts',
  ]);
  assertStringIncludes(artifactText(artifacts[0]), 'InvoiceEventsStreamDefinition');
  assertStringIncludes(artifactText(artifacts[0]), 'invoiceEventsStreamSchema');
  assertStringIncludes(artifactText(artifacts[0]), 'invoiceEventsStream');
  assertStringIncludes(
    artifactText(artifacts[0]),
    'schema: StreamStandardSchema<InvoiceEventsStreamDefinitionEvent>',
  );
  assertStringIncludes(artifactText(artifacts[0]), "'/v1/streams/invoices/events'");
});

Deno.test('streams install emits only userland glue under streams', () => {
  const artifacts = collectInstallArtifacts(streamsAdapterPlugin);

  assertEquals(artifacts.map((artifact) => artifact.path), [
    'streams/plugin.ts',
    'streams/notifications-stream.ts',
    'streams/mod.ts',
  ]);
  for (const artifact of artifacts) {
    assertEquals(artifact.path.startsWith('streams/'), true);
    for (const forbidden of FORBIDDEN_PREFIXES) {
      assertEquals(
        artifact.path.includes(forbidden),
        false,
        `artifact ${artifact.path} must not contain ${forbidden}`,
      );
    }
  }
});

Deno.test('streams resource token map rejects misspelled tokens at compile time', () => {
  // @ts-expect-error STREAM_DEFINITION is required by streamDefinitionStub.
  substituteTokens(streamDefinitionStub, {
    EVENT_TYPE: 'broken.event',
    PRODUCER_EXPORT: 'brokenStream',
    PRODUCER_ID: 'broken-producer',
    SCHEMA_EXPORT: 'brokenStreamSchema',
    STREAM_PATH: '/broken',
  });
  assertEquals(true, true);
});

Deno.test('schema and producer scaffolders emit discoverable compiling source shapes', () => {
  const schema = streamSchemaScaffolder.emit({
    name: 'invoice-events',
    collections: [{ name: 'invoice', type: 'invoice.changed', primaryKey: 'invoiceId' }],
  });
  const producer = streamProducerScaffolder.emit({
    name: 'invoice-events',
    streamPath: '/billing/invoices',
    producerId: 'billing-service',
  });

  assertEquals(schema.map((artifact) => artifact.path), ['streams/invoice-events-schema.ts']);
  assertStringIncludes(artifactText(schema[0]), 'defineStreamSchema');
  assertStringIncludes(artifactText(schema[0]), 'primaryKey: "invoiceId"');
  assertEquals(producer.map((artifact) => artifact.path), ['streams/invoice-events-producer.ts']);
  assertStringIncludes(artifactText(producer[0]), "const STREAM_PATH = '/billing/invoices'");
  assertStringIncludes(artifactText(producer[0]), "const PRODUCER_ID = 'billing-service'");
});

Deno.test('consumer scaffolder emits StreamDB, query island, and Fresh seed loader', () => {
  const artifacts = streamConsumerScaffolder.emit({ topic: '/billing/invoices' });
  assertEquals(artifacts.map((artifact) => artifact.path), [
    'streams/invoices-db.ts',
    'islands/InvoicesStream.tsx',
    'routes/api/streams/invoices/seed.ts',
  ]);
  assertStringIncludes(artifactText(artifacts[0]), 'createNetScriptStreamEventSourceV1');
  assertStringIncludes(artifactText(artifacts[0]), 'createStreamReadFetch(options.fetch)');
  assertStringIncludes(artifactText(artifacts[1]), "event.event !== 'data'");
  assertStringIncludes(artifactText(artifacts[1]), "change.headers.operation === 'delete'");
  assertStringIncludes(
    artifactText(artifacts[2]),
    "import { createDefine } from '@netscript/fresh-runtime'",
  );
});

const REDIRECTS = {
  'status 302': () => new Response(null, { status: 302, headers: { location: '/sign-in' } }),
  // Browsers hide a manual redirect behind this type and the status 0.
  'opaque redirect': () =>
    Object.defineProperties(new Response(null), {
      type: { value: 'opaqueredirect' },
      status: { value: 0 },
      ok: { value: false },
    }),
};

for (const [name, answer] of Object.entries(REDIRECTS)) {
  Deno.test(`generated consumer ends its read at the first refused redirect: ${name}`, async () => {
    const [factory] = streamConsumerScaffolder.emit({ topic: '/billing/invoices' });
    const root = await Deno.makeTempDir({ prefix: 'streams-consumer-run-' });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // The module runs outside the workspace, so its imports are resolved here.
      const file = `${root}/invoices-db.ts`;
      await Deno.writeTextFile(
        file,
        artifactText(factory).replaceAll(
          /from '([^']+)'/g,
          (_, specifier: string) =>
            `from '${
              specifier === '@durable-streams/state/db'
                ? 'npm:@durable-streams/state@0.3.2/db'
                : import.meta.resolve(specifier)
            }'`,
        ),
      );
      const { createInvoicesStreamDB } = await import(new URL(`file://${file}`).href);
      let requests = 0;
      const db = createInvoicesStreamDB({
        baseUrl: 'https://streams.example.test',
        fetch() {
          requests++;
          return Promise.resolve(answer());
        },
      });
      try {
        await assertRejects(
          () =>
            Promise.race([
              db.preload(),
              new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error('The read did not end.')), 1_000);
              }),
            ]),
          Error,
          'answered with a redirect',
        );
        assertEquals(requests, 1);
      } finally {
        db.close();
      }
    } finally {
      clearTimeout(timer);
      await Deno.remove(root, { recursive: true });
    }
  });
}

Deno.test({
  name: 'generated schema, producer, and consumer modules type-check together',
  sanitizeOps: false,
  async fn() {
    const root = await Deno.makeTempDir({ prefix: 'streams-scaffold-check-' });
    try {
      const artifacts = [
        ...streamSchemaScaffolder.emit({
          name: 'invoices',
          collections: [{ name: 'event', type: 'invoice.changed', primaryKey: 'id' }],
        }),
        ...streamProducerScaffolder.emit({
          name: 'invoices',
          streamPath: '/billing/invoices',
          producerId: 'billing-service',
        }),
        ...streamConsumerScaffolder.emit({ topic: '/billing/invoices' }),
      ];
      const files = await writeStreamArtifacts(root, artifacts);
      assertEquals((await discoverStreamTopics(root)).map((topic) => topic.streamPath), [
        '/billing/invoices',
      ]);
      // Verify emitted direct subscriber accepts direct variable options and rejects proxyUrl variables at compile time.
      const subscriberTypeCheckPath = 'streams/invoices-subscriber_type.ts';
      await Deno.writeTextFile(
        `${root}/${subscriberTypeCheckPath}`,
        `import { subscribeInvoicesStream } from './invoices-db.ts';
const directOpts = {
  baseUrl: 'https://streams.example.test',
  offset: '-1',
  onEvent: () => undefined,
};
const proxyOpts = {
  proxyUrl: 'https://app.example.test/api/streams/invoices',
  offset: '-1',
  onEvent: () => undefined,
};
void (() => subscribeInvoicesStream(directOpts));
// @ts-expect-error emitted direct subscriber must reject proxyUrl even via variable arguments
void (() => subscribeInvoicesStream(proxyOpts));
`,
      );
      const allFiles = [...files, subscriberTypeCheckPath];
      const repoRoot = new URL('../../../../../', import.meta.url);
      // Deno evaluates the local runtime's catalog references against this isolated project.
      const { catalog } = JSON.parse(await Deno.readTextFile(new URL('deno.json', repoRoot)));
      await Deno.writeTextFile(
        `${root}/deno.json`,
        JSON.stringify(
          {
            catalog: {
              ...catalog,
              zod: '^4.4.3',
            },
            imports: {
              '@durable-streams/client': 'npm:@durable-streams/client@0.2.7',
              '@durable-streams/state': 'npm:@durable-streams/state@0.3.2',
              '@netscript/contracts/streams':
                new URL('packages/contracts/streams.ts', repoRoot).href,
              '@netscript/plugin-streams-core':
                new URL('packages/plugin-streams-core/mod.ts', repoRoot).href,
              '@netscript/plugin-streams-core/sse':
                new URL('packages/plugin-streams-core/src/sse/mod.ts', repoRoot).href,
              '@netscript/fresh/streams':
                new URL('packages/fresh/src/runtime/streams/mod.ts', repoRoot).href,
              '@netscript/telemetry/context':
                new URL('packages/telemetry/context.ts', repoRoot).href,
              '@netscript/telemetry/otel':
                new URL('packages/telemetry/src/adapters/otel/mod.ts', repoRoot).href,
              '@opentelemetry/api': 'npm:@opentelemetry/api@^1.10.0',
              '@tanstack/react-db': 'npm:@tanstack/react-db@0.5.12',
              '@netscript/fresh-runtime': new URL('packages/fresh-runtime/mod.ts', repoRoot).href,
              preact: 'npm:preact@^11.3.0',
              'preact/hooks': 'npm:preact@^11.3.0/hooks',
              zod: 'catalog:',
            },
            compilerOptions: {
              strict: true,
              jsx: 'precompile',
              jsxImportSource: 'preact',
              lib: ['dom', 'deno.ns', 'deno.unstable'],
            },
          },
          null,
          2,
        ),
      );
      const frozen = await prepareLockedFixture(root, allFiles.map((file) => `${root}/${file}`));
      const output = await checkGeneratedFiles({
        args: [
          'check',
          ...frozen,
          '--unstable-kv',
          '--config',
          `${root}/deno.json`,
          ...allFiles.map((file) => `${root}/${file}`),
        ],
      });
      if (output.code !== 0) {
        throw new Error(new TextDecoder().decode(output.stderr));
      }
    } finally {
      await Deno.remove(root, { recursive: true });
    }
  },
});

Deno.test('streams install control metadata excludes schema maps from id registries', async () => {
  const artifacts = collectInstallArtifacts(streamsAdapterPlugin);
  const contributions = await new AstExtractor().extract([
    ...artifacts.map((artifact) => ({ path: artifact.path, text: artifactText(artifact) })),
    {
      path: 'schemas.ts',
      text: `import { defineStreamSchema } from '@netscript/plugin-streams-core';
export const schema = defineStreamSchema({ invoice: { primaryKey: 'invoiceId' } });`,
    },
  ]);
  assertEquals(contributions, []);
  assertEquals(await new RegistryEmitter().emit(contributions), []);
});
