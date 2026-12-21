import { routeMeta } from '@netscript/contracts';
import { assert, assertEquals, assertThrows } from 'jsr:@std/assert@^1';
import { implement } from '@orpc/server';
import { OpenAPIGenerator } from '@orpc/openapi';
import { OpenAPIHandler } from '@orpc/openapi/fetch';
import {
  baseContract,
  type ContractSchemaInput,
  type ContractSchemaOutput,
  OffsetPaginationQuerySchema,
} from '../mod.ts';
import Type, { type Static } from 'typebox';
import {
  createTypeBoxOpenApiConverter,
  typeboxObjectSchema,
  typeboxSchema,
  TypeBoxValidationError,
} from '../typebox.ts';

Deno.test('root @netscript/contracts Zod 4 default schemas remain intact alongside opt-in typebox subpath', () => {
  const parsed = OffsetPaginationQuerySchema.parse({ limit: '15', offset: '5' });
  assertEquals(parsed, { limit: 15, offset: 5 });
});

Deno.test('typeboxSchema wraps Compile() into StandardSchemaV1 with structured diagnostics', async () => {
  const OrderItem = Type.Object({
    sku: Type.String({ minLength: 2 }),
    qty: Type.Integer({ minimum: 1 }),
  });
  const rawOrderSchema = Type.Object({
    orderId: Type.String(),
    items: Type.Array(OrderItem, { minItems: 1 }),
  });
  const OrderInput = typeboxObjectSchema(rawOrderSchema);

  // Compile-time input/output inference parity with ContractSchema markers & Static<T>.
  type InferredInput = ContractSchemaInput<typeof OrderInput>;
  type InferredOutput = ContractSchemaOutput<typeof OrderInput>;
  type RawStatic = Static<typeof rawOrderSchema>;

  const validSample: InferredInput & RawStatic = {
    orderId: 'ord-100',
    items: [{ sku: 'SKU-1', qty: 3 }],
  };
  const parsed: InferredOutput = OrderInput.parse(validSample);
  assertEquals(parsed, validSample);
  assert('orderId' in OrderInput.shape);
  assertEquals(Object.keys(OrderInput).includes('_input'), false);

  const safeOk = OrderInput.safeParse(validSample);
  assertEquals(safeOk, { success: true, data: validSample });

  const invalidPayload = {
    orderId: 'ord-101',
    items: [
      { sku: 'OK-1', qty: 2 },
      { sku: 'X', qty: 0 },
    ],
  };

  const safeFail = OrderInput.safeParse(invalidPayload);
  assertEquals(safeFail.success, false);
  if (!safeFail.success) {
    assert(safeFail.error instanceof TypeBoxValidationError);
    assert(safeFail.error.issues.length >= 2);
    assertEquals(safeFail.error.issues[0].instancePath, '/items/1/sku');
    assertEquals(safeFail.error.issues[0].path, ['items', 1, 'sku']);
    assertEquals(safeFail.error.issues[1].instancePath, '/items/1/qty');
    assertEquals(safeFail.error.issues[1].path, ['items', 1, 'qty']);
  }

  assertThrows(
    () => OrderInput.parse(invalidPayload),
    TypeBoxValidationError,
  );

  const stdResult = await OrderInput['~standard'].validate(invalidPayload);
  assert('issues' in stdResult && stdResult.issues !== undefined);
  assertEquals(OrderInput['~standard'].vendor, 'typebox');
  assertEquals(stdResult.issues![0].path, ['items', 1, 'sku']);
});

