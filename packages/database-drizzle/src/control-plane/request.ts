import { z } from 'zod';
import type { KitRequest } from '../ports/kit-runner.ts';
import { identifier } from '../domain/order.ts';
import { checkedFiles } from './files.ts';

const physical = z.string().regex(/^[a-z][a-z0-9_]{0,62}$/);
const object = z.tuple([physical, physical]);
const member = z.tuple([physical, physical, physical]);
const group = z.enum(['table', 'view', 'enum', 'sequence']);
const detail = z.enum([
  'column',
  'index',
  'policy',
  'unique',
  'check',
  'primary_key',
  'foreign key',
  'default',
]);
const rename = z.literal('rename');
const create = z.literal('create');
const hints = z.array(z.union([
  z.strictObject({ type: rename, kind: group, from: object, to: object }),
  z.strictObject({ type: create, kind: group, entity: object }),
  z.strictObject({ type: rename, kind: detail, from: member, to: member }),
  z.strictObject({ type: create, kind: detail, entity: member }),
])).default([]);
const space = physical;
const schema = z.string().min(1).refine((s) => s.isWellFormed() && !s.includes('\0'));
const migrations = z.unknown().transform(checkedFiles);
const live = z.literal(true);
const url = z.string().refine((value) => {
  const parsed = URL.parse(value);
  return !!parsed && ['postgres:', 'postgresql:'].includes(parsed.protocol) && !!parsed.hostname &&
    !/[\s\0]/.test(value);
});
const operations = z.discriminatedUnion('operation', [
  z.strictObject({ operation: z.literal(['check', 'up']), space, migrations }),
  z.strictObject({ operation: z.literal('exportSql'), space, schema }),
  z.strictObject({
    operation: z.literal('generate'),
    space,
    schema,
    migrations,
    name: physical,
    fixConflicts: z.boolean().default(false),
    hints,
  }),
  z.strictObject({ operation: z.literal('pull'), space, live, url }),
  z.strictObject({ operation: z.literal('push'), space, live, url, schema }),
]);

export function snapshotRequest(input: KitRequest): KitRequest {
  const request = operations.parse(structuredClone(input));
  const name = identifier(request.space);
  if (
    name.startsWith('pg_') || name === 'information_schema' ||
    (request.operation === 'push' && name === 'public')
  ) throw new TypeError('Invalid schema.');
  if ('hints' in request) {
    const targets = new Set<string>();
    const origins = new Set<string>();
    for (const hint of request.hints) {
      const target = hint.type === 'rename' ? hint.to : hint.entity;
      const dest = JSON.stringify([hint.kind, target]);
      if (target[0] !== name || targets.has(dest)) throw new TypeError('Invalid decision target.');
      targets.add(dest);
      if (hint.type === 'rename') {
        const key = JSON.stringify([hint.kind, hint.from]);
        if (hint.from[0] !== name || origins.has(key) || key === dest) {
          throw new TypeError('Invalid rename source.');
        }
        origins.add(key);
      }
    }
  }
  return request;
}
