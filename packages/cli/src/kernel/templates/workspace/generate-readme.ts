/**
 * @module templates/workspace/generate-readme
 *
 * Tier 1 generator for the project root `README.md`.
 *
 * The README must reflect whether Aspire and an example service were scaffolded,
 * which database engine (if any) was chosen. A static template cannot
 * express those conditionals so this lives as a programmatic generator.
 */

import { toPascalCase } from '@std/text';
import type { DbEngineChoice } from '../../domain/db-engine.ts';
import { SCAFFOLD_DEFAULTS } from '../../constants/scaffold/scaffold-defaults.ts';

/** Options for generating the project root `README.md`. */
export interface ReadmeOptions {
  /** Project name (kebab-case). */
  readonly name: string;
  /** App name that was scaffolded (e.g. `dashboard`). */
  readonly appName: string;
  /** `true` when --no-aspire was used (no orchestration layer scaffolded). */
  readonly noAspire: boolean;
  /** Scaffolded example service name, or `undefined`. */
  readonly serviceName?: string;
  /** Engine chosen for the primary database, or `'none'`. */
  readonly dbEngine: DbEngineChoice;
}

const ENGINE_LABELS: Record<Exclude<DbEngineChoice, 'none'>, string> = {
  postgres: 'PostgreSQL',
  mysql: 'MySQL',
  mssql: 'SQL Server',
  sqlite: 'SQLite',
  turso: 'Turso',
};

const ENGINE_ENV_VARS: Record<Exclude<DbEngineChoice, 'none'>, string> = {
  postgres: 'POSTGRES_URI',
  mysql: 'MYSQL_URI',
  mssql: 'MSSQL_URI',
  sqlite: 'SQLITE_URI',
  turso: 'TURSO_URI',
};

/**
 * Generate the `README.md` contents for a newly scaffolded project.
 *
 * @param options - Answer-driven options covering orchestration, service,
 *   and database choices.
 * @returns Markdown string with a trailing newline.
 */
