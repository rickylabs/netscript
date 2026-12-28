import { assert, assertEquals, assertThrows } from '@std/assert';
import { DbError, type DbErrorCode, requireRow } from '../src/contracts/mod.ts';

Deno.test('browser entry and its type graph contain only local contracts', async () => {
  const manifest = JSON.parse(await Deno.readTextFile(new URL('../deno.json', import.meta.url)));
  const entry = new URL('../' + manifest.exports['./contracts'], import.meta.url);
  const root = new URL('../src/contracts/', import.meta.url);
  const result = await new Deno.Command(Deno.execPath(), {
    args: ['info', '--json', '--no-config', '--no-lock', entry.href],
  }).output();
  assertEquals(result.code, 0, new TextDecoder().decode(result.stderr));
  const graph = JSON.parse(new TextDecoder().decode(result.stdout));
  assertEquals(graph.roots, [entry.href]);
  assert(graph.modules.length >= 2);
  for (const mod of graph.modules) {
    assertEquals(mod.kind, 'esm');
    assert(!mod.error && mod.specifier.startsWith(root.href), mod.specifier);
    for (const edge of mod.dependencies ?? []) {
      for (const link of [edge.code, edge.type]) {
        if (link) assert(!link.error && link.specifier.startsWith(root.href), edge.specifier);
      }
    }
  }
});

Deno.test('requireRow returns the same first row and reports the missing resource', () => {
  const order = { id: 42 };
  assert(requireRow([order, { id: 43 }]) === order);
  assertEquals(requireRow([0]), 0);
  const error = assertThrows(() => requireRow([], { space: 'orders', entity: 'order' }), DbError);
  assertEquals([error.code, error.space, error.entity], ['db.query.not_found', 'orders', 'order']);
});

Deno.test('database transport errors have an exhaustive mapping and no driver details', () => {
  const expected: Record<DbErrorCode, [number, string]> = {
    'db.query.not_found': [404, 'NOT_FOUND'],
    'db.query.invalid_input': [400, 'BAD_REQUEST'],
    'db.query.failed': [500, 'INTERNAL_SERVER_ERROR'],
    'db.constraint.unique': [409, 'CONFLICT'],
    'db.constraint.foreign_key': [400, 'BAD_REQUEST'],
    'db.constraint.check': [400, 'BAD_REQUEST'],
    'db.tx.serialization_failure': [503, 'SERVICE_UNAVAILABLE'],
    'db.tx.deadlock_detected': [503, 'SERVICE_UNAVAILABLE'],
    'db.tx.context_mismatch': [500, 'INTERNAL_SERVER_ERROR'],
    'db.tx.unknown_commit_outcome': [500, 'INTERNAL_SERVER_ERROR'],
    'db.connection.unavailable': [503, 'SERVICE_UNAVAILABLE'],
    'db.connection.timeout': [504, 'GATEWAY_TIMEOUT'],
    'db.rls.denied': [403, 'FORBIDDEN'],
    'db.rls.snapshot_filtered': [403, 'FORBIDDEN'],
    'db.capability.unsupported': [500, 'INTERNAL_SERVER_ERROR'],
    'db.policy.denied': [403, 'FORBIDDEN'],
    'db.migration.stale_plan': [500, 'INTERNAL_SERVER_ERROR'],
    'db.migration.digest_mismatch': [500, 'INTERNAL_SERVER_ERROR'],
  };
  for (const code of Object.keys(expected) as DbErrorCode[]) {
    const detail = {
      space: 'orders',
      target: 'postgres://app:sentinel@db',
      entity: 'DETAIL: sentinel',
      cause: 'sentinel',
    };
    const error = new DbError(code, detail);
    assertEquals([error.status, error.rpcCode], expected[code]);
    assertEquals(error.retryable, [503, 504].includes(error.status));
    assertEquals(error.code, code);
    assertEquals(error.message, code);
    assert(error.nextAction.length > 0);
    assert(!JSON.stringify(error).includes('sentinel'));
    assertEquals(error.cause, undefined);
  }
  for (const invalid of ['__proto__', 'constructor', 'unknown']) {
    assertThrows(() => new DbError(invalid as DbErrorCode), TypeError);
  }
});

Deno.test('DbError validates optional sqlState and constraint and drops driver details', () => {
  const valid = new DbError('db.constraint.unique', {
    target: 'main',
    space: 'orders',
    sqlState: '23505',
    constraint: 'orders_email_key',
    table: 'orders',
    column: 'email',
    detail: 'Key (email)=(a@b) already exists.',
    hint: 'Choose another email.',
  } as Record<string, string>);
  assertEquals(valid.sqlState, '23505');
  assertEquals(valid.constraint, 'orders_email_key');
  assertEquals(Object.hasOwn(valid, 'table'), false);
  assertEquals(Object.hasOwn(valid, 'column'), false);
  assertEquals(Object.hasOwn(valid, 'detail'), false);
  assertEquals(Object.hasOwn(valid, 'hint'), false);

  const maxConstraint = 'c' + '_'.repeat(127);
  const boundary = new DbError('db.query.failed', {
    sqlState: 'P0001',
    constraint: maxConstraint,
  });
  assertEquals(boundary.sqlState, 'P0001');
  assertEquals(boundary.constraint, maxConstraint);

  for (const badState of ['', '2350', '235055', '2350a', '2350!', 'P00 1', 'DETAIL']) {
    const err = new DbError('db.query.failed', { sqlState: badState });
    assertEquals(err.sqlState, undefined, `sqlState=${badState}`);
  }
  for (
    const badConstraint of [
      '',
      '1starts_with_digit',
      'has space',
      'a; DROP TABLE x',
      'Key (email)=(a@b)',
      'a'.repeat(129),
      'bad\nname',
      '"quoted"',
    ]
  ) {
    const err = new DbError('db.constraint.check', { constraint: badConstraint });
    assertEquals(err.constraint, undefined, `constraint=${badConstraint}`);
  }
});
