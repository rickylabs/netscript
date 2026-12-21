import { DbError } from '@netscript/database/contracts';
import { identifier } from '../domain/order.ts';
import type {
  ApprovedExtension,
  ExtensionInstall,
  ExtensionRequirement,
  MigrationReader,
  MigrationSpace,
} from '../ports/migration-store.ts';

function denied(): never {
  throw new DbError('db.policy.denied');
}

function validateVersion(value: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/.test(value)) denied();
  return value;
}

export function requirement(input: ExtensionRequirement): ExtensionRequirement {
  const { name, version, schema } = input;
  if (schema !== undefined) {
    identifier(schema);
    if (schema.startsWith('pg_') || schema === 'information_schema') denied();
  }
  return Object.freeze({
    name: identifier(name),
    version: version === undefined ? undefined : validateVersion(version),
    schema,
  });
}

export function approvals(
  entries: readonly ApprovedExtension[],
): ReadonlyMap<string, ApprovedExtension> {
  if (!Array.isArray(entries)) denied();
  const allowed = new Map<string, ApprovedExtension>();
  for (const entry of entries) {
    const req = requirement(entry);
    const { preProvisioned = false } = entry;
    if (typeof preProvisioned !== 'boolean' || allowed.has(req.name)) denied();
    allowed.set(req.name, Object.freeze({ ...req, preProvisioned }));
  }
  return allowed;
}

function agree(a?: string, b?: string) {
  if (a !== undefined && b !== undefined && a !== b) denied();
  return a ?? b;
}

function combine(a: ExtensionRequirement, b: ExtensionRequirement) {
  return Object.freeze({
    name: a.name,
    version: agree(a.version, b.version),
    schema: agree(a.schema, b.schema),
  });
}

interface Extensions {
  readonly baseline: readonly unknown[];
  readonly install: readonly ExtensionInstall[];
}

export async function preflight(
  spaces: readonly MigrationSpace[],
  allowed: ReadonlyMap<string, ApprovedExtension>,
  reader: MigrationReader,
): Promise<Extensions> {
  const requested = new Map<string, ExtensionRequirement>();
  for (const space of spaces) {
    for (const ext of space.extensions) {
      const approval = allowed.get(ext.name);
      if (!approval) denied();
      requested.set(ext.name, combine(ext, requested.get(ext.name) ?? approval));
    }
  }
  const install: ExtensionInstall[] = [];
  const baseline: unknown[] = [];
  for (const name of [...requested.keys()].sort()) {
    const req = requested.get(name)!;
    const approval = allowed.get(name)!;
    const state = await reader.extension(req);
    if (!state) denied();
    const { schema, version, installed, permitted } = state;
    if (
      permitted !== true || typeof installed !== 'boolean' ||
      (!installed && approval.preProvisioned)
    ) denied();
    const resolved = requirement({ name, schema, version });
    if (!resolved.version || !resolved.schema) denied();
    combine(req, resolved);
    if (!installed) install.push(Object.freeze({ name, schema, version }));
    baseline.push([
      name,
      approval.schema,
      approval.version,
      approval.preProvisioned,
      req.schema,
      req.version,
      schema,
      version,
      installed,
    ]);
  }
  return { install, baseline };
}