export function generateReadme(options: ReadmeOptions): string {
  const lines: string[] = [];
  lines.push(`# ${toPascalCase(options.name)}`);
  lines.push('');
  lines.push('A NetScript application scaffolded with `netscript init`.');
  lines.push('');
  lines.push('## Quick Start');
  lines.push('');
  lines.push('```bash');
  lines.push(
    '# Materialize npm dependencies and verify the project-local copy',
  );
  lines.push('deno install');
  lines.push('deno task deps:verify');
  if (!options.noAspire) {
    lines.push('# Restore Aspire SDK modules (once), then start orchestration');
    lines.push(
      '# (run from the aspire/ subfolder so `aspire` sees apphost.mts + aspire.config.json)',
    );
    lines.push('cd aspire && aspire restore');
    lines.push('cd ..');
    lines.push('deno task aspire:start');
  } else {
    lines.push('# Start the Fresh app directly (no Aspire orchestration)');
    lines.push(`deno task --cwd apps/${options.appName} dev`);
  }
  lines.push('```');
  lines.push('');

  if (!options.noAspire) {
    lines.push(
      'The generated `aspire:start` task gives the first cold AppHost start 300 seconds by default. ' +
        'Aspire reads `ASPIRE_CLI_START_TIMEOUT`; invoke `aspire start` directly with that environment ' +
        'variable for a custom positive value. Use `deno task aspire:start:isolated` for isolated TypeScript ' +
        'AppHost sessions so NetScript can apply session lifetime to configured-persistent containers.',
    );
    lines.push('');
  }

  lines.push('## Project Structure');
  lines.push('');
  lines.push('```');
  lines.push(`${options.name}/`);
  lines.push(
    `├── apps/${options.appName}/   # Fresh frontend (defineFreshApp)`,
  );
  lines.push('├── contracts/        # Shared oRPC contracts (versioned)');
  if (options.serviceName) {
    lines.push(`├── services/${options.serviceName}/ # Example oRPC service`);
  }
  lines.push('├── plugins/          # Plugin registry and implementations');
  if (!options.noAspire) {
    lines.push(
      '├── aspire/           # Aspire TypeScript orchestration (native Deno runtime)',
    );
    lines.push('│   ├── apphost.mts   # Entry point for `aspire start`');
    lines.push('│   ├── .helpers/     # Generated register-*.mts helpers');
    lines.push(
      '│   ├── .aspire/      # Aspire SDK modules (aspire restore output)',
    );
    lines.push(
      '│   └── deno.json     # AppHost import map (native Deno workspace member)',
    );
  }
  if (!options.noAspire) {
    lines.push(
      '├── appsettings.json  # NetScript infrastructure config (Services/Databases/…)',
    );
  }
  lines.push('├── deno.json         # Workspace root configuration');
  lines.push(
    '├── package.json      # Deno runtime pin for npm materialization stability',
  );
  lines.push('└── netscript.config.ts  # NetScript framework configuration');
  lines.push('```');
  lines.push('');

  lines.push('## Commands');
  lines.push('');
  lines.push(
    'Use `packages/cli/bin/netscript-dev.ts` for local contributor workflows; `packages/cli/bin/netscript.ts` mirrors the published public CLI surface.',
  );
  lines.push('');
  lines.push('| Command | Description |');
  lines.push('| --- | --- |');
  lines.push(
    "| `deno task deps:verify` | Verify project-local npm materialization against Deno's shared cache |",
  );
  lines.push(
    `| \`deno task --cwd apps/${options.appName} dev\` | Start the Fresh app (Vite dev server) |`,
  );
  if (options.serviceName) {
    lines.push(
      `| \`deno task --cwd services/${options.serviceName} dev\` | Start the ${options.serviceName} oRPC service |`,
    );
    lines.push(
      `| \`NETSCRIPT_UNIFIED_SERVICES=${options.serviceName} deno task --cwd apps/${options.appName} build\` | Build the web app with the ${options.serviceName} service inside |`,
    );
    lines.push(
      `| \`deno task --cwd apps/${options.appName} start\` | Start the built web app |`,
    );
  }
  if (!options.noAspire) {
    lines.push('| `cd aspire && aspire restore` | Restore Aspire SDK modules (run once) |');
    lines.push(
      '| `deno task aspire:start` | Start Aspire orchestration with the configurable cold-start budget |',
    );
    lines.push(
      '| `deno task aspire:otel -- traces <resource>` | Query detached AppHost telemetry with automatic dashboard fallback |',
    );
    lines.push(
      '| `deno task aspire:export -- -o telemetry.zip` | Export detached AppHost telemetry with automatic dashboard fallback |',
    );
  }

  lines.push('| `deno task check` | Type-check all workspace members |');
  lines.push('| `deno task lint`  | Run linter |');
  lines.push('| `deno task fmt`   | Format code |');
  lines.push('| `deno task test`  | Run tests |');
  lines.push(
    '| `deno run -A packages/cli/bin/netscript-dev.ts --help` | Show local contributor CLI commands |',
  );
  lines.push(
    '| `deno run -A packages/cli/bin/netscript.ts --help` | Show public CLI commands |',
  );
  lines.push('');

  lines.push('## Windows dependency recovery');
  lines.push('');
  lines.push(
    `The scaffold pins Deno ${SCAFFOLD_DEFAULTS.DENO_VERSION} because an upstream Windows defect can leave ` +
      '`node_modules/.deno` incomplete even when the shared npm cache is intact. The generated ' +
      '`deps:verify` preflight stops before Vite and reports every missing file.',
  );
  lines.push('');
  lines.push(
    "If verification fails, rebuild only this project's materialization:",
  );
  lines.push('');
  lines.push('```powershell');
  lines.push('Remove-Item -Recurse -Force node_modules');
  lines.push('deno install');
  lines.push('deno task deps:verify');
  lines.push('```');
  lines.push('');
  lines.push(
    `If the failure recurs, use Deno ${SCAFFOLD_DEFAULTS.DENO_VERSION} and follow ` +
      '[deno/deno#35804](https://github.com/denoland/deno/issues/35804).',
  );
  lines.push('');

  if (!options.noAspire) {
    lines.push('### Detached Aspire telemetry');
    lines.push('');
    lines.push(
      'After generating traffic, use `deno task aspire:otel -- traces <resource>` or ' +
        '`deno task aspire:export -- -o telemetry.zip`. These tasks first use Aspire automatic ' +
        'discovery, then resolve this workspace’s dashboard URL from `aspire ps --format Json` ' +
        'and retry explicitly if automatic discovery fails.',
    );
    lines.push('');
  }

  if (!options.noAspire) {
    lines.push('## Deployment CI');
    lines.push('');
    lines.push(
      'The scaffold includes GitHub Actions starter workflows under `.github/workflows`:',
    );
    lines.push('');
    lines.push('| Workflow | Purpose |');
    lines.push('| --- | --- |');
    lines.push(
      '| `deploy-compose-ghcr.yml` | Build and push Compose-backed container images to GHCR, then run `netscript deploy docker up` with `--clear-cache`. |',
    );
    lines.push(
      '| `deploy-deno-deploy.yml` | Run checks and promote a Deno Deploy target with `netscript deploy deno-deploy up`. |',
    );
    lines.push(
      '| `deploy-bare-metal.yml` | Compile bare-metal service artifacts with `netscript deploy build` and upload them as workflow artifacts. |',
    );
    lines.push('');
    lines.push(
      'Use each workflow environment input as the promotion path: `development` first, then `staging`, then `production` after the same artifact and configuration have passed review.',
    );
    lines.push(
      'The Compose/GHCR workflow intentionally passes `--clear-cache` and does not persist `~/.aspire/deployments`, so Aspire deployment state that may include prompted secrets is not saved in CI caches.',
    );
    lines.push('');
  }

  if (options.serviceName) {
    lines.push(`## Example Service — \`${options.serviceName}\``);
    lines.push('');
    lines.push(
      `The \`${options.serviceName}\` service is an oRPC handler wired to ` +
        `\`contracts/versions/v1/${options.serviceName}.contract.ts\`. It exposes` +
        ` \`${options.serviceName}.health.check\` via \`/api/rpc\` and a plain \`/health\` endpoint.`,
    );
    lines.push('');
    lines.push(
      'Extend the contract with additional procedures, then implement matching ' +
        `handlers under \`services/${options.serviceName}/src/routers/\`.`,
    );
    lines.push('');
    lines.push(
      'The service runs on its own server. To run it inside the web app, set ' +
        '`NETSCRIPT_UNIFIED_SERVICES` when you build the app. Separate several names with commas. ' +
        'A name that cannot be used fails the build. The service then answers at the public address of the ' +
        'web app, with its own access rules. Start the built app with the environment variables ' +
        'of the service, such as its database connection. The deployment guide lists them: ' +
        'https://rickylabs.github.io/netscript/orchestration-runtime/how-to/deploy/',
    );
    lines.push('');
  }

  if (options.dbEngine !== 'none') {
    const engineLabel = ENGINE_LABELS[options.dbEngine];
    lines.push('## Database');
    lines.push('');
    if (options.noAspire) {
      const envVar = ENGINE_ENV_VARS[options.dbEngine];
      lines.push(
        `Primary database: **${engineLabel}**. Self-provision the database and expose ` +
          `its connection string with \`${envVar}\` or \`DATABASE_URL\`.`,
      );
    } else {
      lines.push(
        `Primary database: **${engineLabel}** (key \`${options.dbEngine}\` in ` +
          '`appsettings.json`). The Aspire orchestration layer provisions it ' +
          'on `aspire start` — no manual container ' +
          'setup required.',
      );
    }
    lines.push('');
    lines.push(
      'Use the local contributor CLI for database commands in this workspace:',
    );
    if (!options.noAspire) {
      lines.push(
        'Run these after the Aspire AppHost has restored and started.',
      );
    }
    lines.push('');
    lines.push('```bash');
    lines.push(
      'deno run -A packages/cli/bin/netscript-dev.ts db init --name init',
    );
    lines.push('deno run -A packages/cli/bin/netscript-dev.ts db generate');
    lines.push('deno run -A packages/cli/bin/netscript-dev.ts db seed');
    lines.push('deno run -A packages/cli/bin/netscript-dev.ts db status');
    lines.push('```');
    lines.push('');
    if (!options.noAspire) {
      if (options.dbEngine === 'sqlite') {
        lines.push(
          'SQLite is configured as a non-persistent file database; update ' +
            '`Persistent: true` in `appsettings.json` to retain data across runs.',
        );
      } else {
        lines.push(
          'The container is persistent by default. Update `Persistent: false` ' +
            'in `appsettings.json` if you prefer an ephemeral instance during ' +
            'development.',
        );
      }
      lines.push('');
    }
  }

  lines.push('## Learn More');
  lines.push('');
  lines.push(
    '- [NetScript Documentation](https://github.com/rickylabs/netscript)',
  );
  lines.push('- [Deno Manual](https://docs.deno.com)');
  lines.push('- [Fresh](https://fresh.deno.dev)');
  lines.push('- [oRPC](https://orpc.unnoq.com)');
  lines.push('');

  return lines.join('\n');
}
