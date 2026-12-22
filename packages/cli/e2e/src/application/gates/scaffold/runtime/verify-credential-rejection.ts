/**
 * #1726 runtime proof: a wrong PostgreSQL password is reported as an auth-classified
 * `Unhealthy` credential check while the listener stays Healthy, `aspire wait` times out with exit 17,
 * and neither password appears in generated helpers, health evidence or MCP list_resources.
 */

import {
  CREDENTIAL_FAULT_DEPENDENT_RESOURCE,
  CREDENTIAL_FAULT_PROBE_RESOURCE,
  CREDENTIAL_FAULT_STATE_FILE,
  type CredentialFaultState,
  postgresAuthHealthKey,
  TEST_ONLY_POSTGRES_AUTH_REJECTED_KEY,
} from './credential-fault-fixture.ts';
import { RESOURCE_TRANSITION_FAILURE_CEILING_MS } from './listener-unreachable-fixture.ts';
import { type ResourceUpdate, watchResourceUpdates } from './resource-state-stream.ts';
import {
  type ListenerHealthReport,
  readListenerHealthReport,
} from './verify-listener-readiness.ts';
import {
  assertConsumerConnectionStringsRedacted,
  assertDashboardApiHasNoSecrets,
  assertGeneratedHelpersHaveNoSecrets,
  assertHealthReportsHaveNoSecrets,
  assertMcpResourcesHaveNoSecrets,
  assertNoSecretBytes,
  assertProcessDatabaseConnection,
  readProcessEnvironmentByPid,
} from './credential-secret-surfaces.ts';
import {
  assertDashboardResourceDetailsMasked,
  assertPrismaStudioDatabaseRead,
  PRISMA_STUDIO_DEFAULT_URL,
} from './dashboard-resource-masking.ts';

export { assertNoSecretBytes } from './credential-secret-surfaces.ts';

const DEFAULT_POSTGRES_RESOURCE = 'postgres';
/** Aspire 17.0.0 WaitTimeout: an Unhealthy resource remains Running, not Failed (exit 18). */
export const ASPIRE_WAIT_TIMEOUT_EXIT_CODE = 17;
/** Bounded `aspire wait` budget; the probe can never become Healthy, so this is the whole wait. */
const BOUNDED_WAIT_SECONDS = 10;
/** Test-failure ceiling for the bounded wait command itself, not an Aspire schedule. */
const BOUNDED_WAIT_CEILING_MS = (BOUNDED_WAIT_SECONDS + 30) * 1_000;
const AUTH_REJECTED_DESCRIPTION =
  /^postgres credential check failed: auth 28P01 \(invalid_password\) at \S+:\d+ after \d+ ms$/u;

/** Health evidence selected from one settled `aspire describe` snapshot. */
export interface CredentialRejectionEvidence {
  readonly rejected: ListenerHealthReport;
  readonly listener: ListenerHealthReport;
  readonly accepted: ListenerHealthReport;
}

/** Outcome of the bounded `aspire wait` against the probe. */
export interface BoundedWaitResult {
  readonly code: number;
  readonly durationMs: number;
  readonly output: string;
}

/** Parameterization options for verifying #1726 credential rejection & #2259 secret masking. */
export interface VerifyCredentialRejectionOptions {
  /** Database config key / Aspire resource name (defaults to `'postgres'`). */
  readonly target?: string;
  /** Whether consumer services connect via scoped `netscript_tenant_runtime` credentials. */
  readonly roleScoped?: boolean;
  /** Whether legacy `prisma-studio` is present in the scaffold (defaults to `true`). */
  readonly hasPrismaStudio?: boolean;
}

/**
 * Require the wrong-credential report to be auth-classified, the real listener and credential
 * checks to stay Healthy, and the complete raw `aspire describe` snapshot to carry no credential
 * bytes.
 */
