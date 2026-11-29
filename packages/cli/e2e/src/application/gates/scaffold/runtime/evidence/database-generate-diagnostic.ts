/** Shared documented-walkthrough observed command runner and test-only database.generate diagnostic staging. */
import type { CommandSignalAtSettlement } from '../../../../../ports/command-executor.ts';
import type { CommandObservation } from '../../../../../domain/gate-definition.ts';
import { saveOwnedInvocationDiagnostics } from './owned-invocation-diagnostic.ts';
import { type CapturedInvocation, diagnosticResourceName } from './invocation-diagnostic.ts';
import { generatedAppName } from '../generated-app-name.ts';

const COMMAND_CEILING_MS = 330_000;
const DEFAULT_ASPIRE_START_TIMEOUT_SECONDS = 300;

/** Trusted resource names provisioned by the documented scaffold walkthrough. */
export const DOCUMENTED_SCAFFOLD_SCOPED_RESOURCES: readonly string[] = [
  'users',
  'dashboard',
] as const;

/** Decoded stdout/stderr captured from one direct native command execution. */
export interface ObservedCommandOutput {
  readonly stdout: string;
  readonly stderr: string;
}

/** Injectable native command boundary used by inert documented-command controls. */
export type ObservedCommandExecute = (
  command: string,
  options: Deno.CommandOptions,
) => Promise<Deno.CommandOutput>;

/** Trusted scope passed to the documented walkthrough command boundary. */
export interface DocumentedScaffoldCommandInput {
  readonly cwd: string;
  readonly cliEntrypoint: string;
  readonly projectRoot: string;
  readonly appHost: string;
  readonly repoRoot: string;
  readonly scopedResources?: readonly string[];
}

/** Optional inert seams for testing the documented walkthrough command boundary. */
export interface DocumentedScaffoldCommandSeams {
  readonly execute?: ObservedCommandExecute;
  readonly collect?: Parameters<typeof databaseGenerateEvidence>[0];
}

/** The nested Aspire exit is reported by the CLI, distinct from the captured database CLI exit. */
export function reportedRestartFailure(
  text: string,
  appHost: string,
  scoped: readonly string[] = [],
) {
  const match =
    /Database client generated, but ([a-z][a-z0-9-]{0,127}) restart failed \(Aspire exit ([0-9]{1,3})\)\./
      .exec(text);
  if (
    !match || diagnosticResourceName(match[1], scoped) === null || Number(match[2]) > 255 ||
    !text.includes(`Run: aspire resource ${match[1]} restart --apphost ${JSON.stringify(appHost)}`)
  ) return undefined;
  return { resource: match[1], exit: Number(match[2]) };
}

/** Build a post-command diagnostic observer for the direct command executor without extra Aspire calls. */
export function databaseGenerateEvidence(
  collect: (
    input: {
      readonly projectRoot: string;
      readonly appHost: string;
      readonly runnerRoot: string;
      readonly invocation: CapturedInvocation;
    },
  ) => Promise<void> = save,
): (observation: CommandObservation) => Promise<void> {
  return ({ context, result, startedAt, completedAt }) =>
    collectDatabaseGenerateExecution({
      projectRoot: context.project.projectRoot,
      appHost: context.project.appHost,
      runnerRoot: context.project.repoRoot,
      result,
      scopedResources: ['users', generatedAppName(context)],
      startedAt,
      completedAt,
    }, collect);
}

/** Evidence from a direct documented command, using the same safe owning collector. */
export function collectDatabaseGenerateExecution(input: {
  readonly projectRoot: string;
  readonly appHost: string;
  readonly runnerRoot: string;
  readonly result: Pick<
    CommandObservation['result'],
    'code' | 'stdout' | 'stderr' | 'timedOut' | 'signalAtSettlement'
  >;
  readonly scopedResources?: readonly string[];
  readonly startedAt: string;
  readonly completedAt: string;
}, collect: Parameters<typeof databaseGenerateEvidence>[0] = save): Promise<void> {
  return collect({
    projectRoot: input.projectRoot,
    appHost: input.appHost,
    runnerRoot: input.runnerRoot,
    invocation: {
      code: input.result.code,
      stdout: input.result.stdout,
      stderr: input.result.stderr,
      timedOut: input.result.timedOut,
      signalAtSettlement: input.result.signalAtSettlement,
      scopedResources: input.scopedResources,
      startedAt: input.startedAt,
      completedAt: input.completedAt,
      process: 'database_cli',
      reportedRestart: reportedRestartFailure(
        input.result.stderr + '\n' + input.result.stdout,
        input.appHost,
        input.scopedResources,
      ),
    },
  });
}

