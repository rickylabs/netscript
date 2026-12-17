import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { activatedGuidanceConcepts } from '../src/domain/docs/guidance-result.ts';
import { FilesystemDocsCorpus } from '../src/infrastructure/filesystem-docs-corpus.ts';
import { ReleaseEmbeddedDocsCorpus } from '../src/infrastructure/release-embedded-docs-corpus.ts';

const TARGETED_INTENT =
  'How to add raw GET and POST routes to createService using ServiceBuilder.route, separate from oRPC contracts, and verify via app.fetch in-process without starting a listener';

const intents = [
  TARGETED_INTENT,
  'add raw routes to createService',
  'raw HTTP routes with ServiceBuilder.route',
  'custom HTTP route on a service without oRPC contracts',
  'raw routes on a service',
  'raw GET and POST routes to createService',
];

const negativeIntents = [
  'call a service in-process separate from oRPC',
  'call a service in-process without oRPC',
  'add a raw route to my Fresh page',
  'add a raw http route to my Fresh page',
  'custom http route in the web layer',
  'non-orpc route in my worker',
  "how do I mount a Hono sub-app with app.route('/api', api) in the web layer",
  'how do I register a webhook endpoint with .route( in my worker',
];

Deno.test('raw service route intents activate service-raw-routes without colliding with route-management', () => {
  for (const intent of intents) {
    const names = activatedGuidanceConcepts(intent.toLocaleLowerCase()).map(({ name }) => name);
    assert(names.includes('service-raw-routes'), `${intent}: got ${names.join(', ')}`);
    assert(!names.includes('route-management'), `${intent}: collided with route-management`);
  }
  for (const intent of negativeIntents) {
    const names = activatedGuidanceConcepts(intent.toLocaleLowerCase()).map(({ name }) => name);
    assert(
      !names.includes('service-raw-routes'),
      `${intent}: unexpectedly activated service-raw-routes (${names.join(', ')})`,
    );
  }
  assertEquals(
    activatedGuidanceConcepts('rename a route').map(({ name }) => name),
    ['route-management'],
  );
  assertEquals(activatedGuidanceConcepts('rename a database column'), []);
});

for (
  const [name, corpus, prefix] of [
    [
      'filesystem',
      new FilesystemDocsCorpus({ root: new URL('../../../docs/site/', import.meta.url).pathname }),
      '',
    ],
    ['standalone MCP', new ReleaseEmbeddedDocsCorpus(), 'pages/'],
  ] as const
) {
  Deno.test(`${name} raw-route guidance prioritizes ServiceBuilder.route and in-process app.fetch`, async () => {
    for (const intent of intents) {
      const guidance = await corpus.findGuidance(intent);
      const first = guidance.recommendations[0];
      assert(first, intent);
      assertEquals(first.slug, `${prefix}reference/service`, intent);
      assertEquals(first.section, 'raw-http-routes-and-in-process-testing', intent);
      assert(
        guidance.confidence !== 'low',
        `${intent}: expected medium/high confidence, got ${guidance.confidence}`,
      );
      const code = first.code.map((block) => block.code).join('\n');
      assertStringIncludes(code, ".route('get'");
      assertStringIncludes(code, ".route('post'");
      assertStringIncludes(code, 'app.fetch(');
    }

    for (
      const inProcessIntent of [
        'call a service in-process separate from oRPC',
        'call a service in-process without oRPC',
      ]
    ) {
      const inProcess = await corpus.findGuidance(inProcessIntent);
      const first = inProcess.recommendations[0];
      assert(first, inProcessIntent);
      assertEquals(
        first.slug,
        `${prefix}services-sdk/how-to/call-services-in-process`,
        inProcessIntent,
      );
    }

    const targeted = await corpus.findGuidance(TARGETED_INTENT);
    assert(
      targeted.recommendations.some(({ slug, section }) =>
        slug === `${prefix}reference/service` && section === 'raw-routes-beside-a-contract-router'
      ),
      'expected raw-routes-beside-a-contract-router in targeted recommendations',
    );
    assert(
      targeted.recommendations.some(({ slug, section }) =>
        slug === `${prefix}services-sdk/how-to/configure-the-procedure-pipeline` &&
        section === '4-start-without-a-network-listener'
      ),
      'expected 4-start-without-a-network-listener in targeted recommendations',
    );
  });
}