export function assertCredentialRejectionEvidence(
  rawSnapshot: string,
  secrets: readonly string[],
  target: string = DEFAULT_POSTGRES_RESOURCE,
): CredentialRejectionEvidence {
  assertNoSecretBytes('aspire describe', rawSnapshot, secrets);
  const topology: unknown = JSON.parse(rawSnapshot);
  assertHealthReportsHaveNoSecrets(topology, secrets);
  const rejected = readListenerHealthReport(
    topology,
    CREDENTIAL_FAULT_PROBE_RESOURCE,
    TEST_ONLY_POSTGRES_AUTH_REJECTED_KEY,
  );
  if (rejected.status !== 'Unhealthy') {
    throw new Error(`wrong-credential check is ${rejected.status}, expected Unhealthy`);
  }
  if (!AUTH_REJECTED_DESCRIPTION.test(rejected.description ?? '')) {
    throw new Error(
      `wrong-credential check is not auth-classified: ${JSON.stringify(rejected.description)}`,
    );
  }
  const reportedClass = isRecord(rejected.data) ? rejected.data.class : undefined;
  if (reportedClass !== undefined && reportedClass !== 'auth') {
    throw new Error(`wrong-credential check data.class is ${JSON.stringify(reportedClass)}`);
  }
  const listener = readListenerHealthReport(topology, target, `${target}_listener`);
  const accepted = readListenerHealthReport(topology, target, postgresAuthHealthKey(target));
  for (const report of [listener, accepted]) {
    if (report.status !== 'Healthy') {
      throw new Error(
        `${report.resourceName} ${report.healthCheckKey} is ${report.status}; the fixture must ` +
          'leave the real server reachable and its real credential accepted',
      );
    }
  }
  return { rejected, listener, accepted };
}

/** Require the coordinator-approved wait timeout, bounded, without leaking diagnostics. */
export function assertBoundedWaitRejected(
  result: BoundedWaitResult,
  secrets: readonly string[],
): void {
  assertNoSecretBytes('aspire wait', result.output, secrets);
  if (result.code !== ASPIRE_WAIT_TIMEOUT_EXIT_CODE) {
    throw new Error(
      `aspire wait ${CREDENTIAL_FAULT_PROBE_RESOURCE} exited ${result.code}, expected ` +
        `${ASPIRE_WAIT_TIMEOUT_EXIT_CODE}`,
    );
  }
  if (result.durationMs > BOUNDED_WAIT_CEILING_MS) {
    throw new Error(
      `aspire wait took ${result.durationMs}ms for a ${BOUNDED_WAIT_SECONDS}s budget`,
    );
  }
}

/** Reject even transient Healthy updates and any credential bytes anywhere in the resource update. */
export function assertCredentialResourceNotHealthy(
  update: ResourceUpdate,
  secrets: readonly string[],
): void {
  assertNoSecretBytes('aspire describe stream', JSON.stringify(update.resource), secrets);
  assertHealthReportsHaveNoSecrets(update.resource, secrets);
  if (healthStatusOf(update) === 'healthy') {
    throw new Error('wrong-credential probe or dependant reported Healthy during observation');
  }
}

