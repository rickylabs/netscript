import { assertEquals, assertThrows } from '@std/assert';
import { A2UI_BASIC_CATALOG_ID, BASIC_CATALOG_DEFINITION } from '../src/a2ui/mod.ts';
import {
  createDirectJsonInferenceFormat,
  createExpressInferenceFormat,
  openA2uiStream,
  ParseError,
} from '../src/a2ui/express/mod.ts';

function runStreamWithChunkSize(
  payload: string,
  chunkSize: number,
  options?: Parameters<typeof openA2uiStream>[0],
) {
  const stream = openA2uiStream(options);
  const parts = [];
  for (let i = 0; i < payload.length; i += chunkSize) {
    parts.push(...stream.feed(payload.slice(i, i + chunkSize)));
  }
  parts.push(...stream.close());
  return { parts, store: stream.store };
}

function snapshotStore(store: ReturnType<typeof openA2uiStream>['store']) {
  const ids = [...store.listSurfaces()].sort();
  return ids.map((id) => {
    const s = store.getSurface(id)!;
    return {
      surfaceId: s.surfaceId,
      catalogId: s.catalogId,
      dataModel: s.dataModel,
      components: [...s.components.entries()].sort(([a], [b]) => a.localeCompare(b)),
    };
  });
}

function joinedText(parts: ReturnType<typeof runStreamWithChunkSize>['parts']): string {
  return parts
    .filter((p): p is Extract<typeof p, { readonly type: 'text' }> => p.type === 'text')
    .map((p) => p.text)
    .join('');
}

Deno.test('openA2uiStream Express produces identical materialized A2uiSurfaceStore state across 1-byte, 3-byte, 7-byte, and full chunks', () => {
  // Fixture modeled after upstream conformance/agent/express/response_streaming.yaml:
  // interleaved prose, stray markdown fences inside & outside <a2ui> tags, and follow-up update block.
  const response = [
    'Here is your live dashboard:\n',
    '```express\n',
    '<a2ui>\n',
    'surface("dash-1")\n',
    'root = Column([\n',
    '  Text($/header, variant="body"),\n',
    '  Card(Text($/status, variant="caption")),\n',
    '])\n',
    '$/header = "Cluster Health"\n',
    '$/status = "Nominal"\n',
    '</a2ui>\n',
    '```\n',
    'Now updating the status value:\n',
    '<a2ui>\n',
    '```a2ui\n',
    'surface("dash-1")\n',
    '$/status = "Degraded"\n',
    '```\n',
    '</a2ui>\n',
    'All set!',
  ].join('');

  const full = runStreamWithChunkSize(response, response.length);
  const expectedSnapshot = snapshotStore(full.store);
  const expectedText = joinedText(full.parts);

  assertEquals(expectedSnapshot.length, 1);
  assertEquals(expectedSnapshot[0]!.surfaceId, 'dash-1');
  assertEquals(expectedSnapshot[0]!.dataModel, { header: 'Cluster Health', status: 'Degraded' });
  assertEquals(expectedText.includes('Here is your live dashboard:'), true);
  assertEquals(expectedText.includes('Now updating the status value:'), true);
  assertEquals(expectedText.includes('All set!'), true);
  assertEquals(expectedText.includes('```'), false);

  for (const size of [1, 2, 3, 7, 19]) {
    const chunked = runStreamWithChunkSize(response, size);
    assertEquals(snapshotStore(chunked.store), expectedSnapshot);
    assertEquals(joinedText(chunked.parts), expectedText);
    const a2uiParts = chunked.parts.filter((p) => p.type === 'a2ui');
    assertEquals(a2uiParts.length, 2);
    for (const part of a2uiParts) {
      assertEquals(part.isFinal, true);
      assertEquals(part.truncated, false);
    }
  }
});

Deno.test('openA2uiStream DirectJson shares the unified A2uiInferenceFormat seam across chunk sizes', () => {
  const jsonBlock = JSON.stringify([
    {
      version: '1.0',
      createSurface: {
        surfaceId: 'json-1',
        catalogId: A2UI_BASIC_CATALOG_ID,
        components: [{ id: 'root', component: 'Text', text: { '@path': '/msg' } }],
        dataModel: { msg: 'Direct JSON OK' },
      },
    },
  ]);
  const payload = `Before <a2ui>\n\`\`\`json\n${jsonBlock}\n\`\`\`\n</a2ui> After`;

  const full = runStreamWithChunkSize(payload, payload.length, {
    format: createDirectJsonInferenceFormat([BASIC_CATALOG_DEFINITION]),
  });
  const bySeven = runStreamWithChunkSize(payload, 7, {
    format: createDirectJsonInferenceFormat([BASIC_CATALOG_DEFINITION]),
  });
  assertEquals(snapshotStore(bySeven.store), snapshotStore(full.store));
  assertEquals(bySeven.store.evaluateDynamicValue('json-1', { '@path': '/msg' }), 'Direct JSON OK');
  assertEquals(joinedText(bySeven.parts), 'Before  After');
});

