import { ASPIRE_RESOURCE, GATE, GATE_PHASE } from '../../../../domain/cli-surface.ts';
import type { GateDefinition } from '../../../../domain/gate-definition.ts';
import { commandGate } from '../gate-factory.ts';
import { postgresAuthHealthKey } from './credential-fault-fixture.ts';
import {
  type ListenerReadinessExpectation,
  listenerReadinessWaitCommand,
  postgresTargetListenerExpectation,
} from './listener-readiness-gates.ts';

/** Parameterization options for PostgreSQL credential readiness gates. */
export interface CredentialReadinessGateOptions {
  /** Database config key / Aspire resource name (defaults to `'postgres'`). */
  readonly target?: string;
  /** Whether consumer processes use scoped `netscript_tenant_runtime` credentials. */
  readonly roleScoped?: boolean;
  /** Whether legacy `prisma-studio` is present in the scaffold (defaults to `true`). */
  readonly hasPrismaStudio?: boolean;
}

/**
 * The PostgreSQL credential check that must report Healthy once the real login succeeds.
 * MySQL and SQL Server credential readiness is deferred (#1726 follow-up), so only the
 * PostgreSQL tier carries these gates.
 */
export function postgresCredentialReadinessExpectation(
  target: string = ASPIRE_RESOURCE.POSTGRES,
): ListenerReadinessExpectation {
  const listener = postgresTargetListenerExpectation(target);
  return { ...listener, healthCheckKey: postgresAuthHealthKey(target) };
}

/** Register the #1726 accepted- and rejected-credential runtime gates. */
export function createCredentialReadinessGates(
  options: CredentialReadinessGateOptions = {},
): readonly GateDefinition[] {
  const target = options.target ?? ASPIRE_RESOURCE.POSTGRES;
  const roleScoped = options.roleScoped === true;
  const hasPrismaStudio = options.hasPrismaStudio ?? !roleScoped;
  const authKey = postgresAuthHealthKey(target);

  return [
    commandGate(
      GATE.RUNTIME_HEALTH_CREDENTIAL_ACCEPTED,
      `PostgreSQL accepts the real credential (${authKey} Healthy)`,
      GATE_PHASE.RUNTIME,
      (context) =>
        listenerReadinessWaitCommand(context, postgresCredentialReadinessExpectation(target)),
      (context) => context.project.projectRoot,
    ),
    commandGate(
      GATE.RUNTIME_HEALTH_CREDENTIAL_REJECTED,
      'A wrong PostgreSQL password is auth-classified Unhealthy without leaking it',
      GATE_PHASE.RUNTIME,
      (context) => [
        'deno',
        'run',
        '--unsafely-ignore-certificate-errors=localhost',
        '--allow-all',
        `${context.project.repoRoot}/packages/cli/e2e/src/application/gates/scaffold/runtime/verify-credential-rejection.ts`,
        context.project.appHost,
        context.project.projectRoot,
        ...(target !== ASPIRE_RESOURCE.POSTGRES || roleScoped || !hasPrismaStudio
          ? [
            target,
            roleScoped ? 'role-scoped' : 'owner',
            hasPrismaStudio ? 'with-prisma-studio' : 'no-prisma-studio',
          ]
          : []),
      ],
      (context) => context.project.projectRoot,
    ),
  ];
}