/** Observe rejection and keep both resource followers open through the bounded healthy wait. */
export async function verifyCredentialRejection(
  appHost: string,
  projectRoot: string,
  options: VerifyCredentialRejectionOptions = {},
): Promise<void> {
  const target = options.target ?? DEFAULT_POSTGRES_RESOURCE;
  const roleScoped = options.roleScoped === true;
  const hasPrismaStudio = options.hasPrismaStudio ?? !roleScoped;
  const { allSecrets: secrets, ownerPassword, runtimePassword } = await readFixtureSecrets(
    projectRoot,
    target,
    roleScoped,
  );
  let observationFailure: unknown;
  const observedUpdates: Record<string, number> = {};
  const observe = (name: string) => (update: ResourceUpdate): void => {
    observedUpdates[name] = (observedUpdates[name] ?? 0) + 1;
    try {
      assertCredentialResourceNotHealthy(update, secrets);
    } catch (error) {
      observationFailure ??= error;
    }
  };
  const subscriptions = [];
  let evidence: CredentialRejectionEvidence;
  let rawSnapshot = '';
  let wait: BoundedWaitResult;
  try {
    const probe = await watchResourceUpdates(
      appHost,
      CREDENTIAL_FAULT_PROBE_RESOURCE,
      undefined,
      observe(CREDENTIAL_FAULT_PROBE_RESOURCE),
    );
    subscriptions.push(probe);
    const dependent = await watchResourceUpdates(
      appHost,
      CREDENTIAL_FAULT_DEPENDENT_RESOURCE,
      undefined,
      observe(CREDENTIAL_FAULT_DEPENDENT_RESOURCE),
    );
    subscriptions.push(dependent);
    await probe.waitFor(
      (update) => healthStatusOf(update) === 'unhealthy',
      RESOURCE_TRANSITION_FAILURE_CEILING_MS,
    );
    // Prove the blocked dependant exists; an empty stream cannot satisfy the observation.
    await dependent.waitFor(() => true, RESOURCE_TRANSITION_FAILURE_CEILING_MS);
    ({ evidence } = await describeRejectionEvidence(appHost, secrets, target));
    await assertGeneratedHelpersHaveNoSecrets(projectRoot, secrets);
    await assertMcpResourcesHaveNoSecrets(projectRoot, appHost, secrets, target);
    wait = await runAspire([
      'wait',
      CREDENTIAL_FAULT_PROBE_RESOURCE,
      '--status',
      'healthy',
      '--timeout',
      String(BOUNDED_WAIT_SECONDS),
      '--apphost',
      appHost,
    ], BOUNDED_WAIT_CEILING_MS);
    assertBoundedWaitRejected(wait, secrets);
    // Recheck classification and correct-password readiness after the complete wait.
    ({ evidence, rawSnapshot } = await describeRejectionEvidence(appHost, secrets, target));
  } finally {
    await Promise.all(subscriptions.map((subscription) => subscription.close(true)));
  }
  if (observationFailure) throw observationFailure;

  // #2259 consumer & dashboard verification: redacted in describe/dashboard, live on Postgres port.
  const topology: unknown = JSON.parse(rawSnapshot);
  const {
    postgresPort,
    usersPid,
    prismaStudioPid,
    usersResourceName,
    prismaStudioResourceName,
    prismaStudioUrl,
  } = assertConsumerConnectionStringsRedacted(topology, { target, hasPrismaStudio });

  let studioReadDatabaseName: string | undefined;
  let usersRoleVerified: string | undefined;
  if (hasPrismaStudio) {
    const studioErrorFile = `${projectRoot}/database/postgres/.netscript-prisma-studio.error`;
    const studioErrorText = await Deno.readTextFile(studioErrorFile).then(
      (text) => text.trim(),
      (error) => {
        if (error instanceof Deno.errors.NotFound) return '';
        throw error;
      },
    );
    if (studioErrorText) {
      assertNoSecretBytes('prisma-studio error file', studioErrorText, secrets);
      throw new Error(
        `prisma-studio reported an error file diagnostic (${studioErrorText.length} bytes; raw content withheld)`,
      );
    }
    if (Deno.build.os !== 'linux') {
      throw new Error('prisma-studio live /proc/<pid>/environ proof requires Linux');
    }
    if (prismaStudioPid === undefined) {
      throw new Error('aspire describe omitted prisma-studio executable.pid');
    }
    const studioEnv = await readProcessEnvironmentByPid(prismaStudioPid);
    const { databaseName: expectedStudioDb } = assertProcessDatabaseConnection(
      studioEnv,
      postgresPort,
      ownerPassword,
      'prisma-studio',
      { target },
    );
    const studioReadReceipt = await assertPrismaStudioDatabaseRead(
      prismaStudioUrl ?? PRISMA_STUDIO_DEFAULT_URL,
      secrets,
      { expectedDatabaseName: expectedStudioDb },
    );
    studioReadDatabaseName = studioReadReceipt.databaseName;

    const studioLogs = await runAspire([
      'logs',
      'prisma-studio',
      '--tail',
      '200',
      '--apphost',
      appHost,
    ]);
    if (studioLogs.code !== 0) {
      assertNoSecretBytes('prisma-studio logs', studioLogs.output, secrets);
      throw new Error(
        `aspire logs prisma-studio failed (${studioLogs.code}): ${studioLogs.output}`,
      );
    }
    assertNoSecretBytes('prisma-studio logs', studioLogs.output, secrets);
  } else if (roleScoped) {
    if (Deno.build.os !== 'linux') {
      throw new Error('role-scoped consumer /proc/<pid>/environ proof requires Linux');
    }
    if (usersPid === undefined) {
      throw new Error('aspire describe omitted users executable.pid');
    }
    if (!runtimePassword) {
      throw new Error(`missing runtime secret file for role-scoped target ${target}`);
    }
    const usersEnv = await readProcessEnvironmentByPid(usersPid);
    const verified = assertProcessDatabaseConnection(
      usersEnv,
      postgresPort,
      runtimePassword,
      'users',
      { target, expectedRole: 'netscript_tenant_runtime', forbiddenRole: 'postgres' },
    );
    usersRoleVerified = verified.username;
  }

  const startMetadata = JSON.parse(
    await Deno.readTextFile(`${projectRoot}/.netscript/e2e/aspire-start.json`),
  ) as { readonly dashboardUrl?: unknown };
  if (typeof startMetadata.dashboardUrl !== 'string' || !startMetadata.dashboardUrl) {
    throw new Error('aspire-start.json omitted dashboardUrl');
  }
  const dashboardApiScanned = await assertDashboardApiHasNoSecrets(
    startMetadata.dashboardUrl,
    secrets,
  );
  const dashboardTargets: readonly {
    readonly label: 'users' | 'prisma-studio';
    readonly resourceName: string;
  }[] = hasPrismaStudio
    ? [
      { label: 'users', resourceName: usersResourceName },
      { label: 'prisma-studio', resourceName: prismaStudioResourceName },
    ]
    : [{ label: 'users', resourceName: usersResourceName }];
  const dashboardDetailMasked = await assertDashboardResourceDetailsMasked(
    startMetadata.dashboardUrl,
    dashboardTargets,
    secrets,
    { target },
  );
  console.info(
    `#2259 proof: target=${target} consumers=[${
      dashboardTargets.map((t) => t.label).join(', ')
    }] ` +
      `describe=redacted postgresPort=${postgresPort} ` +
      `${usersRoleVerified ? `usersRole=${usersRoleVerified} ` : ''}` +
      `${studioReadDatabaseName ? `studioDb=${studioReadDatabaseName} ` : ''}` +
      `dashboardDetailsMasked=${dashboardDetailMasked.join(',')} dashboardApi=${
        dashboardApiScanned.join(',')
      }`,
  );

  const receiptDir = `${projectRoot}/.netscript/e2e`;
  const receiptPath = `${receiptDir}/credential-rejection-receipt.json`;
  await Deno.mkdir(receiptDir, { recursive: true });
  await Deno.writeTextFile(
    receiptPath,
    `${
      JSON.stringify(
        {
          target,
          roleScoped,
          ...evidence,
          boundedWait: { code: wait.code, durationMs: wait.durationMs },
          observedUpdates,
          neverHealthy: [CREDENTIAL_FAULT_PROBE_RESOURCE, CREDENTIAL_FAULT_DEPENDENT_RESOURCE],
          scannedCredentials: secrets.length,
          scannedSurfaces: [
            'generated helpers',
            'full aspire describe snapshot',
            'healthReports / healthChecks',
            'MCP list_resources',
            'aspire dashboard api',
            'aspire dashboard resource details ui',
            ...(hasPrismaStudio
              ? ['prisma-studio /bff query', 'prisma-studio logs']
              : ['users /proc/<pid>/environ role-scoped connection']),
          ],
          consumerMasking: {
            consumers: dashboardTargets.map((t) => t.label),
            describeRedacted: true,
            postgresPort,
            ...(usersPid !== undefined ? { usersPid } : {}),
            ...(usersRoleVerified ? { usersRoleVerified } : {}),
            ...(hasPrismaStudio
              ? {
                prismaStudioPid,
                prismaStudioErrorFileEmpty: true,
                prismaStudioDatabaseRead: studioReadDatabaseName,
              }
              : {}),
            dashboardDetailMasked,
            dashboardApiScanned,
          },
        },
        null,
        2,
      )
    }\n`,
  );
  console.info(`credential rejection receipt: ${receiptPath}`);
}