Deno.test('typeboxSchema supports oRPC contracts, OpenAPIHandler execution, TypeScript inference, and OpenAPIGenerator', async () => {
  const BatchEvent = Type.Object({
    id: Type.String({ minLength: 1 }),
    timestamp: Type.Integer({ minimum: 0 }),
    payload: Type.String(),
  });
  const IngestInput = typeboxSchema(
    Type.Object({
      stream: Type.String({ minLength: 1 }),
      events: Type.Array(BatchEvent, { minItems: 1 }),
    }),
  );
  const IngestOutput = typeboxSchema(
    Type.Object({
      stream: Type.String(),
      accepted: Type.Integer({ minimum: 0 }),
    }),
  );

  const ingestContract = baseContract
    .meta(routeMeta({ method: 'POST', path: '/ingest/batch' }))
    .input(IngestInput)
    .output(IngestOutput);

  const impl = implement(ingestContract).handler(({ input }) => ({
    stream: input.stream,
    accepted: input.events.length,
  }));

  const handler = new OpenAPIHandler({ ingest: impl });
  const validRes = await handler.handle(
    new Request('http://localhost/ingest/batch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        stream: 'telemetry',
        events: [{ id: 'ev-1', timestamp: 1700000000, payload: 'ok' }],
      }),
    }),
  );
  assertEquals(validRes.matched, true);
  assertEquals(validRes.response?.status, 200);
  assertEquals(await validRes.response?.json(), { stream: 'telemetry', accepted: 1 });

  const invalidRes = await handler.handle(
    new Request('http://localhost/ingest/batch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        stream: '',
        events: [{ id: 'ev-1', timestamp: -5, payload: 'bad' }],
      }),
    }),
  );
  assertEquals(invalidRes.matched, true);
  assertEquals(invalidRes.response?.status, 400);

  const generator = new OpenAPIGenerator({
    converters: [createTypeBoxOpenApiConverter()],
  });
  const spec = await generator.generate(
    { ingest: ingestContract },
    { base: { info: { title: 'TypeBox Opt-In Spec', version: '1.0.0' } } },
  );
  const postOp = spec.paths?.['/ingest/batch']?.post;
  const media = postOp?.requestBody && 'content' in postOp.requestBody
    ? postOp.requestBody.content['application/json']
    : undefined;
  const reqSchema = media && 'schema' in media ? media.schema : undefined;
  assert(reqSchema && typeof reqSchema === 'object');
  assertEquals('properties' in reqSchema, true);
  assertEquals(IngestInput.toJSONSchema().type, 'object');
  assertEquals(
    IngestInput['~standard'].jsonSchema.input({ target: 'draft-2020-12' }).type,
    'object',
  );
});

Deno.test('typeboxSchema validates 100 KB+ batch ingestion payloads cleanly and locates nested faults', async () => {
  const RecordSchema = Type.Object({
    id: Type.String(),
    sequence: Type.Integer({ minimum: 0 }),
    tags: Type.Array(Type.String()),
    metrics: Type.Object({
      latencyUs: Type.Number({ minimum: 0 }),
      bytes: Type.Integer({ minimum: 0 }),
    }),
    blob: Type.String(),
  });
  const BatchSchema = typeboxSchema(
    Type.Object({
      batchId: Type.String(),
      records: Type.Array(RecordSchema, { minItems: 1 }),
    }),
  );

  const records = Array.from({ length: 1200 }, (_, i) => ({
    id: `rec-${i}`,
    sequence: i,
    tags: ['prod', 'ingest'],
    metrics: { latencyUs: 12.5 + (i % 10), bytes: 128 },
    blob: 'x'.repeat(64),
  }));
  const largePayload = { batchId: 'batch-100kb', records };
  const serializedBytes = new TextEncoder().encode(JSON.stringify(largePayload)).byteLength;
  assert(serializedBytes > 100 * 1024, `expected >100 KB payload, got ${serializedBytes}`);

  const parsed = BatchSchema.parse(largePayload);
  assertEquals(parsed.records.length, 1200);
  const stdValid = await BatchSchema['~standard'].validate(largePayload);
  assertEquals('value' in stdValid && stdValid.value.records.length === 1200, true);

  const broken = structuredClone(largePayload);
  broken.records[1111].metrics.latencyUs = -1;
  const stdInvalid = await BatchSchema['~standard'].validate(broken);
  assert('issues' in stdInvalid && stdInvalid.issues !== undefined);
  assertEquals(stdInvalid.issues![0].path, ['records', 1111, 'metrics', 'latencyUs']);
});

