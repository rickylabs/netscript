import { Command, EnumType } from '@cliffy/command';
import type {
  ServiceCompileInput,
  ServiceCompilerPort,
} from '../../../../kernel/ports/service-compiler-port.ts';
import type { CliffyCommand } from '../../../../kernel/presentation/command-types.ts';
import {
  outputText,
  outputWarning,
} from '../../../../kernel/presentation/output/default-output.ts';

const grants = ['read', 'write', 'env', 'net', 'run', 'sys', 'ffi', 'import'] as const;

/** Parse Deno's repeatable --allow-X[=scope] syntax without consuming the entrypoint. */
function permissions(options: Record<string, unknown>): string[] {
  const flags: string[] = [];
  for (const grant of grants) {
    const values = options['allow' + grant[0].toUpperCase() + grant.slice(1)];
    if (!Array.isArray(values)) continue;
    for (const value of values) {
      if (value === true) flags.push('--allow-' + grant);
      else if (typeof value === 'string' && value.trim()) {
        flags.push('--allow-' + grant + '=' + value);
      } else throw new Error('Expected a nonempty scope for --allow-' + grant);
    }
  }
  return flags;
}

/** Build one standalone program independently of the workspace deployment flow. */
export function createCompileServiceCommand(
  cwd: () => string,
  compile: ServiceCompilerPort,
): CliffyCommand {
  const command = new Command()
    .name('compile')
    .description('Build one service binary from a Deno project with a frozen lockfile')
    .arguments('<entry:string>')
    .option('--out <path:string>', 'Executable output path', { required: true })
    .option('--target <triple:string>', 'Deno target triple (defaults to the host)')
    .type('profile', new EnumType(['auto', 'linux-container', 'windows-service'] as const))
    .option('--profile <mode:profile>', 'Runtime profile for the selected target')
    .option('--max-old-space-size <MiB:string>', 'Positive old-space limit per isolate')
    .option('--otel', 'Compile in Deno OpenTelemetry support')
    .option('--no-bundle', 'Compile source directly, including workers')
    .option('--include <path:string>', 'Embed an asset file (repeatable)', { collect: true })
    .option('--worker <path:string>', 'Declare a worker module (repeatable)', { collect: true })
    .option('--unstable-net', 'Enable unstable network APIs for cluster listeners');

  for (const grant of grants) {
    command.option(
      '--allow-' + grant + '=[scope:string]',
      'Grant runtime ' + grant + ' access (repeatable)',
      { collect: true },
    );
  }

  return command.action(async (options, entry) => {
    const limit = options.maxOldSpaceSize;
    if (
      limit !== undefined && (!/^[1-9]\d*$/.test(limit) || !Number.isSafeInteger(Number(limit)))
    ) {
      throw new Error('--max-old-space-size requires a positive integer in MiB');
    }
    const input: ServiceCompileInput = {
      root: cwd(),
      entry,
      out: options.out,
      target: options.target,
      profile: options.profile ?? 'auto',
      maxOldSpaceSize: limit === undefined ? undefined : Number(limit),
      bundle: options.bundle !== false,
      otel: options.otel === true,
      permissions: permissions(options),
      unstableNet: options.unstableNet === true,
      assets: options.include ?? [],
      workers: options.worker ?? [],
    };
    const result = await compile(input);
    for (const diagnostic of result.diagnostics ?? []) outputWarning(diagnostic);
    outputText([
      `Built ${result.path} (${result.sizeBytes} bytes)`,
      `Target: ${result.target}  Profile: ${result.profile}`,
      `Old space: ${result.maxOldSpaceSize} MiB per isolate (${
        limit ? 'explicit' : 'target default'
      })`,
      `Bundled: ${input.bundle}  OTEL_DENO: ${input.otel}  Unstable net: ${input.unstableNet}`,
      `Permissions: ${input.permissions.join(' ') || 'none'}`,
      `Workers: ${result.workers.join(', ') || 'none'}`,
    ].join('\n'));
  });
}