async function describeRejectionEvidence(
  appHost: string,
  secrets: readonly string[],
  target: string,
): Promise<{ readonly evidence: CredentialRejectionEvidence; readonly rawSnapshot: string }> {
  const snapshot = await runAspire(['describe', '--apphost', appHost, '--format', 'Json']);
  if (snapshot.code !== 0) {
    assertNoSecretBytes('aspire describe', snapshot.output, secrets);
    throw new Error(`aspire describe failed (${snapshot.code}): ${snapshot.output}`);
  }
  return {
    evidence: assertCredentialRejectionEvidence(snapshot.stdout, secrets, target),
    rawSnapshot: snapshot.stdout,
  };
}

async function readFixtureSecrets(
  projectRoot: string,
  target: string,
  roleScoped: boolean,
): Promise<{
  readonly allSecrets: readonly string[];
  readonly ownerPassword: string;
  readonly runtimePassword?: string;
}> {
  const state = JSON.parse(
    await Deno.readTextFile(`${projectRoot}/${CREDENTIAL_FAULT_STATE_FILE}`),
  ) as CredentialFaultState;
  const ownerPassword = (
    await Deno.readTextFile(`${projectRoot}/.data/aspire-secrets/${target}.password`)
  ).trim();
  const secrets = [ownerPassword, state.wrongPassword];
  let runtimePassword: string | undefined;
  if (roleScoped) {
    runtimePassword = (
      await Deno.readTextFile(`${projectRoot}/.data/aspire-secrets/${target}-runtime.password`)
    ).trim();
    secrets.push(runtimePassword);
    try {
      const cdcPassword = (
        await Deno.readTextFile(`${projectRoot}/.data/aspire-secrets/${target}-cdc.password`)
      ).trim();
      if (cdcPassword) secrets.push(cdcPassword);
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  }
  return { allSecrets: secrets, ownerPassword, runtimePassword };
}

function healthStatusOf(update: ResourceUpdate): string | undefined {
  const value = update.resource.healthStatus;
  return typeof value === 'string' ? value.toLowerCase() : undefined;
}

async function runAspire(
  args: readonly string[],
  ceilingMs?: number,
): Promise<BoundedWaitResult & { readonly stdout: string }> {
  const startedAt = performance.now();
  const result = await new Deno.Command('aspire', {
    args: [...args, '--non-interactive', '--nologo'],
    signal: ceilingMs === undefined ? undefined : AbortSignal.timeout(ceilingMs),
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const stdout = new TextDecoder().decode(result.stdout);
  return {
    code: result.code,
    durationMs: Math.round(performance.now() - startedAt),
    stdout,
    output: `${stdout}${new TextDecoder().decode(result.stderr)}`,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

if (import.meta.main) {
  const [appHost, projectRoot, targetArg, roleModeArg, studioModeArg] = Deno.args;
  if (!appHost) throw new Error('AppHost path argument is required');
  if (!projectRoot) throw new Error('project root argument is required');
  await verifyCredentialRejection(appHost, projectRoot, {
    target: targetArg || DEFAULT_POSTGRES_RESOURCE,
    roleScoped: roleModeArg === 'role-scoped',
    hasPrismaStudio: studioModeArg
      ? studioModeArg !== 'no-prisma-studio'
      : roleModeArg !== 'role-scoped',
  });
}
