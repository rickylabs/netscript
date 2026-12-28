import { z } from 'zod';
import type { SpaceDialect } from '../domain/space.ts';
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
const dialect = z.enum(['postgres', 'mysql', 'mssql', 'sqlite', 'turso']).optional();
const schema = z.string().min(1).refine((s) => s.isWellFormed() && !s.includes('\0'));
const migrations = z.unknown().transform(checkedFiles);
const live = z.literal(true);
const rawUrl = z.string().min(1).refine((v) => v.isWellFormed() && !/[\r\n\0]/.test(v));
const authToken = z.string().min(1).refine((v) => v.isWellFormed() && !/[\r\n\0]/.test(v))
  .optional();
const operations = z.discriminatedUnion('operation', [
  z.strictObject({ operation: z.literal(['check', 'up']), space, dialect, migrations }),
  z.strictObject({ operation: z.literal('exportSql'), space, dialect, schema }),
  z.strictObject({
    operation: z.literal('generate'),
    space,
    dialect,
    schema,
    migrations,
    recorded: z.array(z.string()).optional(),
    name: physical,
    fixConflicts: z.boolean().default(false),
    hints,
  }),
  z.strictObject({ operation: z.literal('pull'), space, dialect, live, url: rawUrl, authToken }),
  z.strictObject({
    operation: z.literal('push'),
    space,
    dialect,
    live,
    url: rawUrl,
    schema,
    authToken,
  }),
]);

function isPrefixedDialect(value: SpaceDialect): boolean {
  return value === 'mysql' || value === 'sqlite' || value === 'turso';
}

function validateLiveUrl(targetDialect: SpaceDialect, value: string): boolean {
  if (/[\r\n\0]/.test(value)) return false;
  switch (targetDialect) {
    case 'postgres': {
      const parsed = URL.parse(value);
      return !!parsed && ['postgres:', 'postgresql:'].includes(parsed.protocol) &&
        !!parsed.hostname && !/\s/.test(value);
    }
    case 'mysql': {
      const parsed = URL.parse(value);
      return !!parsed && ['mysql:', 'mysql2:'].includes(parsed.protocol) &&
        !!parsed.hostname && !/\s/.test(value);
    }
    case 'mssql': {
      const parsed = URL.parse(value);
      if (parsed && ['mssql:', 'sqlserver:'].includes(parsed.protocol)) {
        return !!parsed.hostname && !/\s/.test(value);
      }
      return /(?:^|;)\s*(?:server|data\s+source)\s*=\s*[^;\s]+/i.test(value);
    }
    case 'sqlite': {
      const parsed = URL.parse(value);
      if (parsed) {
        return parsed.protocol === 'file:' && value.length > 'file:'.length;
      }
      return value.trim().length > 0 && !/^[a-z][a-z0-9+.-]*:/i.test(value);
    }
    case 'turso': {
      const parsed = URL.parse(value);
      if (parsed) {
        if (parsed.protocol === 'file:') return value.length > 'file:'.length;
        return ['libsql:', 'https:', 'http:', 'wss:', 'ws:'].includes(parsed.protocol) &&
          !!parsed.hostname && !/\s/.test(value);
      }
      return value.trim().length > 0 && !/^[a-z][a-z0-9+.-]*:/i.test(value);
    }
  }
}

function ownedHintTuple(
  targetDialect: SpaceDialect,
  spaceName: string,
  tuple: readonly [string, string] | readonly [string, string, string],
): boolean {
  if (isPrefixedDialect(targetDialect)) {
    return tuple[0] === 'public' && tuple[1].startsWith(`${spaceName}__`);
  }
  return tuple[0] === spaceName;
}

export function snapshotRequest(input: KitRequest): KitRequest {
  const request = operations.parse(structuredClone(input));
  const targetDialect: SpaceDialect = request.dialect ?? 'postgres';
  const name = identifier(request.space);
  if (
    name.startsWith('pg_') || name === 'information_schema' ||
    (request.operation === 'push' &&
      (name === 'public' || (targetDialect === 'mssql' && name === 'dbo')))
  ) throw new TypeError('Invalid schema.');
  if (request.operation === 'pull' || request.operation === 'push') {
    if (!validateLiveUrl(targetDialect, request.url)) {
      throw new TypeError(`Invalid ${targetDialect} URL.`);
    }
    if (request.authToken !== undefined && targetDialect !== 'turso') {
      throw new TypeError('authToken is supported only on Turso Kit requests.');
    }
  }
  if ('hints' in request) {
    const targets = new Set<string>();
    const origins = new Set<string>();
    for (const hint of request.hints) {
      const target = hint.type === 'rename' ? hint.to : hint.entity;
      const dest = JSON.stringify([hint.kind, target]);
      if (!ownedHintTuple(targetDialect, name, target) || targets.has(dest)) {
        throw new TypeError('Invalid decision target.');
      }
      targets.add(dest);
      if (hint.type === 'rename') {
        const key = JSON.stringify([hint.kind, hint.from]);
        if (!ownedHintTuple(targetDialect, name, hint.from) || origins.has(key) || key === dest) {
          throw new TypeError('Invalid rename source.');
        }
        origins.add(key);
      }
    }
  }
  return request;
}