Deno.test('typeboxSchema and typeboxObjectSchema handle Type.Refine, Type.Codec, and enumerable ~* metadata without DataCloneError', () => {
  const PositiveScore = Type.Refine(
    Type.Number(),
    (value) => value > 0,
    () => 'must be positive',
  );
  const StringifiedNumber = Type.Codec(Type.String())
    .Decode((raw) => Number(raw))
    .Encode((num) => String(num));

  const RefinedSchema = typeboxSchema(PositiveScore);
  assertEquals(RefinedSchema.parse(5), 5);
  assertEquals(RefinedSchema.safeParse(0).success, false);
  assertEquals(RefinedSchema.toJSONSchema(), { type: 'number' });

  const CodecObject = Type.Object({
    score: PositiveScore,
    count: StringifiedNumber,
  });
  const CompiledObject = typeboxObjectSchema(CodecObject);
  assertEquals(CompiledObject.parse({ score: 10, count: '42' }), { score: 10, count: '42' });
  assertEquals(CompiledObject.safeParse({ score: -1, count: '42' }).success, false);

  // Ensure schemas with enumerable '~refine' / '~codec' callbacks don't throw DataCloneError and strip '~*' keys.
  const enumerableScore = Type.Refine(
    Type.Number(),
    (value) => value > 0,
    () => 'must be positive',
  );
  Object.defineProperty(enumerableScore, '~refine', {
    value: enumerableScore['~refine'],
    enumerable: true,
    configurable: true,
  });
  const enumerableCodec = Type.Codec(Type.String())
    .Decode((raw) => Number(raw))
    .Encode((num) => String(num));
  Object.defineProperty(enumerableCodec, '~codec', {
    value: enumerableCodec['~codec'],
    enumerable: true,
    configurable: true,
  });
  const SpreadWithEnumerableCallbacks = Type.Object({
    score: enumerableScore,
    count: enumerableCodec,
  });
  Object.defineProperty(SpreadWithEnumerableCallbacks, '~refine', {
    value: [{ check: () => true, error: () => 'ok' }],
    enumerable: true,
    configurable: true,
  });
  const SafeWrapped = typeboxObjectSchema(SpreadWithEnumerableCallbacks);
  const exported = SafeWrapped.toJSONSchema();
  assertEquals('~refine' in exported, false);
  const propsObj = exported.properties;
  assert(typeof propsObj === 'object' && propsObj !== null);
  const propsMap = new Map<string, unknown>(Object.entries(propsObj));
  const scoreSchema = propsMap.get('score');
  const countSchema = propsMap.get('count');
  assert(typeof scoreSchema === 'object' && scoreSchema !== null);
  assert(typeof countSchema === 'object' && countSchema !== null);
  assertEquals('~refine' in scoreSchema, false);
  assertEquals('~codec' in countSchema, false);
  assertEquals(
    '~refine' in SafeWrapped['~standard'].jsonSchema.input({ target: 'draft-2020-12' }),
    false,
  );
});

Deno.test('typeboxSchema normalizes tuples for Draft 2020-12/OpenAPI 3.1 while retaining Draft-07 target', async () => {
  const Pair = typeboxSchema(Type.Tuple([Type.String(), Type.Number()]));
  const json2020 = Pair.toJSONSchema();
  assertEquals(json2020, {
    type: 'array',
    prefixItems: [{ type: 'string' }, { type: 'number' }],
    items: false,
    minItems: 2,
  });
  assertEquals('additionalItems' in json2020, false);

  const std2020 = Pair['~standard'].jsonSchema.input({ target: 'draft-2020-12' });
  assertEquals(std2020, json2020);

  const stdDraft07 = Pair['~standard'].jsonSchema.input({ target: 'draft-07' });
  assertEquals(stdDraft07, {
    type: 'array',
    items: [{ type: 'string' }, { type: 'number' }],
    additionalItems: false,
    minItems: 2,
  });
  assertEquals('prefixItems' in stdDraft07, false);

  const EmptyTuple = typeboxSchema(Type.Tuple([]));
  const emptyJson = EmptyTuple.toJSONSchema();
  assertEquals(emptyJson, {
    type: 'array',
    items: false,
    minItems: 0,
    maxItems: 0,
  });
  assertEquals('prefixItems' in emptyJson, false);
  assertEquals('additionalItems' in emptyJson, false);

  const emptyDraft07In = EmptyTuple['~standard'].jsonSchema.input({ target: 'draft-07' });
  const emptyDraft07Out = EmptyTuple['~standard'].jsonSchema.output({ target: 'draft-07' });
  for (const draft07Empty of [emptyDraft07In, emptyDraft07Out]) {
    assertEquals(draft07Empty, {
      type: 'array',
      items: false,
      minItems: 0,
      maxItems: 0,
    });
    assertEquals('prefixItems' in draft07Empty, false);
    assertEquals('additionalItems' in draft07Empty, false);
  }

  const converter = createTypeBoxOpenApiConverter();
  const [converted] = converter.convert(Pair, 'input');
  assertEquals('prefixItems' in converted, true);
  assertEquals('additionalItems' in converted, false);

  const route = baseContract
    .meta(routeMeta({ method: 'POST', path: '/pair' }))
    .input(Pair)
    .output(Pair);
  const generator = new OpenAPIGenerator({ converters: [converter] });
  const spec = await generator.generate({ route }, {
    base: { info: { title: 'Tuple Spec', version: '1.0.0' } },
  });
  const op = spec.paths?.['/pair']?.post;
  const media = op?.requestBody && 'content' in op.requestBody
    ? op.requestBody.content['application/json']
    : undefined;
  const reqSchema = media && 'schema' in media ? media.schema : undefined;
  assert(reqSchema && typeof reqSchema === 'object');
  assertEquals('prefixItems' in reqSchema, true);
  assertEquals('additionalItems' in reqSchema, false);
});