Deno.test('openA2uiStream detects mid-block truncation (isFinal: false + ParseError) without silent healing', () => {
  const truncatedWrapped = [
    'Intro text. ',
    '<a2ui>surface("s1")\nroot = Text("OK")</a2ui>',
    ' Second block: <a2ui>surface("s2")\nroot = Text("cut off mid-stream',
  ].join('');

  const stream = openA2uiStream({
    format: createExpressInferenceFormat([BASIC_CATALOG_DEFINITION]),
  });
  const fed = stream.feed(truncatedWrapped);
  assertEquals(stream.isInBlock, true);
  assertEquals(fed.some((p) => p.type === 'a2ui' && p.isFinal === true), true);

  const err = assertThrows(() => stream.close(), ParseError);
  assertEquals(err.truncated, true);
  assertEquals(err.code, 'A2UI_STREAM_TRUNCATED');
  assertEquals(err.partialResults.length >= 2, true);
  // First valid surface was applied; truncated surface was NOT committed.
  assertEquals(stream.store.getSurface('s1') !== undefined, true);
  assertEquals(stream.store.getSurface('s2'), undefined);

  // Unwrapped truncation also throws ParseError(truncated: true)
  const unwrapped = openA2uiStream({ wrapped: false });
  unwrapped.feed('root = Column([Text("open"');
  const unErr = assertThrows(() => unwrapped.close(), ParseError);
  assertEquals(unErr.truncated, true);
});

Deno.test('openA2uiStream honors afterRejectedBlock: continue vs throw for bad and truncated blocks', () => {
  const mixed = [
    'Before. ',
    '<a2ui>root = UnknownWidget("broken")</a2ui>',
    ' Middle. ',
    '<a2ui>surface("good")\nroot = Text("Recovered")</a2ui>',
    ' Tail <a2ui>root = Text("unclosed',
  ].join('');

  const stream = openA2uiStream({ afterRejectedBlock: 'continue' });
  const parts = [...stream.feed(mixed), ...stream.close()];

  const errorParts = parts.filter((p) => p.type === 'error');
  assertEquals(errorParts.length, 2);
  assertEquals(errorParts[0]!.isFinal, false);
  assertEquals(errorParts[0]!.truncated, false);
  assertEquals(errorParts[0]!.error.category, 'validation');

  assertEquals(errorParts[1]!.isFinal, false);
  assertEquals(errorParts[1]!.truncated, true);
  assertEquals(errorParts[1]!.error.category, 'parse');

  // Middle valid surface still materialized cleanly
  assertEquals(stream.store.getSurface('good')?.components.get('root')?.text, 'Recovered');
  assertEquals(joinedText(parts), 'Before.  Middle.  Tail ');
});

Deno.test('openA2uiStream applies blocks atomically and handles raw strings ending in backslash', () => {
  // Mid-block store rejection must not commit earlier messages from the same block
  const atomicStream = openA2uiStream({
    format: createDirectJsonInferenceFormat([BASIC_CATALOG_DEFINITION]),
    afterRejectedBlock: 'continue',
  });
  const badBatch = JSON.stringify([
    {
      version: '1.0',
      createSurface: {
        surfaceId: 'p',
        catalogId: 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',
        components: [{ id: 'root', component: 'Text', text: 'Temp' }],
      },
    },
    {
      version: '1.0',
      updateComponents: {
        surfaceId: 'nope',
        components: [{ id: 'c1', component: 'Text', text: 'Missing surface' }],
      },
    },
  ]);
  const parts = [...atomicStream.feed(`<a2ui>${badBatch}</a2ui>`), ...atomicStream.close()];
  assertEquals(parts.some((p) => p.type === 'error' && p.isFinal === false), true);
  assertEquals(atomicStream.store.listSurfaces(), []);

  // Raw string ending in backslash in unwrapped mode is NOT falsely treated as truncated
  const rawStream = openA2uiStream({ wrapped: false });
  const rawParts = [...rawStream.feed('root = Text(r"C:\\")'), ...rawStream.close()];
  assertEquals(rawParts.length, 1);
  assertEquals(rawParts[0]!.type, 'a2ui');
  assertEquals(rawStream.store.getSurface('default')?.components.get('root')?.text, 'C:\\');

  // Prototype-key rejection in Express stream surfaces as ExpressValidationError (not ParseError)
  const protoStream = openA2uiStream({ afterRejectedBlock: 'continue' });
  const protoParts = [
    ...protoStream.feed('<a2ui>root = Text("ok")\n$__proto__/x = "bad"</a2ui>'),
    ...protoStream.close(),
  ];
  assertEquals(protoParts.length, 1);
  assertEquals(protoParts[0]!.type, 'error');
  if (protoParts[0]!.type === 'error') {
    assertEquals(protoParts[0]!.error.category, 'validation');
    assertEquals(protoParts[0]!.error.code, 'A2UI_EXPRESS_FORBIDDEN_KEY');
  }
});

/** Lists every way to join up to `length` of the pieces. */
function joinsOf(pieces: readonly string[], length: number): readonly string[] {
  if (length === 0) return [''];
  const shorter = joinsOf(pieces, length - 1);
  return [...new Set([...shorter, ...shorter.flatMap((text) => pieces.map((p) => text + p))])];
}

Deno.test('the prose around a block does not depend on the size of the chunks', () => {
  const block = '<a2ui>root = Text("a")</a2ui>';
  const read = (chunks: Iterable<string>) => {
    const stream = openA2uiStream();
    const parts = [...chunks].flatMap((chunk) => [...stream.feed(chunk)]).concat(stream.close());
    const textOf = (isBefore: boolean) => {
      const at = parts.findIndex(({ type }) => type === 'a2ui');
      const side = isBefore ? parts.slice(0, at) : parts.slice(at);
      return side.map((part) => part.type === 'text' ? part.text : '').join('');
    };
    return [textOf(true), textOf(false)];
  };
  const pieces = ['`', '``', '```', '\n', 'a'];
  for (const prose of joinsOf(pieces, 5)) {
    for (const response of [prose + block, `\`\`\`\n${block}${prose}`]) {
      assertEquals(read(response), read([response]), JSON.stringify(response));
    }
  }
  assertEquals(read(['``````\n```' + block + '\n```']), ['``````\n', '']);
});
