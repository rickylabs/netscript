import { captureDescribeFollow, evaluateDescribeFollow } from './describe-follow.ts';

/** Stable resource-command gate vocabulary. */
export interface ResourceCommandContract {
  readonly id: string;
  readonly typedDatabase: readonly string[];
  readonly background: readonly (readonly string[])[];
  readonly describe: readonly string[];
  readonly skipWhenStartReceiptAbsent: boolean;
}

export function resourceCommandContract(): ResourceCommandContract {
  return {
    id: 'runtime.resource-command',
    typedDatabase: ['resource', '<db>-cli', 'migrate', '--timeout', '60'],
    background: [
      ['resource', 'workers', 'restart'],
      ['resource', 'sagas', 'restart'],
      ['resource', 'triggers', 'restart'],
    ],
    describe: ['describe', '--follow', '--format', 'Json'],
    skipWhenStartReceiptAbsent: true,
  };
}

/**
 * Longest acceptable restart of an idle background child. Aspire kills a child that ignores its stop
 * signal after 15 seconds, so a slower restart means the child did not stop by itself.
 */
export const MAX_BACKGROUND_RESTART_MS = 12_000;

/** Exercise stable Aspire 17.0.0 resource commands, recording an explicit skip or command receipt. */
export async function runResourceCommands(
  appHost: string,
  projectRoot: string,
  databaseResource: string,
  receiptPath: string,
  databaseEngine: string = databaseResource === 'sqlite' ? 'sqlite' : databaseResource,
): Promise<number> {
  const startReceipt = `${projectRoot}/.netscript/e2e/aspire-start.json`;
  try {
    await Deno.stat(startReceipt);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
    await writeReceipt(receiptPath, {
      verdict: 'skipped',
      reason: 'runtime.aspire-start receipt absent',
    });
    return 75;
  }
  const transcripts: {
    readonly command: readonly string[];
    readonly code: number;
    readonly stdout: string;
    readonly stderr: string;
    readonly durationMs: number;
  }[] = [];
  const describeEvidence = `${projectRoot}/.netscript/e2e/resource-command-describe.ndjson`;
  const commands = [
    [
      'aspire',
      'resource',
      `${databaseResource}-cli`,
      'migrate',
      '--timeout',
      '60',
      '--apphost',
      appHost,
      '--non-interactive',
      '--nologo',
    ],
    ...['workers', 'sagas', 'triggers'].map((resource) => [
      'aspire',
      'resource',
      resource,
      'restart',
      '--apphost',
      appHost,
      '--non-interactive',
      '--nologo',
    ]),
  ];
  try {
    for (const command of commands) {
      const started = performance.now();
      const output = await new Deno.Command(command[0] ?? 'aspire', {
        args: command.slice(1),
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      const transcript = {
        command,
        code: output.code,
        stdout: new TextDecoder().decode(output.stdout),
        stderr: new TextDecoder().decode(output.stderr),
        durationMs: Math.round(performance.now() - started),
      };
      transcripts.push(transcript);
      if (!output.success) {
        throw new Error(
          `${command.join(' ')} failed (${output.code}): ${transcript.stderr || transcript.stdout}`,
        );
      }
      if (command[3] === 'restart' && transcript.durationMs > MAX_BACKGROUND_RESTART_MS) {
        throw new Error(
          `${command.join(' ')} took ${transcript.durationMs} ms; ` +
            `expected at most ${MAX_BACKGROUND_RESTART_MS} ms for an idle child.`,
        );
      }
    }
    const expectedResources = [
      ...(databaseEngine === 'sqlite' ? [] : [databaseResource]),
      'workers',
      'sagas',
      'triggers',
    ];
    await captureDescribeFollow(appHost, describeEvidence, expectedResources);
    const convergence = evaluateDescribeFollow(
      await Deno.readTextFile(describeEvidence),
      expectedResources,
    );
    await writeReceipt(receiptPath, {
      verdict: 'passed',
      transcripts,
      describeEvidence,
      convergence,
    });
    return 0;
  } catch (error) {
    await writeReceipt(receiptPath, {
      verdict: 'failed',
      error: error instanceof Error ? error.message : String(error),
      transcripts,
      describeEvidence,
    });
    throw error;
  }
}

async function writeReceipt(path: string, value: unknown): Promise<void> {
  const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  if (index > 0) await Deno.mkdir(path.slice(0, index), { recursive: true });
  await Deno.writeTextFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

if (import.meta.main) {
  const [appHost, projectRoot, databaseResource, receiptPath, databaseEngine] = Deno.args;
  if (!appHost || !projectRoot || !databaseResource || !receiptPath) {
    throw new Error('resource command requires AppHost, project root, database, and receipt path');
  }
  Deno.exit(
    await runResourceCommands(appHost, projectRoot, databaseResource, receiptPath, databaseEngine),
  );
}