Deno.test('typeboxSchema preserves ~* user property keys and __proto__ own properties while stripping keyword ~* internals', () => {
  const innerString = Type.Refine(Type.String(), (v) => v.length > 0, () => 'non-empty');
  Object.defineProperty(innerString, '~refine', {
    value: innerString['~refine'],
    enumerable: true,
    configurable: true,
  });
  const protoKey = '__proto__';
  const SpecialObj = typeboxObjectSchema(
    Type.Object(
      {
        '~id': innerString,
        [protoKey]: Type.String(),
        literal: Type.Object(
          { label: Type.String() },
          { default: { '~raw': true } },
        ),
      },
      { additionalProperties: false },
    ),
  );

  const valid = { '~id': 'abc', ['__proto__']: 'val', literal: { label: 'ok' } };
  assertEquals(SpecialObj.safeParse(valid).success, true);

  const exported = SpecialObj.toJSONSchema();
  assertEquals(exported.required, ['~id', '__proto__', 'literal']);
  const props = exported.properties as Record<string, unknown>;
  assertEquals(Object.hasOwn(props, '~id'), true);
  assertEquals(props['~id'], { type: 'string' });
  assertEquals(Object.hasOwn(props, '__proto__'), true);
  assertEquals(Object.getOwnPropertyDescriptor(props, '__proto__')?.value, { type: 'string' });
  assertEquals(Object.getPrototypeOf(props), Object.prototype);
  assertEquals(props.literal, {
    type: 'object',
    required: ['label'],
    properties: { label: { type: 'string' } },
    default: { '~raw': true },
  });
});

Deno.test('typeboxSchema preserves empty-string "/" path and numeric-string object keys vs array indices in error diagnostics', async () => {
  const EmptyKeySchema = typeboxSchema(Type.Object({ '': Type.Number() }));
  const emptyFail = EmptyKeySchema.safeParse({ '': 'bad' });
  assertEquals(emptyFail.success, false);
  if (!emptyFail.success) {
    assert(emptyFail.error instanceof TypeBoxValidationError);
    assertEquals(emptyFail.error.issues[0].instancePath, '/');
    assertEquals(emptyFail.error.issues[0].path, ['']);
  }
  const stdEmpty = await EmptyKeySchema['~standard'].validate({ '': 'bad' });
  assert('issues' in stdEmpty && stdEmpty.issues !== undefined);
  assertEquals(stdEmpty.issues![0].path, ['']);

  const RecordSchema = typeboxSchema(Type.Record(Type.String(), Type.Number()));
  const bigKey = '9007199254740993';
  const recordPayload = { [bigKey]: 'bad', '0': 'bad' };
  const recordFail = RecordSchema.safeParse(recordPayload);
  assertEquals(recordFail.success, false);
  if (!recordFail.success) {
    assert(recordFail.error instanceof TypeBoxValidationError);
    const paths = recordFail.error.issues.map((issue) => issue.path);
    assertEquals(paths.some((p) => p?.length === 1 && p[0] === bigKey), true);
    assertEquals(paths.some((p) => p?.length === 1 && p[0] === '0'), true);
  }
  const stdRecord = await RecordSchema['~standard'].validate(recordPayload);
  assert('issues' in stdRecord && stdRecord.issues !== undefined);
  assertEquals(
    stdRecord.issues!.some((issue) => issue.path?.length === 1 && issue.path[0] === bigKey),
    true,
  );
  assertEquals(
    stdRecord.issues!.some((issue) => issue.path?.length === 1 && issue.path[0] === '0'),
    true,
  );

  const MixedSchema = typeboxSchema(
    Type.Object({ items: Type.Array(Type.Object({ id: Type.String() })) }),
  );
  const mixedFail = MixedSchema.safeParse({ items: [{ id: 123 }] });
  assertEquals(mixedFail.success, false);
  if (!mixedFail.success) {
    assert(mixedFail.error instanceof TypeBoxValidationError);
    assertEquals(mixedFail.error.issues[0].path, ['items', 0, 'id']);
  }
});