/** Select only the actual documented database-generation command, before native execution. */
export function documentedDatabaseGenerateEvidence(
  words: readonly string[],
  scope: {
    readonly projectRoot: string;
    readonly appHost: string;
    readonly runnerRoot: string;
    readonly scopedResources?: readonly string[];
  },
  collect?: Parameters<typeof databaseGenerateEvidence>[0],
):
  | ((
    output: {
      result: Deno.CommandOutput;
      startedAt: string;
      completedAt: string;
      signalAtSettlement: CommandSignalAtSettlement;
    },
  ) => Promise<void>)
  | undefined {
  if (words[0] !== 'netscript' || words[1] !== 'db' || words[2] !== 'generate') return undefined;
  const scopedResources = scope.scopedResources ?? DOCUMENTED_SCAFFOLD_SCOPED_RESOURCES;
  return ({ result, startedAt, completedAt, signalAtSettlement }) =>
    collectDatabaseGenerateExecution({
      ...scope,
      scopedResources,
      startedAt,
      completedAt,
      result: {
        code: result.code,
        stdout: new TextDecoder().decode(result.stdout),
        stderr: new TextDecoder().decode(result.stderr),
        timedOut: signalAtSettlement.deadlineExpired,
        signalAtSettlement,
      },
    }, collect);
}

/** Run one direct command and invoke an optional post-settlement evidence observer. */
export async function runObservedCommand(
  executable: string,
  args: readonly string[],
  cwd: string,
  afterCommand?: (
    output: {
      result: Deno.CommandOutput;
      startedAt: string;
      completedAt: string;
      signalAtSettlement: CommandSignalAtSettlement;
    },
  ) => Promise<void>,
  execute: ObservedCommandExecute = (program, options) =>
    new Deno.Command(program, options).output(),
): Promise<ObservedCommandOutput> {
  const startingAspire = executable === 'aspire' && args[0] === 'start';
  const startTimeout = Deno.env.get('ASPIRE_CLI_START_TIMEOUT') ??
    String(DEFAULT_ASPIRE_START_TIMEOUT_SECONDS);
  const ceiling = startingAspire
    ? Math.max(COMMAND_CEILING_MS, (Number(startTimeout) + 30) * 1_000)
    : COMMAND_CEILING_MS;
  const startedAt = new Date().toISOString();
  const commandSignal = AbortSignal.timeout(ceiling);
  const result = await execute(executable, {
    args: [...args],
    cwd,
    stdin: 'null',
    stdout: 'piped',
    stderr: 'piped',
    signal: commandSignal,
    ...(startingAspire ? { env: { ASPIRE_CLI_START_TIMEOUT: startTimeout } } : {}),
  });
  const signalAtSettlement: CommandSignalAtSettlement = {
    abortRequested: commandSignal.aborted,
    deadlineExpired: commandSignal.aborted && commandSignal.reason instanceof DOMException &&
      commandSignal.reason.name === 'TimeoutError',
  };
  if (afterCommand) {
    try {
      await afterCommand({
        result,
        startedAt,
        completedAt: new Date().toISOString(),
        signalAtSettlement,
      });
    } catch {
      console.warn('Documented command diagnostic collection unavailable');
    }
  }
  const stdout = new TextDecoder().decode(result.stdout);
  const stderr = new TextDecoder().decode(result.stderr);
  if (!result.success) {
    throw new Error(
      `${executable} ${args.join(' ')} exited ${result.code}: ${stderr.slice(-6000)}\n${
        stdout.slice(-6000)
      }`,
    );
  }
  return { stdout, stderr };
}

/** Execute one documented walkthrough command with its trusted database-generate observer. */
export function runDocumentedScaffoldCommandOutput(
  words: readonly string[],
  args: readonly string[],
  input: DocumentedScaffoldCommandInput,
  seams: DocumentedScaffoldCommandSeams = {},
): Promise<ObservedCommandOutput> {
  const netscriptArgs = input.cliEntrypoint.startsWith('jsr:')
    ? ['run', '-A', '--minimum-dependency-age=0', input.cliEntrypoint, ...args]
    : ['run', '-A', input.cliEntrypoint, ...args];
  return runObservedCommand(
    words[0] === 'netscript' ? Deno.execPath() : 'aspire',
    words[0] === 'netscript' ? netscriptArgs : args,
    input.cwd,
    documentedDatabaseGenerateEvidence(words, {
      projectRoot: input.projectRoot,
      appHost: input.appHost,
      runnerRoot: input.repoRoot,
      scopedResources: input.scopedResources,
    }, seams.collect),
    seams.execute,
  );
}

async function save(
  input: {
    readonly projectRoot: string;
    readonly appHost: string;
    readonly runnerRoot: string;
    readonly invocation: CapturedInvocation;
  },
): Promise<void> {
  const home = Deno.env.get('HOME') ?? Deno.env.get('USERPROFILE');
  const uid = (await Deno.stat(input.projectRoot)).uid;
  if (!home || uid === null) throw new Error('diagnostic_owner_unavailable');
  await saveOwnedInvocationDiagnostics({
    projectRoot: input.projectRoot,
    appHost: input.appHost,
    runnerRoot: input.runnerRoot,
    kind: 'restart',
    home,
    uid,
    transcripts: [input.invocation],
  });
}
