/**
 * @module kernel/adapters/database/drizzle/adopt-reconciler
 *
 * Preflight and adoption of the plugin tables for `netscript db adopt` (0.0.x Prisma -> Drizzle
 * PostgreSQL 18). Each migration of a space runs in its own transaction.
 */

import { normalizePostgresConnectionString } from '@netscript/database/connection-strings/postgres';
import { createPostgresMigrationStore } from '@netscript/database-drizzle-postgres/migrations';
import {
  type AdoptExecutionResult,
  AdoptPlanChangedError,
  type AdoptPreflightReport,
} from '../../../application/database/adopt-prisma-database.ts';
import { readEventTriggers } from '../adoption/catalog/catalog-dependencies.ts';
import {
  type CatalogDatabase,
  changeSchema,
  inspectCatalog,
  ShadowStatementError,
} from '../adoption/catalog/shadow-schema.ts';
import { type AdoptFindings, type PlannedSpace, planSpace } from './adopt-space-plan.ts';
import { PLUGIN_ADOPT_CATALOG, type PluginAdoptSpaceSpec } from './plugin-adopt-catalog.ts';

const LOCK_NOTICE =
  'PostgreSQL ALTER COLUMN TYPE conversions (timestamp(3) -> timestamptz(3), uuid -> varchar(191)) ' +
  'rewrite affected plugin tables under an ACCESS EXCLUSIVE lock. Review planned SQL before confirming.';

interface AdoptPlan {
  readonly report: AdoptPreflightReport;
  readonly spaces: readonly PlannedSpace[];
}

/** PostgreSQL schema that Prisma reads from the database URL, when it is not `public`. */
function otherSchemaOf(ownerUrl: string): string | undefined {
  const schema = URL.parse(ownerUrl)?.searchParams.get('schema');
  return schema && schema !== 'public' ? schema : undefined;
}

async function planSpaces(
  database: CatalogDatabase,
  catalog: readonly PluginAdoptSpaceSpec[],
): Promise<AdoptPlan> {
  const findings: AdoptFindings = {
    unknownColumns: [],
    incompatibleColumns: [],
    checkViolations: [],
    duplicateTables: [],
    blockers: [],
  };
  const otherSchema = otherSchemaOf(database.ownerUrl);
  if (otherSchema !== undefined) {
    findings.blockers.push({
      message: `The database URL names the PostgreSQL schema "${otherSchema}". ` +
        'Only tables in the schema "public" can be adopted.',
    });
  }
  const { eventTriggers, spaces } = await inspectCatalog(database, async (inspector) => {
    const eventTriggers = await readEventTriggers(inspector.query);
    const inPublic = await inspector.read('public');
    const spaces: PlannedSpace[] = [];
    for (const spec of catalog) {
      try {
        spaces.push(await planSpace(inspector, spec, inPublic, findings));
      } catch (error) {
        if (!(error instanceof ShadowStatementError)) throw error;
        findings.blockers.push({ space: spec.spaceId, message: error.message });
      }
    }
    return { eventTriggers, spaces };
  });
  return {
    spaces,
    report: {
      ok: Object.values(findings).every((found) => found.length === 0),
      target: database.target,
      spaces: spaces.map(({ plan }) => plan),
      ...findings,
      eventTriggers,
      lockNotice: LOCK_NOTICE,
    },
  };
}

/**
 * Plan the adoption of the first-party plugin spaces without a change of the database.
 *
 * @param options Target name and URL of the database owner.
 * @param catalog Tables and migrations of the plugins.
 */
export async function preflightAdoptDatabase(
  options: CatalogDatabase,
  catalog: readonly PluginAdoptSpaceSpec[] = PLUGIN_ADOPT_CATALOG,
): Promise<AdoptPreflightReport> {
  return (await planSpaces(options, catalog)).report;
}

/**
 * Adopt the spaces under the migration lock of the target.
 *
 * The plan is made again inside the lock, and only the confirmed one runs.
 *
 * @param options Target name, URL of the database owner, and the confirmed plan.
 * @param catalog Tables and migrations of the plugins.
 * @throws AdoptPlanChangedError when the database changed after the plan was made.
 */
export async function executeAdoptSpaces(
  options: CatalogDatabase & { readonly preflight: AdoptPreflightReport },
  catalog: readonly PluginAdoptSpaceSpec[] = PLUGIN_ADOPT_CATALOG,
): Promise<AdoptExecutionResult> {
  const { target, ownerUrl, preflight } = options;
  const adoptedSpaces: string[] = [];
  const skippedSpaces: string[] = [];

  await using store = createPostgresMigrationStore({
    target,
    connection: normalizePostgresConnectionString(ownerUrl),
  });
  await store.withLock(async (session) => {
    const { report, spaces } = await planSpaces(options, catalog);
    if (!report.ok || JSON.stringify(report) !== JSON.stringify(preflight)) {
      throw new AdoptPlanChangedError('The database');
    }
    for (const { plan: { spaceId, status }, repairs, steps } of spaces) {
      if (status === 'already_adopted') skippedSpaces.push(spaceId);
      if (status !== 'ready') continue;
      if (repairs.length > 0) await changeSchema(options, spaceId, repairs);
      for (const step of steps) await session.commit({ namespace: spaceId, ...step });
      adoptedSpaces.push(spaceId);
    }
  });

  return { target, adoptedSpaces, skippedSpaces };
}
