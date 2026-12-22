/**
 * Pre-start fixture wiring for the `scaffold.runtime.drizzle` E2E suite.
 *
 * 1. Enables `CdcProjections: 1` on `NetScript.Databases.main` so the generated
 *    Aspire AppHost emits logical WAL args and `main-cdc-password`.
 * 2. Regenerates `aspire/.helpers/*` via the candidate CLI.
 * 3. Splices the `#1726` wrong-credential probe after `main_auth`.
 * 4. Writes a local development `.env` (`NETSCRIPT_ENV=development`); on GitHub
 *    Actions runners, `e2e-cli.yml` invokes `env -u CI NETSCRIPT_ENV=development`
 *    because `--env-file` does not override inherited parent env variables.
 */

import { join } from '@std/path';
import { prepareCredentialFaultFixture } from '../scaffold/runtime/credential-fault-fixture.ts';

async function main(): Promise<void> {
  const [projectRoot, cliEntrypoint] = Deno.args;
  if (!projectRoot || !cliEntrypoint) {
    throw new Error(
      'Usage: prepare-drizzle-fixture.ts <projectRoot> <cliEntrypoint>',
    );
  }

  const appsettingsPath = join(projectRoot, 'appsettings.json');
  const raw = JSON.parse(await Deno.readTextFile(appsettingsPath)) as {
    NetScript: {
      PrimaryDatabase?: string;
      Databases: Record<string, Record<string, unknown>>;
      Tools?: Record<string, unknown>;
    };
  };

  if (!raw.NetScript?.Databases?.main) {
    throw new Error(
      'Expected NetScript.Databases.main in Drizzle PG 18 scaffold appsettings.json',
    );
  }
  raw.NetScript.Databases.main.CdcProjections = 1;
  await Deno.writeTextFile(
    appsettingsPath,
    `${JSON.stringify(raw, null, 2)}\n`,
  );

  const regen = await new Deno.Command(Deno.execPath(), {
    args: [
      'run',
      '--allow-all',
      cliEntrypoint,
      'generate',
      'aspire',
      '--project-root',
      projectRoot,
    ],
    cwd: projectRoot,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  if (regen.code !== 0) {
    const out = new TextDecoder().decode(regen.stdout) +
      new TextDecoder().decode(regen.stderr);
    throw new Error(`netscript generate aspire failed (${regen.code}): ${out}`);
  }

  const infraPath = join(
    projectRoot,
    'aspire',
    '.helpers',
    'register-infrastructure.mts',
  );
  const infraSource = await Deno.readTextFile(infraPath);
  if (!infraSource.includes('.withPgWeb(')) {
    throw new Error(
      'Expected explicit-start .withPgWeb() default in register-infrastructure.mts',
    );
  }
  if (
    !infraSource.includes("'wal_level=logical'") &&
    !infraSource.includes('"wal_level=logical"')
  ) {
    throw new Error(
      'Expected logical WAL .withArgs([...]) in register-infrastructure.mts',
    );
  }
  const patched = await prepareCredentialFaultFixture(
    projectRoot,
    infraSource,
    'main',
  );
  await Deno.writeTextFile(infraPath, patched);

  // Ensure the first boot runs under development semantics so AutoSeed='on-empty' populates rows.
  await Deno.writeTextFile(
    join(projectRoot, '.env'),
    'CI=\nNETSCRIPT_ENV=development\n',
  );
  console.info(
    'Prepared Drizzle PG 18 runtime fixture (CdcProjections=1, PgWeb, main_auth fault probe).',
  );
}

if (import.meta.main) {
  await main();
}
