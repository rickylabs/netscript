import { dirname } from '@std/path';
import { isNitroEntry } from '../../constants/deploy.ts';
import { deploymentEntry, deploymentOutputDirectory } from './deno-deploy-preflight.ts';
import type { ProcessPort } from '../../ports/process-port.ts';
import type {
  DenoDeployCliPort,
  DenoDeployCliResult,
  DenoDeployInvocation,
} from '../../domain/deploy/deno-deploy-cli-port.ts';

/**
 * `deno deploy` CLI process wrapper (Arch-2 named-adapter-behind-port; mirrors
 * the Servy CLI adapter). All `Deno.Command` shelling for Deno Deploy is
 * confined here via an injected {@link ProcessPort} (F-CLI-16 / A11), so the
 * domain target stays pure and the argv is unit-testable with a fake port.
 *
 * The native `@deno/deploy` CLI exposes deployment (`deno deploy`), app status
 * (`deno deploy apps get`), and log streaming/capture (`deno deploy logs [--once]`).
 * It has no `delete` subcommand, so removal is intentionally omitted.
 */
export class DenoDeployCliAdapter implements DenoDeployCliPort {
  readonly #process: ProcessPort;

  constructor(process: ProcessPort) {
    this.#process = process;
  }

  async deploy(invocation: DenoDeployInvocation): Promise<DenoDeployCliResult> {
    const entrypoint = await deploymentEntry(invocation.projectRoot, invocation.entrypoint);
    const output = entrypoint &&
      await deploymentOutputDirectory(invocation.projectRoot, entrypoint);
    return await this.#run(
      buildDeployArgs({ ...invocation, entrypoint: output ?? entrypoint }),
      invocation.projectRoot,
    );
  }

  async logs(invocation: DenoDeployInvocation): Promise<DenoDeployCliResult> {
    const args = buildLogsArgs(invocation);
    if (invocation.once) {
      return await this.#run(args, invocation.projectRoot);
    }
    const result = await this.#process.exec('deno', args, {
      cwd: invocation.projectRoot,
      stdio: 'inherit',
    });
    return {
      code: result.code,
      stdout: result.stdout,
      stderr: result.stderr,
      streamed: true,
    };
  }

  status(invocation: DenoDeployInvocation): Promise<DenoDeployCliResult> {
    return this.#run(buildStatusArgs(invocation), invocation.projectRoot);
  }

  async #run(args: readonly string[], cwd: string): Promise<DenoDeployCliResult> {
    const result = await this.#process.exec('deno', args, { cwd });
    return { code: result.code, stdout: result.stdout, stderr: result.stderr };
  }
}

/** Shared `--org`/`--app` flag suffix used by every subcommand. */
function targetFlags(invocation: DenoDeployInvocation): string[] {
  const args: string[] = [];
  if (invocation.org) args.push('--org', invocation.org);
  if (invocation.app) args.push('--app', invocation.app);
  return args;
}

/** Build argv for `deno deploy [--prod] [--org] [--app] [--env-file] [entrypoint]`. */
export function buildDeployArgs(invocation: DenoDeployInvocation): string[] {
  const args = ['deploy'];
  if (invocation.prod) args.push('--prod');
  args.push(...targetFlags(invocation));
  if (invocation.envFile) args.push('--env-file', invocation.envFile);
  // Deno Deploy takes a project directory. Nitro emits the start task at the output root.
  if (invocation.entrypoint) {
    args.push(
      isNitroEntry(invocation.entrypoint)
        ? dirname(dirname(invocation.entrypoint))
        : invocation.entrypoint,
    );
  }
  return args;
}

/** Build argv for `deno deploy logs [--org] [--app] [--once]`. */
export function buildLogsArgs(invocation: DenoDeployInvocation): string[] {
  const args = ['deploy', 'logs', ...targetFlags(invocation)];
  if (invocation.once) args.push('--once');
  return args;
}

/** Build argv for `deno deploy apps get [--org] [--app]`. */
export function buildStatusArgs(invocation: DenoDeployInvocation): string[] {
  return ['deploy', 'apps', 'get', ...targetFlags(invocation)];
}
